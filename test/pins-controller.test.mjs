import assert from 'node:assert/strict';
import test from 'node:test';
import { ERROR_CODES } from '../src/errors.mjs';
import { createRecencyController } from '../src/recency.mjs';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const drain = async (count = 4) => {
  for (let index = 0; index < count; index += 1) await settle();
};

function createMemoryPinStore(initial = []) {
  const state = {
    ids: [...initial],
    saves: [],
    loadError: null,
    saveError: null,
  };
  return {
    state,
    load() {
      if (state.loadError !== null) throw state.loadError;
      return [...state.ids];
    },
    async save(ids) {
      if (state.saveError !== null) throw state.saveError;
      state.saves.push([...ids]);
      state.ids = [...ids];
    },
  };
}

function createRegistry(workspaces) {
  const order = workspaces.map((workspace) => ({
    id: workspace.id,
    title: workspace.title ?? workspace.id,
    path: workspace.path ?? `/workspaces/${workspace.id}`,
    sessionIds: [...(workspace.sessionIds ?? [])],
  }));
  const calls = [];
  let listCalls = 0;
  let insertError = null;
  let insertHold = null;
  const registry = {
    archivedSessionIds: [],
    list() {
      listCalls += 1;
      return order.map((workspace) => ({ ...workspace, sessionIds: [...workspace.sessionIds] }));
    },
    async insertBefore(id, beforeId) {
      if (insertError !== null) throw insertError;
      if (insertHold !== null) {
        const pending = insertHold;
        insertHold = null;
        await pending;
      }
      calls.push([id, beforeId]);
      const from = order.findIndex((workspace) => workspace.id === id);
      if (from < 0) {
        const error = new Error(`unknown workspace ${id}`);
        error.name = 'WorkspaceOrderInvalidError';
        throw error;
      }
      const without = order.filter((workspace) => workspace.id !== id);
      const at = beforeId === undefined ? without.length : without.findIndex((workspace) => workspace.id === beforeId);
      if (at < 0) {
        const error = new Error(`unknown anchor ${beforeId}`);
        error.name = 'WorkspaceOrderInvalidError';
        throw error;
      }
      order.splice(0, order.length, ...without.slice(0, at), order[from], ...without.slice(at));
      return order.map((workspace) => workspace.id);
    },
  };
  return {
    registry,
    order,
    calls,
    listCalls: () => listCalls,
    setInsertError(error) { insertError = error; },
    holdNextInsert(promise) { insertHold = promise; },
    ids: () => order.map((workspace) => workspace.id),
  };
}

function createController(workspaces, pinStore = createMemoryPinStore(), summaries = []) {
  const host = createRegistry(workspaces);
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: { list: async () => ({ items: summaries }) },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
    startupTimeoutMs: 50,
  });
  return { host, controller, failures, pinStore };
}

const userMessage = (sessionId) => ({
  sessionId,
  event: { type: 'user/message', data: { source: { kind: 'user' } } },
});

test('pin and unpin move workspaces to the pinned block and persist newest-first order', async () => {
  const pinStore = createMemoryPinStore();
  const { host, controller } = createController([
    { id: 'w1', title: 'One', sessionIds: ['s1'] },
    { id: 'w2', title: 'Two', sessionIds: ['s2'] },
    { id: 'w3', title: 'Three', sessionIds: ['s3'] },
  ], pinStore);

  const first = await controller.pinWorkspace('w3');
  assert.equal(first.status, 'pinned');
  assert.deepEqual(first.workspace, { id: 'w3', title: 'Three', path: '/workspaces/w3' });
  assert.deepEqual(host.ids(), ['w3', 'w1', 'w2']);
  assert.deepEqual(pinStore.state.saves, [['w3']]);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w3']);

  const second = await controller.pinWorkspace('w2');
  assert.equal(second.status, 'pinned');
  assert.deepEqual(host.ids(), ['w2', 'w3', 'w1']);
  assert.deepEqual(pinStore.state.ids, ['w2', 'w3']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w2', 'w3']);

  const savesBefore = pinStore.state.saves.length;
  const repeat = await controller.pinWorkspace('w2');
  assert.equal(repeat.status, 'already-pinned');
  assert.equal(pinStore.state.saves.length, savesBefore);
  assert.deepEqual(host.ids(), ['w2', 'w3', 'w1']);

  const missing = await controller.pinWorkspace('missing');
  assert.equal(missing.status, 'missing');
  assert.equal(pinStore.state.saves.length, savesBefore);

  const unpinned = await controller.unpinWorkspace('w2');
  assert.equal(unpinned.status, 'unpinned');
  assert.deepEqual(host.ids(), ['w3', 'w2', 'w1'], 'remaining pinned workspaces stay at the top');
  assert.deepEqual(pinStore.state.ids, ['w3']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w3']);

  const savesAfterUnpin = pinStore.state.saves.length;
  const again = await controller.unpinWorkspace('w2');
  assert.equal(again.status, 'not-pinned');
  assert.equal(pinStore.state.saves.length, savesAfterUnpin);
  assert.equal((await controller.unpinWorkspace('missing')).status, 'missing');
});

test('user messages in unpinned workspaces reorder the unpinned section and restore the pinned block', async () => {
  const pinStore = createMemoryPinStore(['w2']);
  const { host, controller } = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
    { id: 'w3', sessionIds: ['s3'] },
    { id: 'w4', sessionIds: ['s4'] },
  ], pinStore);

  controller.onSessionEvent({ id: 's3' }, userMessage('s3').event);
  await settle();
  assert.deepEqual(host.ids(), ['w2', 'w3', 'w1', 'w4']);
  assert.deepEqual(host.calls, [['w2', 'w1'], ['w3', 'w1']]);

  const callsAfterFirstPinnedMessage = host.calls.length;
  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  assert.deepEqual(host.ids(), ['w2', 'w3', 'w1', 'w4']);
  assert.equal(host.calls.length, callsAfterFirstPinnedMessage,
    'a message in the first pinned workspace writes nothing');

  controller.onSessionEvent({ id: 's4' }, userMessage('s4').event);
  await settle();
  assert.deepEqual(host.ids(), ['w2', 'w4', 'w3', 'w1']);
  assert.deepEqual(host.calls.at(-1), ['w4', 'w3']);
});

test('a message in a pinned workspace moves it to the front of the pinned block and leaves unpinned order unchanged', async () => {
  const pinStore = createMemoryPinStore(['p1', 'p2']);
  const { host, controller } = createController([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
    { id: 'u1', sessionIds: ['s3'] },
    { id: 'u2', sessionIds: ['s4'] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 50 },
    { sessionId: 's2', updatedAt: 10 },
    { sessionId: 's3', updatedAt: 5 },
    { sessionId: 's4', updatedAt: 1 },
  ]);
  await controller.start();
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u1', 'u2']);
  host.calls.length = 0;

  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2']);
  assert.deepEqual(host.calls, [['p2', 'p1']]);
  assert.deepEqual(pinStore.state.saves, [], 'activity reordering does not rewrite the pin file');

  const callsAfterMove = host.calls.length;
  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2']);
  assert.equal(host.calls.length, callsAfterMove, 'a message in the first pinned workspace writes nothing');

  controller.onSessionEvent({ id: 's4' }, userMessage('s4').event);
  await settle();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u2', 'u1']);
  assert.deepEqual(host.calls.at(-1), ['u2', 'u1']);
});

test('pinning sorts known activity first, places unknown items after and keeps recent-pin order among unknowns', async () => {
  const pinStore = createMemoryPinStore();
  const { host, controller } = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
    { id: 'w3', sessionIds: ['s3'] },
    { id: 'w4', sessionIds: ['s4'] },
    { id: 'w5', sessionIds: [] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 300 },
    { sessionId: 's3', updatedAt: 900, blank: true },
    { sessionId: 's4', updatedAt: 200 },
  ]);
  await controller.start();
  assert.deepEqual(host.ids(), ['w2', 'w1', 'w3', 'w4', 'w5']);

  assert.equal((await controller.pinWorkspace('w4')).status, 'pinned');
  assert.deepEqual(host.ids(), ['w4', 'w2', 'w1', 'w3', 'w5']);
  assert.deepEqual(pinStore.state.ids, ['w4']);

  assert.equal((await controller.pinWorkspace('w1')).status, 'pinned');
  assert.deepEqual(host.ids(), ['w4', 'w1', 'w2', 'w3', 'w5'],
    'newer activity w4 stays ahead of the more recently pinned w1');
  assert.deepEqual(pinStore.state.ids, ['w1', 'w4']);

  assert.equal((await controller.pinWorkspace('w3')).status, 'pinned');
  assert.deepEqual(host.ids(), ['w4', 'w1', 'w3', 'w2', 'w5'],
    'unknown activity (blank sessions) belongs after all known active pins');
  assert.deepEqual(pinStore.state.ids, ['w3', 'w1', 'w4']);

  assert.equal((await controller.pinWorkspace('w5')).status, 'pinned');
  assert.deepEqual(host.ids(), ['w4', 'w1', 'w5', 'w3', 'w2'],
    'unknown pinned workspaces keep most-recently-pinned first');
  assert.deepEqual(pinStore.state.ids, ['w5', 'w3', 'w1', 'w4']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w5', 'w3', 'w1', 'w4']);
});

test('unpinning keeps the remaining pinned block sorted by recent session activity', async () => {
  const pinStore = createMemoryPinStore(['p1', 'p2', 'p3']);
  const { host, controller } = createController([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
    { id: 'p3', sessionIds: ['s3'] },
    { id: 'u1', sessionIds: ['s4'] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 300 },
    { sessionId: 's3', updatedAt: 200 },
    { sessionId: 's4', updatedAt: 10 },
  ]);
  await controller.start();
  assert.deepEqual(host.ids(), ['p2', 'p3', 'p1', 'u1']);

  const outcome = await controller.unpinWorkspace('p2');
  assert.equal(outcome.status, 'unpinned');
  assert.deepEqual(host.ids(), ['p3', 'p1', 'p2', 'u1'],
    'remaining pins stay activity-sorted and the released workspace becomes first unpinned');
  assert.deepEqual(pinStore.state.ids, ['p1', 'p3']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['p1', 'p3']);
});

test('hidden, archived, blank and unowned sessions do not influence pinned activity sorting', async () => {
  const pinStore = createMemoryPinStore(['p2', 'p1']);
  const host = createRegistry([
    { id: 'u1', sessionIds: ['s4'] },
    { id: 'p2', sessionIds: ['s2', 's3', 's5'] },
    { id: 'p1', sessionIds: ['s1', 's-archived'] },
  ]);
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: (() => {
      host.registry.archivedSessionIds = ['s-archived'];
      return host.registry;
    })(),
    sessionController: {
      list: async () => ({
        items: [
          { sessionId: 's1', updatedAt: 10 },
          { sessionId: 's-archived', updatedAt: 999 },
          { sessionId: 's2', updatedAt: 999, origin: 'subagent' },
          { sessionId: 's3', updatedAt: 999, origin: 'side' },
          { sessionId: 's5', updatedAt: 999, blank: true },
          { sessionId: 's4', updatedAt: 999, origin: 'side' },
          { sessionId: 's-unowned', updatedAt: 999 },
        ],
      }),
    },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
  });

  await controller.start();
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u1']);
  assert.deepEqual(failures, []);
});

test('startup sync sorts the pinned block by summary activity and moves the latest unpinned workspace forward', async () => {
  const pinStore = createMemoryPinStore(['w1', 'w2']);
  const { host, controller } = createController([
    { id: 'w4', sessionIds: ['s4'] },
    { id: 'w3', sessionIds: ['s3'] },
    { id: 'w2', sessionIds: ['s2'] },
    { id: 'w1', sessionIds: ['s1'] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 20 },
    { sessionId: 's2', updatedAt: 50 },
    { sessionId: 's3', updatedAt: 30 },
    { sessionId: 's4', updatedAt: 10 },
  ]);

  await controller.start();
  assert.deepEqual(host.ids(), ['w2', 'w1', 'w3', 'w4']);
  assert.deepEqual(host.calls, [['w2', 'w4'], ['w1', 'w4'], ['w3', 'w4']]);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w1', 'w2'],
    'stored pin order stays independent from the activity sort');
});

test('equal pinned activity keeps the stored pin order stable', async () => {
  const pinStore = createMemoryPinStore(['p2', 'p1']);
  const { host, controller } = createController([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
    { id: 'u1', sessionIds: [] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 40 },
    { sessionId: 's2', updatedAt: 40 },
  ]);

  await controller.start();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1']);
  assert.deepEqual(host.calls, [['p2', 'p1']]);
});

test('realtime message activity informs later pin placement', async () => {
  const pinStore = createMemoryPinStore();
  const { host, controller } = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
    { id: 'w3', sessionIds: ['s3'] },
  ], pinStore);

  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  controller.onSessionEvent({ id: 's1' }, userMessage('s1').event);
  await settle();
  assert.deepEqual(host.ids(), ['w1', 'w2', 'w3']);

  assert.equal((await controller.pinWorkspace('w1')).status, 'pinned');
  assert.equal((await controller.pinWorkspace('w2')).status, 'pinned');
  assert.deepEqual(host.ids(), ['w1', 'w2', 'w3'],
    'w2 has older realtime activity, so it goes after w1 even though it was pinned later');
  assert.deepEqual(pinStore.state.ids, ['w2', 'w1']);
});

test('startup sync still normalizes the pinned block when every active session is pinned', async () => {
  const pinStore = createMemoryPinStore(['w2', 'w1']);
  const { host, controller } = createController([
    { id: 'w3', sessionIds: [] },
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 10 },
    { sessionId: 's2', updatedAt: 50 },
  ]);

  await controller.start();
  assert.deepEqual(host.ids(), ['w2', 'w1', 'w3']);
  assert.deepEqual(host.calls, [['w2', 'w3'], ['w1', 'w3']]);
});

test('stale pinned ids are ignored for ordering and pruned on the next save', async () => {
  const pinStore = createMemoryPinStore(['gone', 'w2']);
  const { host, controller } = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ], pinStore);

  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w2']);

  const result = await controller.pinWorkspace('w1');
  assert.equal(result.status, 'pinned');
  assert.deepEqual(pinStore.state.ids, ['w1', 'w2']);
  assert.deepEqual(host.ids(), ['w1', 'w2']);
});

test('pin store load and save failures report PIN_FAILED and do not break ordering', async () => {
  const loadError = Object.assign(new Error('pinned workspace store is malformed'), { name: 'PinStoreError' });
  const loadStore = createMemoryPinStore();
  loadStore.state.loadError = loadError;
  const loaded = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ], loadStore);
  assert.equal(loaded.failures.length, 1);
  assert.equal(loaded.failures[0].code, ERROR_CODES.PIN_FAILED);
  assert.equal(loaded.failures[0].name, 'PinStoreError');
  assert.deepEqual(loaded.controller.getPinnedWorkspaceIds(), []);
  assert.equal((await loaded.controller.pinWorkspace('w2')).status, 'pinned');

  const saveStore = createMemoryPinStore();
  saveStore.state.saveError = Object.assign(new Error('disk full'), { name: 'PinWriteError' });
  const failed = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ], saveStore);
  const outcome = await failed.controller.pinWorkspace('w2');
  assert.equal(outcome.status, 'failed');
  assert.equal(failed.failures.length, 1);
  assert.equal(failed.failures[0].code, ERROR_CODES.PIN_FAILED);
  assert.equal(failed.failures[0].name, 'PinWriteError');
  assert.deepEqual(failed.host.ids(), ['w1', 'w2']);
  assert.deepEqual(failed.controller.getPinnedWorkspaceIds(), []);

  saveStore.state.saveError = null;
  const retried = await failed.controller.pinWorkspace('w2');
  assert.equal(retried.status, 'pinned');
  assert.deepEqual(failed.host.ids(), ['w2', 'w1']);
});

test('a reorder failure after a durable pin keeps the pin and reports REORDER_FAILED', async () => {
  const pinStore = createMemoryPinStore();
  const { host, controller, failures } = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ], pinStore);
  host.setInsertError(Object.assign(new Error('durable write failed'), { name: 'StorageWriteError' }));

  const result = await controller.pinWorkspace('w2');
  assert.equal(result.status, 'pinned');
  assert.deepEqual(pinStore.state.ids, ['w2']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w2']);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].code, ERROR_CODES.REORDER_FAILED);
  assert.equal(failures[0].name, 'StorageWriteError');

  host.setInsertError(null);
  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  assert.deepEqual(host.ids(), ['w2', 'w1']);
});

test('disposed controllers refuse pin operations without warnings', async () => {
  const pinStore = createMemoryPinStore(['w1']);
  const { controller, failures } = createController([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ], pinStore);
  controller.dispose();
  assert.equal((await controller.pinWorkspace('w2')).status, 'unavailable');
  assert.equal((await controller.unpinWorkspace('w1')).status, 'unavailable');
  assert.deepEqual(controller.getPinnedWorkspaceIds(), []);
  assert.deepEqual(failures, []);
});

test('startup failure modes restore the whole pinned block in stored pin order without losing pins', async () => {
  const cases = [
    {
      name: 'rejects',
      list: () => Promise.reject(Object.assign(new Error('summary read failed'), { name: 'SessionListError' })),
      warning: { code: ERROR_CODES.REORDER_FAILED, name: 'SessionListError' },
    },
    {
      name: 'times out',
      list: (_request, signal) => new Promise((_resolve, reject) => {
        const fail = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) fail();
        else signal?.addEventListener('abort', fail, { once: true });
      }),
      warning: { code: ERROR_CODES.REORDER_FAILED, name: 'TimeoutError' },
    },
    {
      name: 'reverse order',
      list: () => Promise.resolve({ items: [{ sessionId: 's-p', updatedAt: 999, blank: true }] }),
      warning: null,
    },
    {
      name: 'returns null',
      list: () => Promise.resolve(null),
      warning: null,
    },
  ];
  for (const testCase of cases) {
    const pinStore = createMemoryPinStore(['p2', 'p1']);
    const host = createRegistry([
      { id: 'u1', sessionIds: ['s1'] },
      { id: 'p1', sessionIds: ['s-p'] },
      { id: 'p2', sessionIds: ['s2'] },
      { id: 'u2', sessionIds: ['s3'] },
    ]);
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: { list: testCase.list },
      pinStore,
      reportFailure: (failure) => failures.push(failure),
      startupTimeoutMs: 20,
    });
    await controller.start();
    assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2'], testCase.name);
    assert.deepEqual(controller.getPinnedWorkspaceIds(), ['p2', 'p1'], testCase.name);
    if (testCase.warning === null) {
      assert.deepEqual(failures, [], testCase.name);
    } else {
      assert.equal(failures.length, 1, `${testCase.name}: exactly one warning`);
      assert.equal(failures[0].code, testCase.warning.code, testCase.name);
      assert.equal(failures[0].name, testCase.warning.name, testCase.name);
    }
  }
});

test('startup restores the pinned block even when the summary read fails, throws, times out or returns malformed data', async () => {
  const cases = [
    {
      name: 'rejects',
      list: () => Promise.reject(Object.assign(new Error('summary read failed'), { name: 'SessionListError' })),
      warning: /SessionListError/u,
    },
    {
      name: 'throws synchronously',
      list: () => { throw Object.assign(new Error('summary read sync failed'), { name: 'SessionListSyncError' }); },
      warning: /SessionListSyncError/u,
    },
    {
      name: 'times out',
      list: (_request, signal) => new Promise((_resolve, reject) => {
        const fail = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) fail();
        else signal?.addEventListener('abort', fail, { once: true });
      }),
      warning: /TimeoutError/u,
    },
    {
      name: 'returns malformed data',
      list: () => Promise.resolve({ items: 'not-an-array' }),
      warning: null,
    },
    {
      name: 'returns null',
      list: () => Promise.resolve(null),
      warning: null,
    },
  ];
  for (const testCase of cases) {
    const pinStore = createMemoryPinStore(['w2']);
    const host = createRegistry([
      { id: 'w3', sessionIds: ['s3'] },
      { id: 'w1', sessionIds: ['s1'] },
      { id: 'w2', sessionIds: ['s2'] },
    ]);
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: { list: testCase.list },
      pinStore,
      reportFailure: (failure) => failures.push(failure),
      startupTimeoutMs: 20,
    });
    await controller.start();
    assert.deepEqual(host.ids(), ['w2', 'w3', 'w1'], testCase.name);
    assert.deepEqual(host.calls, [['w2', 'w3']], testCase.name);
    assert.equal(host.listCalls(), 4,
      `${testCase.name}: startup snapshot, task snapshot, per-move read and settle read`);
    if (testCase.warning === null) {
      assert.deepEqual(failures, [], testCase.name);
    } else {
      assert.equal(failures.length, 1, testCase.name);
      assert.equal(failures[0].code, ERROR_CODES.REORDER_FAILED, testCase.name);
      assert.match(failures[0].name, testCase.warning, testCase.name);
    }
  }
});

test('invalid user messages leave startup normalization running', async () => {
  const pinStore = createMemoryPinStore(['w2']);
  const host = createRegistry([
    { id: 'w3', sessionIds: ['s3'] },
    { id: 'w1', sessionIds: ['s1', 's-archived'] },
    { id: 'w2', sessionIds: ['s2'] },
  ]);
  host.registry.archivedSessionIds = ['s-archived'];
  let resolveList;
  let startupSignal;
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: {
      list: (_request, signal) => {
        startupSignal = signal;
        return new Promise((resolve) => { resolveList = resolve; });
      },
    },
    pinStore,
    startupTimeoutMs: 200,
  });
  const started = controller.start();
  await settle();

  controller.onSessionEvent({ id: 's-archived' }, userMessage('s-archived').event);
  controller.onSessionEvent({ id: 's2', header: { origin: 'side' } }, userMessage('s2').event);
  controller.onSessionEvent({ id: 's1' }, { type: 'assistant/message', data: { source: { kind: 'user' } } });
  controller.onSessionEvent({ id: 's1' }, { type: 'user/message', data: { source: { kind: 'system' } } });
  await settle();
  assert.equal(startupSignal.aborted, false, 'invalid messages must not cancel startup');
  assert.deepEqual(host.ids(), ['w3', 'w1', 'w2']);
  assert.equal(host.listCalls(), 1,
    'archived, hidden and non-user messages must not enqueue tasks or read the list');

  resolveList({ items: [] });
  await started;
  assert.deepEqual(host.ids(), ['w2', 'w3', 'w1']);
  assert.deepEqual(host.calls, [['w2', 'w3']]);
  assert.equal(host.listCalls(), 4,
    'startup snapshot, task snapshot, per-move read and settle read are the only list reads');
});

test('a valid owned user message cancels the startup read and restores the pinned block through its own task', async () => {
  const pinStore = createMemoryPinStore(['w2']);
  const host = createRegistry([
    { id: 'w3', sessionIds: ['s3'] },
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ]);
  let resolveList;
  let startupSignal;
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: {
      list: (_request, signal) => {
        startupSignal = signal;
        return new Promise((resolve) => { resolveList = resolve; });
      },
    },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
    startupTimeoutMs: 200,
  });
  const started = controller.start();
  await settle();

  controller.onSessionEvent({ id: 's1' }, userMessage('s1').event);
  await settle();
  assert.equal(startupSignal.aborted, true);
  assert.deepEqual(host.ids(), ['w2', 'w1', 'w3']);
  assert.deepEqual(host.calls, [['w2', 'w3'], ['w1', 'w3']]);

  resolveList({ items: [{ sessionId: 's3', updatedAt: 999 }] });
  await started;
  await settle();
  assert.deepEqual(host.ids(), ['w2', 'w1', 'w3'], 'late startup summaries must be discarded');
  assert.deepEqual(host.calls, [['w2', 'w3'], ['w1', 'w3']]);
  assert.deepEqual(failures, []);
});

test('pin and unpin operations honour a pre-aborted signal without writing', async () => {
  const pinStore = createMemoryPinStore(['w2']);
  const host = createRegistry([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ]);
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: { list: async () => ({ items: [] }) },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
  });
  const abort = new AbortController();
  abort.abort();
  assert.equal((await controller.pinWorkspace('w1', abort.signal)).status, 'cancelled');
  assert.equal((await controller.unpinWorkspace('w2', abort.signal)).status, 'cancelled');
  assert.deepEqual(pinStore.state.saves, []);
  assert.deepEqual(pinStore.state.ids, ['w2']);
  assert.deepEqual(host.ids(), ['w1', 'w2']);
  assert.deepEqual(host.calls, []);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w2']);
  assert.deepEqual(failures, []);
});

test('aborting while queued prevents the pin from persisting or reordering', async () => {
  const pinStore = createMemoryPinStore();
  const host = createRegistry([
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: ['s2'] },
  ]);
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: { list: async () => ({ items: [] }) },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
  });
  let release;
  host.holdNextInsert(new Promise((resolve) => { release = resolve; }));
  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();

  const abort = new AbortController();
  const pending = controller.pinWorkspace('w1', abort.signal);
  abort.abort();
  release();
  const outcome = await pending;
  assert.equal(outcome.status, 'cancelled');
  assert.deepEqual(pinStore.state.saves, []);
  assert.deepEqual(pinStore.state.ids, []);
  assert.deepEqual(host.ids(), ['w2', 'w1']);
  assert.deepEqual(failures, []);
});

test('aborting before the store commits cancels without updating order or memory', async () => {
  for (const operation of ['pin', 'unpin']) {
    const writes = [];
    let saveSignal;
    const pinStore = {
      load: () => (operation === 'unpin' ? ['w2'] : []),
      save: (ids, options) => {
        writes.push([...ids]);
        saveSignal = options?.signal;
        return new Promise((_resolve, reject) => {
          const signal = options?.signal;
          const fail = () => reject(Object.assign(new Error('write aborted'), { name: 'AbortError' }));
          if (signal?.aborted) { fail(); return; }
          signal?.addEventListener('abort', fail, { once: true });
        });
      },
    };
    const host = createRegistry([
      { id: 'w1', sessionIds: ['s1'] },
      { id: 'w2', sessionIds: ['s2'] },
    ]);
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: { list: async () => ({ items: [] }) },
      pinStore,
      reportFailure: (failure) => failures.push(failure),
    });
    const abort = new AbortController();
    const pending = operation === 'pin'
      ? controller.pinWorkspace('w1', abort.signal)
      : controller.unpinWorkspace('w2', abort.signal);
    await settle();
    assert.equal(writes.length, 1, operation);
    assert.equal(saveSignal, abort.signal, operation);
    abort.abort();
    const outcome = await pending;
    assert.equal(outcome.status, 'cancelled', operation);
    assert.deepEqual(host.ids(), ['w1', 'w2'], operation);
    assert.deepEqual(host.calls, [], operation);
    assert.deepEqual(controller.getPinnedWorkspaceIds(), operation === 'unpin' ? ['w2'] : [], operation);
    assert.deepEqual(failures, [], operation);
  }
});

test('a store commit resolving after abort still updates memory and order', async () => {
  for (const operation of ['pin', 'unpin']) {
    let resolveSave;
    const writes = [];
    const pinStore = {
      load: () => (operation === 'unpin' ? ['w2'] : []),
      save: (ids) => {
        writes.push([...ids]);
        return new Promise((resolve) => { resolveSave = resolve; });
      },
    };
    const host = createRegistry([
      { id: 'w1', sessionIds: ['s1'] },
      { id: 'w2', sessionIds: ['s2'] },
    ]);
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: { list: async () => ({ items: [] }) },
      pinStore,
      reportFailure: (failure) => failures.push(failure),
    });
    const abort = new AbortController();
    const pending = operation === 'pin'
      ? controller.pinWorkspace('w2', abort.signal)
      : controller.unpinWorkspace('w2', abort.signal);
    await settle();
    assert.equal(writes.length, 1, operation);
    abort.abort();
    resolveSave();
    const outcome = await pending;
    if (operation === 'pin') {
      assert.equal(outcome.status, 'pinned');
      assert.deepEqual(controller.getPinnedWorkspaceIds(), ['w2']);
      assert.deepEqual(host.ids(), ['w2', 'w1']);
      assert.deepEqual(host.calls, [['w2', 'w1']]);
    } else {
      assert.equal(outcome.status, 'unpinned');
      assert.deepEqual(controller.getPinnedWorkspaceIds(), []);
      assert.deepEqual(host.ids(), ['w1', 'w2']);
      assert.deepEqual(host.calls, []);
    }
    assert.deepEqual(failures, [], operation);
  }
});

test('a failed realtime write keeps pinned activity ahead of a later startup summary merge', async () => {
  const pinStore = createMemoryPinStore(['p2', 'p1']);
  const host = createRegistry([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
    { id: 'u1', sessionIds: ['s3'] },
  ]);
  let resolveList;
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: { list: () => new Promise((resolve) => { resolveList = resolve; }) },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
    startupTimeoutMs: 500,
  });
  const started = controller.start();
  await settle();

  host.setInsertError(Object.assign(new Error('durable write failed'), { name: 'StorageWriteError' }));
  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u1'], 'failed write leaves the host order untouched');
  assert.deepEqual(host.calls, [], 'failed write was never applied');
  assert.equal(failures.length, 1);
  assert.equal(failures[0].code, ERROR_CODES.REORDER_FAILED);
  assert.equal(failures[0].name, 'StorageWriteError');

  host.setInsertError(null);
  resolveList({
    items: [
      { sessionId: 's1', updatedAt: 100 },
      { sessionId: 's2', updatedAt: 10 },
    ],
  });
  await started;
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1'], 'realtime p2 stays first after summaries merge');
  assert.deepEqual(host.calls, [['p2', 'p1']], 'only the correct pinned order is written');

  controller.onSessionCreated({ id: 'blank-session' });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1'], 'reconcile keeps the realtime order');
  assert.deepEqual(host.calls, [['p2', 'p1']], 'reconcile adds no wrong-order write');
  assert.equal(failures.length, 1);
});

test('multiple realtime messages keep their relative order over arbitrarily large summary times', async () => {
  const pinStore = createMemoryPinStore(['p1', 'p2', 'p3']);
  const host = createRegistry([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
    { id: 'p3', sessionIds: ['s3'] },
  ]);
  let resolveList;
  const failures = [];
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: { list: () => new Promise((resolve) => { resolveList = resolve; }) },
    pinStore,
    reportFailure: (failure) => failures.push(failure),
    startupTimeoutMs: 500,
  });
  const started = controller.start();
  await settle();

  host.setInsertError(Object.assign(new Error('durable write failed'), { name: 'StorageWriteError' }));
  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  controller.onSessionEvent({ id: 's3' }, userMessage('s3').event);
  await settle();
  assert.equal(failures.length, 2);
  assert.ok(failures.every((failure) => failure.code === ERROR_CODES.REORDER_FAILED));
  assert.deepEqual(host.ids(), ['p1', 'p2', 'p3']);

  host.setInsertError(null);
  resolveList({
    items: [
      { sessionId: 's1', updatedAt: Number.MAX_VALUE },
      { sessionId: 's2', updatedAt: Number.MAX_VALUE },
      { sessionId: 's3', updatedAt: Number.MAX_VALUE },
    ],
  });
  await started;
  assert.deepEqual(host.ids(), ['p3', 'p2', 'p1'],
    'newer realtime messages lead and all realtime activity beats any summary time');
  assert.deepEqual(host.calls, [['p3', 'p1'], ['p2', 'p1']]);
});

test('archiving sessions drops cached summary activity for reconcile, pin and unpin', async () => {
  const pinStore = createMemoryPinStore(['p1', 'p2']);
  const { host, controller } = createController([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
    { id: 'p3', sessionIds: ['s3'] },
    { id: 'u1', sessionIds: [] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 10 },
    { sessionId: 's3', updatedAt: 50 },
  ]);
  await controller.start();
  assert.deepEqual(host.ids(), ['p1', 'p2', 'p3', 'u1']);
  host.calls.length = 0;

  host.registry.archivedSessionIds.push('s1');
  controller.onSessionCreated({ id: 'blank-session' });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'p3', 'u1'], 'archived p1 session no longer counts');
  assert.deepEqual(host.calls, [['p2', 'p1']]);

  host.calls.length = 0;
  assert.equal((await controller.pinWorkspace('p3')).status, 'pinned');
  assert.deepEqual(host.ids(), ['p3', 'p2', 'p1', 'u1'], 'pin uses only active session activity');
  assert.deepEqual(pinStore.state.ids, ['p3', 'p1', 'p2']);

  host.registry.archivedSessionIds.push('s2');
  host.calls.length = 0;
  controller.onSessionCreated({ id: 'blank-session' });
  await drain();
  assert.deepEqual(host.ids(), ['p3', 'p1', 'p2', 'u1'],
    'archiving p2 drops it into stored pin order among unknown pins');
  assert.deepEqual(host.calls, [['p1', 'p2']]);

  host.calls.length = 0;
  assert.equal((await controller.unpinWorkspace('p3')).status, 'unpinned');
  assert.deepEqual(host.ids(), ['p1', 'p2', 'p3', 'u1'], 'unpin sorts the remaining archived pins by stored order');
  assert.deepEqual(pinStore.state.ids, ['p1', 'p2']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['p1', 'p2']);
});

test('archiving a session drops its realtime activity on the next reconcile', async () => {
  const pinStore = createMemoryPinStore(['p1', 'p2']);
  const { host, controller } = createController([
    { id: 'p1', sessionIds: ['s1'] },
    { id: 'p2', sessionIds: ['s2'] },
  ], pinStore, [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 10 },
  ]);
  await controller.start();
  assert.deepEqual(host.ids(), ['p1', 'p2']);

  controller.onSessionEvent({ id: 's2' }, userMessage('s2').event);
  await settle();
  assert.deepEqual(host.ids(), ['p2', 'p1']);

  host.registry.archivedSessionIds.push('s2');
  controller.onSessionCreated({ id: 'blank-session' });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'p2'], 'archived realtime session stops contributing');
});

