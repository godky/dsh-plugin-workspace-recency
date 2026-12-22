import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { apply } from '../src/index.mjs';
import { ERROR_CODES } from '../src/errors.mjs';
import { createRecencyController } from '../src/recency.mjs';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const drain = async (count = 8) => {
  for (let index = 0; index < count; index += 1) await tick();
};

const userMessage = (sessionId) => ({
  sessionId,
  event: { type: 'user/message', data: { source: { kind: 'user' } } },
});

function globalChange(workspaceIds, archivedSessionIds = []) {
  return {
    domain: 'workspace',
    table: '',
    key: '',
    operation: 'put',
    value: {
      initialized: true,
      workspaceIds: [...workspaceIds],
      archivedSessionIds: [...archivedSessionIds],
      pinnedSessionIds: [],
    },
  };
}

function recordPut(workspaceId, sessionIds) {
  return {
    domain: 'workspace',
    table: 'workspaces',
    key: workspaceId,
    operation: 'put',
    value: {
      path: `/workspaces/${workspaceId}`,
      title: workspaceId,
      sessionIds: [...sessionIds],
      createdAt: '2026-12-22T00:00:00.000Z',
      updatedAt: '2026-12-22T00:00:00.000Z',
    },
  };
}

function createEventHost(options = {}) {
  const all = new Map();
  const makeWorkspace = (workspace) => ({
    id: workspace.id,
    title: workspace.title ?? workspace.id,
    path: workspace.path ?? `/workspaces/${workspace.id}`,
    sessionIds: [...(workspace.sessionIds ?? [])],
  });
  for (const workspace of options.workspaces ?? []) {
    all.set(workspace.id, makeWorkspace(workspace));
  }
  let order = (options.workspaces ?? []).map((workspace) => all.get(workspace.id));
  const calls = { insertBefore: [], list: 0 };
  const warnings = [];
  const listeners = new Map();
  const teardown = [];
  const archived = [...(options.archivedSessionIds ?? [])];
  const saved = [];
  const pinStore = options.pinStore ?? {
    load: () => [...(options.pinned ?? [])],
    save: async (ids) => { saved.push([...ids]); },
  };
  const profileDir = mkdtempSync(join(tmpdir(), 'workspace-recency-events-'));
  if (Array.isArray(options.pinned) && options.pinned.length > 0) {
    writeFileSync(join(profileDir, 'workspace-recency-pins.json'),
      JSON.stringify({ version: 1, pinnedWorkspaceIds: options.pinned }), 'utf8');
  }
  const sessionList = options.sessionList ?? (async () => ({ items: options.summaries ?? [] }));

  const emitTo = (eventName, ...args) => {
    for (const listener of [...(listeners.get(eventName) ?? [])]) listener(...args);
  };
  const emitGlobal = (archivedIds = archived) => {
    emitTo('domain/changed', globalChange(order.map((workspace) => workspace.id), archivedIds));
  };

  // Official registry publication happens after a long Promise chain (or the
  // next tick), not in the first microtask after domain/changed.
  const MICROTASK_PUBLISH_HOPS = 8;
  const scheduleAfter = (apply, delay) => {
    if (delay === 'tick') {
      setTimeout(apply, 0);
      return;
    }
    let chain = Promise.resolve();
    for (let hop = 0; hop < MICROTASK_PUBLISH_HOPS; hop += 1) chain = chain.then(() => undefined);
    chain.then(apply);
  };
  const scheduleOrderPublish = (nextOrder, delay) => {
    scheduleAfter(() => { order = nextOrder; }, delay);
  };
  const registry = {
    get archivedSessionIds() { return archived; },
    list() {
      calls.list += 1;
      return order.map((workspace) => ({
        id: workspace.id,
        title: workspace.title,
        path: workspace.path,
        sessionIds: [...workspace.sessionIds],
      }));
    },
    async insertBefore(id, beforeId) {
      calls.insertBefore.push([id, beforeId]);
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
      const nextOrder = [...without.slice(0, at), order[from], ...without.slice(at)];
      const nextIds = nextOrder.map((workspace) => workspace.id);
      if (options.staleWrites === true) {
        // Official timing: domain/changed fires before setState publishes the
        // new order, and insertBefore resolves only after that publication.
        if (options.autoEmit === true) emitTo('domain/changed', globalChange(nextIds));
        const delay = options.staleWriteDelay ?? 'microtask';
        if (delay === 'tick') {
          await new Promise((resolve) => {
            setTimeout(() => { order = nextOrder; resolve(); }, 0);
          });
        } else {
          let chain = Promise.resolve();
          for (let hop = 0; hop < MICROTASK_PUBLISH_HOPS; hop += 1) chain = chain.then(() => undefined);
          await chain;
          order = nextOrder;
        }
        return nextIds;
      }
      order = nextOrder;
      if (options.autoEmit === true) emitGlobal();
      return order.map((workspace) => workspace.id);
    },
  };

  const ctx = {
    workspaceRegistry: registry,
    sessionController: { list: (...args) => sessionList(...args) },
    logger: { warn(...args) { warnings.push(args.join(' ')); } },
    on(eventName, listener) {
      const list = listeners.get(eventName) ?? [];
      list.push(listener);
      listeners.set(eventName, list);
      return () => {
        const current = listeners.get(eventName) ?? [];
        listeners.set(eventName, current.filter((candidate) => candidate !== listener));
      };
    },
    effect(callback) {
      const stop = callback();
      teardown.push(stop);
      return () => { if (typeof stop === 'function') stop(); };
    },
    get(key) {
      return key === 'profileContext' ? { dir: profileDir } : undefined;
    },
  };

  return {
    ctx,
    registry,
    pinStore,
    calls,
    warnings,
    saved,
    archived,
    ids: () => order.map((workspace) => workspace.id),
    listenerCount: (eventName) => eventName === undefined
      ? [...listeners.values()].reduce((total, list) => total + list.length, 0)
      : (listeners.get(eventName)?.length ?? 0),
    emitDomain(change) { emitTo('domain/changed', change); },
    emitSessionCreated(session = { id: 'blank-session' }) { emitTo('session/created', session); },
    emitUserMessage(sessionId, session = undefined) {
      emitTo('session/event', session ?? { id: sessionId }, userMessage(sessionId).event);
    },
    prepareWorkspace(workspace) {
      const next = makeWorkspace(workspace);
      all.set(next.id, next);
      return next;
    },
    setOrderNow(workspaceIds) {
      order = workspaceIds.map((id) => {
        if (!all.has(id)) all.set(id, makeWorkspace({ id, sessionIds: [] }));
        return all.get(id);
      });
    },
    emitGlobalWithOrder(workspaceIds, { stale = false, staleDelay = 'tick', archivedIds = archived } = {}) {
      const nextOrder = workspaceIds.map((id) => {
        if (!all.has(id)) all.set(id, makeWorkspace({ id, sessionIds: [] }));
        return all.get(id);
      });
      const change = globalChange(workspaceIds, archivedIds);
      emitTo('domain/changed', change);
      if (stale) {
        // The registry state is still old while the event is delivered; it
        // publishes the new order on a microtask or the next tick.
        scheduleOrderPublish(nextOrder, staleDelay);
      } else {
        order = nextOrder;
      }
    },
    attachSession(workspaceId, sessionId) {
      const workspace = all.get(workspaceId);
      assert.ok(workspace, `workspace ${workspaceId} must exist`);
      if (!workspace.sessionIds.includes(sessionId)) {
        workspace.sessionIds = [sessionId, ...workspace.sessionIds];
      }
    },
    detachSession(workspaceId, sessionId) {
      const workspace = all.get(workspaceId);
      assert.ok(workspace, `workspace ${workspaceId} must exist`);
      workspace.sessionIds = workspace.sessionIds.filter((id) => id !== sessionId);
    },
    dispose() {
      while (teardown.length > 0) {
        const stop = teardown.pop();
        if (typeof stop === 'function') stop();
      }
      rmSync(profileDir, { recursive: true, force: true });
    },
  };
}

test('domain/changed normalizes the pinned block after a stale-read new workspace prepend', async () => {
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
  });
  apply(host.ctx);
  await drain();

  host.prepareWorkspace({ id: 'w-new', sessionIds: ['blank-session'] });
  host.emitGlobalWithOrder(['w-new', 'p1', 'u1'], { stale: true });
  await drain();

  assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']]);
  assert.deepEqual(host.warnings, []);
  host.dispose();
});

test('multiple pinned workspaces fall back to stored pin order without activity and a new workspace lands first unpinned', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2'],
    workspaces: [
      { id: 'p1', sessionIds: [] },
      { id: 'p2', sessionIds: [] },
      { id: 'u1', sessionIds: [] },
    ],
  });
  apply(host.ctx);
  await drain();

  host.emitGlobalWithOrder(['w-new', 'p1', 'p2', 'u1'], { stale: true });
  await drain();

  assert.deepEqual(host.ids(), ['p1', 'p2', 'w-new', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new'], ['p2', 'w-new']]);
  host.dispose();
});

test('session/created is a fallback when no domain/changed event is emitted', async () => {
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
  });
  apply(host.ctx);
  await drain();
  assert.equal(host.listenerCount('domain/changed'), 1);
  assert.equal(host.listenerCount('session/created'), 1);

  host.setOrderNow(['w-new', 'p1', 'u1']);
  host.prepareWorkspace({ id: 'w-new', sessionIds: ['blank-session'] });
  host.emitSessionCreated({ id: 'blank-session' });

  await drain();
  assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']]);
  host.dispose();
});

test('events are ignored without pins, for malformed or unrelated changes, and for unchanged orders', async () => {
  const host = createEventHost({
    pinned: [],
    workspaces: [{ id: 'u1', sessionIds: [] }, { id: 'u2', sessionIds: [] }],
  });
  apply(host.ctx);
  await drain();
  const listsBefore = host.calls.list;

  host.emitGlobalWithOrder(['w-new', 'u1', 'u2']);
  host.emitSessionCreated({ id: 'blank' });
  await drain();
  assert.deepEqual(host.ids(), ['w-new', 'u1', 'u2'], 'host order must stay unchanged without pins');
  assert.deepEqual(host.calls.insertBefore, []);
  assert.equal(host.calls.list, listsBefore, 'no lists read when no workspace is pinned');
  host.dispose();

  const pinnedHost = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
  });
  apply(pinnedHost.ctx);
  await drain();
  const pinnedListsBefore = pinnedHost.calls.list;

  const ignored = [
    null,
    undefined,
    'text',
    { domain: 'other', table: '', key: '', operation: 'put', value: { workspaceIds: ['w-new', 'p1', 'u1'] } },
    { domain: 'workspace', table: 'workspaces', key: 'p1', operation: 'put', value: { sessionIds: [] } },
    { domain: 'workspace', table: '', key: '', operation: 'deleted' },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: null },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: { workspaceIds: ['p1', ''] } },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: { workspaceIds: ['p1', 3] } },
    globalChange(['p1', 'u1']),
    { ...globalChange(['p1', 'u1']), value: { ...globalChange(['p1', 'u1']).value, archivedSessionIds: ['s1'], pinnedSessionIds: ['p1'] } },
  ];
  for (const change of ignored) pinnedHost.emitDomain(change);
  await drain();
  assert.deepEqual(pinnedHost.calls.insertBefore, []);
  assert.equal(pinnedHost.calls.list, pinnedListsBefore, 'ignored changes must not schedule reconciliation');
  pinnedHost.dispose();
});

test('burst workspace order events coalesce into one reconciliation', async () => {
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [
      { id: 'p1', sessionIds: [] },
      { id: 'u1', sessionIds: [] },
      { id: 'u2', sessionIds: [] },
    ],
  });
  apply(host.ctx);
  await drain();
  const listsBefore = host.calls.list;

  host.emitDomain(globalChange(['w1', 'p1', 'u1', 'u2']));
  host.emitDomain(globalChange(['w2', 'w1', 'p1', 'u1', 'u2']));
  host.emitGlobalWithOrder(['w3', 'w2', 'w1', 'p1', 'u1', 'u2']);
  await drain();

  assert.deepEqual(host.ids(), ['p1', 'w3', 'w2', 'w1', 'u1', 'u2']);
  assert.equal(host.calls.insertBefore.length, 1);
  assert.equal(host.calls.insertBefore[0][0], 'p1');
  assert.equal(host.calls.list, listsBefore + 3,
    'one coalesced task reads once, then re-reads before the move and to confirm the settled order');
  host.dispose();
});

test('self writes triggered by insertBefore cause at most one trailing empty check', async () => {
  const host = createEventHost({
    pinned: ['p1'],
    autoEmit: true,
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
  });
  apply(host.ctx);
  await drain();
  const listsBefore = host.calls.list;

  host.emitGlobalWithOrder(['w-new', 'p1', 'u1'], { stale: true });
  await drain(12);

  assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']], 'self events must not trigger repeated writes');
  assert.equal(host.calls.list, listsBefore + 5,
    'normalization task read, per-move read, settle read plus one trailing empty-check task (task read and settle read)');
  const counts = [host.calls.list, host.calls.insertBefore.length];
  await drain(8);
  assert.deepEqual([host.calls.list, host.calls.insertBefore.length], counts, 'no further loop activity');
  host.dispose();
});

test('startup with a single pinned workspace recovers when a workspace is added later', async () => {
  let startupReads = 0;
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }],
    sessionList: async () => {
      startupReads += 1;
      return { items: [] };
    },
  });
  apply(host.ctx);
  await drain();
  assert.equal(startupReads, 0, 'single-workspace startup still exits early');
  assert.deepEqual(host.ids(), ['p1']);

  host.emitGlobalWithOrder(['w-new', 'p1'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'w-new']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']]);
  host.dispose();
});

test('a new workspace is normalized while the startup summary read is still pending', async () => {
  let resolveList;
  let startupSignal;
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: ['s1'] }],
    sessionList: (_request, signal) => {
      startupSignal = signal;
      return new Promise((resolve) => { resolveList = resolve; });
    },
  });
  apply(host.ctx);
  await drain();

  host.emitGlobalWithOrder(['w-new', 'p1', 'u1'], { stale: true });
  await drain();
  assert.equal(startupSignal.aborted, false, 'a workspace change must not cancel startup');
  assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']]);

  resolveList({ items: [] });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']], 'startup must not add redundant writes');
  host.dispose();
});

test('an unowned visible user message is ignored without cancelling startup and never reorders later', async () => {
  let resolveList;
  let startupSignal;
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [
      { id: 'u1', sessionIds: [] },
      { id: 'p1', sessionIds: [] },
      { id: 'u2', sessionIds: [] },
    ],
    sessionList: (_request, signal) => {
      startupSignal = signal;
      return new Promise((resolve) => { resolveList = resolve; });
    },
  });
  apply(host.ctx);
  await drain();
  const listsBefore = host.calls.list;

  host.emitUserMessage('unowned-session');
  await drain();
  assert.equal(startupSignal.aborted, false);
  assert.equal(host.calls.list, listsBefore + 1, 'only the synchronous ownership probe may read the list');
  assert.deepEqual(host.ids(), ['u1', 'p1', 'u2']);
  assert.deepEqual(host.calls.insertBefore, []);

  resolveList({ items: [] });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'u1', 'u2']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'u1']]);

  const listsBeforeAttach = host.calls.list;
  host.attachSession('u2', 'unowned-session');
  host.emitDomain(recordPut('u2', ['unowned-session']));
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'u1', 'u2'], 'unowned messages are never retried after a later attach');
  assert.deepEqual(host.calls.insertBefore, [['p1', 'u1']]);
  assert.equal(host.calls.list, listsBeforeAttach, 'a later record put must not schedule a read');
  host.dispose();
});

test('an owned message that cannot be applied at task time still lets startup restore the pinned block', async () => {
  for (const mode of ['archived', 'detached', 'malformed-list', 'malformed-rows', 'throwing-list']) {
    let resolveList;
    let startupSignal;
    const host = createEventHost({
      pinned: ['p1'],
      workspaces: [
        { id: 'u1', sessionIds: ['s1'] },
        { id: 'p1', sessionIds: [] },
        { id: 'u2', sessionIds: [] },
      ],
      sessionList: (_request, signal) => {
        startupSignal = signal;
        return new Promise((resolve) => { resolveList = resolve; });
      },
    });
    apply(host.ctx);
    await drain();

    host.emitUserMessage('s1');
    const originalList = host.registry.list.bind(host.registry);
    if (mode === 'archived') host.archived.push('s1');
    else if (mode === 'detached') host.detachSession('u1', 's1');
    else if (mode === 'malformed-list') host.registry.list = () => null;
    else if (mode === 'malformed-rows') host.registry.list = () => [...originalList(), null];
    else if (mode === 'throwing-list') {
      host.registry.list = () => {
        throw Object.assign(new Error('list failed before message task'), { name: 'ListReadError' });
      };
    }
    await drain();
    assert.equal(startupSignal.aborted, false, mode);
    assert.deepEqual(host.ids(), ['u1', 'p1', 'u2'], mode);
    assert.deepEqual(host.calls.insertBefore, [], mode);
    if (mode === 'throwing-list') {
      assert.ok(host.warnings.some((warning) => String(warning).includes('ListReadError')), mode);
    } else {
      assert.deepEqual(host.warnings, [], mode);
    }

    host.registry.list = originalList;
    resolveList({ items: [] });
    await drain();
    assert.deepEqual(host.ids(), ['p1', 'u1', 'u2'], mode);
    assert.deepEqual(host.calls.insertBefore, [['p1', 'u1']], `${mode}: startup performs the only write`);
    host.dispose();
  }
});

test('workspace deletion, external reorder and manual drags restore the pinned block while preserving unpinned order', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2'],
    workspaces: [
      { id: 'p1', sessionIds: [] },
      { id: 'p2', sessionIds: [] },
      { id: 'u1', sessionIds: [] },
      { id: 'u2', sessionIds: [] },
    ],
  });
  apply(host.ctx);
  await drain();

  host.emitGlobalWithOrder(['u2', 'p1', 'u1', 'p2'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u2', 'u1']);

  host.calls.insertBefore.length = 0;
  host.emitGlobalWithOrder(['u1', 'p1'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'u1']], 'only the remaining pinned block is restored');

  host.calls.insertBefore.length = 0;
  host.emitGlobalWithOrder(['u1'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['u1']);
  assert.deepEqual(host.calls.insertBefore, [], 'no pins remain, so host order is untouched');
  host.dispose();
});

test('dispose removes session/event, domain/changed and session/created listeners and stops writes', async () => {
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
  });
  apply(host.ctx);
  await drain();
  assert.equal(host.listenerCount('session/event'), 1);
  assert.equal(host.listenerCount('domain/changed'), 1);
  assert.equal(host.listenerCount('session/created'), 1);
  const listsBefore = host.calls.list;

  host.dispose();
  assert.equal(host.listenerCount(), 0);
  host.emitGlobalWithOrder(['w-new', 'p1', 'u1']);
  host.emitSessionCreated({ id: 'blank' });
  host.emitUserMessage('late');
  await drain();
  assert.equal(host.calls.list, listsBefore, 'disposed listeners must not read or write');
  assert.deepEqual(host.calls.insertBefore, []);
});

test('pinning an already pinned workspace renormalizes a displaced pinned block without a new save', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2'],
    workspaces: [
      { id: 'u1', sessionIds: [] },
      { id: 'p1', sessionIds: [] },
      { id: 'p2', sessionIds: [] },
    ],
  });
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: host.sessionController,
    pinStore: host.pinStore,
    reportFailure: (failure) => host.warnings.push(failure),
  });
  const outcome = await controller.pinWorkspace('p1');
  assert.equal(outcome.status, 'already-pinned');
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u1']);
  assert.deepEqual(host.saved, []);
  controller.dispose();
});

test('removing one pinned workspace keeps the remaining pinned block at the top', async () => {
  const host = createEventHost({
    pinned: ['p1'],
    workspaces: [
      { id: 'p1', sessionIds: [] },
      { id: 'p2', sessionIds: [] },
      { id: 'u1', sessionIds: [] },
    ],
  });
  const controller = createRecencyController({
    workspaceRegistry: host.registry,
    sessionController: host.sessionController,
    pinStore: host.pinStore,
    reportFailure: (failure) => host.warnings.push(failure),
  });
  // Seed a second pin first so the unpin below leaves another pinned workspace.
  await controller.pinWorkspace('p2');
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1']);
  assert.deepEqual(controller.getPinnedWorkspaceIds(), ['p2', 'p1']);

  host.calls.insertBefore.length = 0;
  const outcome = await controller.unpinWorkspace('p2');
  assert.equal(outcome.status, 'unpinned');
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['p1', 'p2']]);
  controller.dispose();
});


test('official timing: stale list reads on microtask and next-tick publication still normalize correctly', async () => {
  for (const staleDelay of ['microtask', 'tick']) {
    const host = createEventHost({
      pinned: ['p1'],
      workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
    });
    apply(host.ctx);
    await drain();

    host.emitGlobalWithOrder(['w-new', 'p1', 'u1'], { stale: true, staleDelay });
    await drain();
    assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1'], staleDelay);
    assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']], staleDelay);
    host.dispose();
  }
});

test('official timing: own writes emit domain/changed before the registry publishes the new order', async () => {
  for (const staleWriteDelay of ['microtask', 'tick']) {
    const host = createEventHost({
      pinned: ['p1'],
      autoEmit: true,
      staleWrites: true,
      staleWriteDelay,
      workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
    });
    apply(host.ctx);
    await drain();
    const listsBefore = host.calls.list;

    host.emitGlobalWithOrder(['w-new', 'p1', 'u1']);
    await drain(12);

    assert.deepEqual(host.ids(), ['p1', 'w-new', 'u1'], staleWriteDelay);
    assert.deepEqual(host.calls.insertBefore, [['p1', 'w-new']], staleWriteDelay);
    assert.equal(host.calls.list, listsBefore + 5,
      `${staleWriteDelay}: normalize task read, per-move read, settle read plus one trailing empty-check task (task read and settle read)`);
    const counts = [host.calls.list, host.calls.insertBefore.length];
    await drain(8);
    assert.deepEqual([host.calls.list, host.calls.insertBefore.length], counts, staleWriteDelay);
    host.dispose();
  }
});

test('stale pinned ids do not schedule empty session/created reads, while valid pins with unknown order still recover', async () => {
  const staleHost = createEventHost({
    pinned: ['gone'],
    workspaces: [{ id: 'u1', sessionIds: [] }, { id: 'u2', sessionIds: [] }],
  });
  apply(staleHost.ctx);
  await drain();
  const listsBefore = staleHost.calls.list;
  staleHost.emitSessionCreated({ id: 'blank' });
  await drain();
  assert.equal(staleHost.calls.list, listsBefore, 'stale pinned ids must not schedule a read');
  assert.deepEqual(staleHost.calls.insertBefore, []);
  staleHost.dispose();

  const deletedPinnedHost = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'p1', sessionIds: [] }, { id: 'u1', sessionIds: [] }],
  });
  apply(deletedPinnedHost.ctx);
  await drain();
  deletedPinnedHost.emitGlobalWithOrder(['u1']);
  await drain();
  const listsAfterDelete = deletedPinnedHost.calls.list;
  deletedPinnedHost.emitSessionCreated({ id: 'blank' });
  await drain();
  assert.equal(deletedPinnedHost.calls.list, listsAfterDelete,
    'a known order without the pinned workspace must suppress session/created reads');
  deletedPinnedHost.dispose();

  const unknownOrderHost = createEventHost({
    pinned: ['p1'],
    workspaces: [{ id: 'u1', sessionIds: [] }, { id: 'p1', sessionIds: [] }],
  });
  const controller = createRecencyController({
    workspaceRegistry: unknownOrderHost.registry,
    sessionController: unknownOrderHost.ctx.sessionController,
    pinStore: unknownOrderHost.pinStore,
    reportFailure: (failure) => unknownOrderHost.warnings.push(failure),
  });
  controller.onSessionCreated({ id: 'blank' });
  await drain();
  assert.deepEqual(unknownOrderHost.ids(), ['p1', 'u1']);
  assert.deepEqual(unknownOrderHost.calls.insertBefore, [['p1', 'u1']]);
  controller.dispose();
  unknownOrderHost.dispose();
});


test('failed pin and unpin saves report PIN_FAILED and leave pins and order unchanged', async () => {
  for (const operation of ['pin', 'unpin']) {
    const initialPins = operation === 'unpin' ? ['w2'] : [];
    const host = createEventHost({
      pinned: initialPins,
      workspaces: [{ id: 'w1', sessionIds: [] }, { id: 'w2', sessionIds: [] }],
    });
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: host.ctx.sessionController,
      pinStore: {
        load: () => [...initialPins],
        save: async () => { throw Object.assign(new Error('disk full'), { name: 'PinWriteError' }); },
      },
      reportFailure: (failure) => failures.push(failure),
    });
    const outcome = operation === 'pin'
      ? await controller.pinWorkspace('w2')
      : await controller.unpinWorkspace('w2');
    assert.equal(outcome.status, 'failed', operation);
    assert.ok(failures.some((failure) => failure.code === ERROR_CODES.PIN_FAILED
      && failure.name === 'PinWriteError'), operation);
    assert.deepEqual(controller.getPinnedWorkspaceIds(), initialPins, operation);
    assert.deepEqual(host.ids(), ['w1', 'w2'], operation);
    assert.deepEqual(host.calls.insertBefore, [], operation);
    controller.dispose();
    host.dispose();
  }
});

test('pin and unpin report PIN_FAILED when the post-save workspace list read fails', async () => {
  for (const operation of ['pin', 'unpin']) {
    for (const mode of ['throws', 'null', 'malformed-rows']) {
      const host = createEventHost({
        pinned: operation === 'unpin' ? ['w2'] : [],
        workspaces: [{ id: 'w1', sessionIds: ['s1'] }, { id: 'w2', sessionIds: ['s2'] }],
      });
      const failures = [];
      const controller = createRecencyController({
        workspaceRegistry: host.registry,
        sessionController: host.ctx.sessionController,
        pinStore: host.pinStore,
        reportFailure: (failure) => failures.push(failure),
      });
      const originalList = host.registry.list.bind(host.registry);
      let listCalls = 0;
      host.registry.list = () => {
        listCalls += 1;
        if (listCalls >= 2) {
          if (mode === 'throws') {
            throw Object.assign(new Error('list read failed after save'), { name: 'ListReadError' });
          }
          if (mode === 'null') return null;
          return [...originalList(), null];
        }
        return originalList();
      };
      const outcome = operation === 'pin'
        ? await controller.pinWorkspace('w2')
        : await controller.unpinWorkspace('w2');
      const label = `${operation}:${mode}`;
      assert.equal(outcome.status, operation === 'pin' ? 'pinned' : 'unpinned', label);
      assert.equal(failures.length, 1, label);
      assert.equal(failures[0].code, ERROR_CODES.PIN_FAILED, label);
      assert.equal(failures[0].name,
        mode === 'throws' ? 'ListReadError' : 'WorkspaceRegistryReadError', label);
      if (operation === 'pin') assert.deepEqual(host.ids(), ['w2', 'w1'], label);
      else assert.deepEqual(host.ids(), ['w1', 'w2'], label);
      assert.ok(listCalls >= (operation === 'pin' ? 4 : 3),
        `${label}: apply reads are attempted and fall back to the snapshot`);
      controller.dispose();
      host.dispose();
    }
  }
});

test('pin completes multiple normalization moves from the fallback order when list reads keep failing', async () => {
  for (const mode of ['throws', 'null', 'malformed-rows']) {
    const host = createEventHost({
      pinned: ['p1', 'p2'],
      workspaces: [
        { id: 'p2', sessionIds: [] },
        { id: 'p1', sessionIds: [] },
        { id: 'u1', sessionIds: [] },
        { id: 'u2', sessionIds: [] },
      ],
    });
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: host.ctx.sessionController,
      pinStore: host.pinStore,
      reportFailure: (failure) => failures.push(failure),
    });
    const originalList = host.registry.list.bind(host.registry);
    let listCalls = 0;
    host.registry.list = () => {
      listCalls += 1;
      if (listCalls >= 2) {
        if (mode === 'throws') {
          throw Object.assign(new Error('list unavailable after pin save'), { name: 'ListReadError' });
        }
        if (mode === 'null') return null;
        return [...originalList(), null];
      }
      return originalList();
    };
    const outcome = await controller.pinWorkspace('u1');
    assert.equal(outcome.status, 'pinned', mode);
    assert.deepEqual(host.ids(), ['u1', 'p1', 'p2', 'u2'], mode);
    assert.deepEqual(host.calls.insertBefore, [['u1', 'p2'], ['p1', 'p2']], mode);
    assert.equal(failures.length, 1, `${mode}: only the post-save read failure is reported`);
    assert.equal(failures[0].code, ERROR_CODES.PIN_FAILED, mode);
    assert.equal(failures[0].name,
      mode === 'throws' ? 'ListReadError' : 'WorkspaceRegistryReadError', mode);
    assert.ok(listCalls >= 4, `${mode}: each remaining step still attempts a fresh registry read`);
    controller.dispose();
    host.dispose();
  }
});

test('apply uses the validated snapshot when its first list read throws or is malformed', async () => {
  for (const mode of ['throws', 'non-array', 'malformed-rows']) {
    const host = createEventHost({
      pinned: [],
      workspaces: [{ id: 'w1', sessionIds: [] }, { id: 'w2', sessionIds: [] }],
    });
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: host.registry,
      sessionController: host.ctx.sessionController,
      pinStore: host.pinStore,
      reportFailure: (failure) => failures.push(failure),
    });
    const originalList = host.registry.list.bind(host.registry);
    let listCalls = 0;
    host.registry.list = () => {
      listCalls += 1;
      if (listCalls === 1) return originalList();
      if (listCalls === 2) return originalList().reverse();
      if (listCalls === 3) {
        if (mode === 'throws') {
          throw Object.assign(new Error('first apply list read failed'), { name: 'ListReadError' });
        }
        if (mode === 'non-array') return null;
        return [...originalList(), null];
      }
      return originalList();
    };
    const outcome = await controller.pinWorkspace('w1');
    assert.equal(outcome.status, 'pinned', mode);
    assert.deepEqual(host.calls.insertBefore, [['w1', 'w2']], mode);
    assert.equal(failures.length, 0, `${mode}: valid snapshot fallback must not report a failure`);
    controller.dispose();
    host.dispose();
  }
});

test('startup sorts the pinned block by summary activity and domain changes preserve it', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2'],
    workspaces: [
      { id: 'p1', sessionIds: ['s1'] },
      { id: 'p2', sessionIds: ['s2'] },
      { id: 'u1', sessionIds: ['s3'] },
      { id: 'u2', sessionIds: ['s4'] },
    ],
    summaries: [
      { sessionId: 's1', updatedAt: 10 },
      { sessionId: 's2', updatedAt: 50 },
      { sessionId: 's3', updatedAt: 5 },
      { sessionId: 's4', updatedAt: 1 },
    ],
  });
  apply(host.ctx);
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2']);

  host.calls.insertBefore.length = 0;
  host.emitGlobalWithOrder(['p1', 'u2', 'p2', 'u1'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u2', 'u1'],
    'manual drag cannot push the pinned block back into stored pin order');
  assert.deepEqual(host.calls.insertBefore, [['p2', 'p1']],
    'only the pinned block is restored and dragged unpinned order is kept');

  host.calls.insertBefore.length = 0;
  host.prepareWorkspace({ id: 'w-new', sessionIds: ['blank-session'] });
  host.emitGlobalWithOrder(['w-new', 'p1', 'p2', 'u1', 'u2'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'w-new', 'u1', 'u2']);
  host.dispose();
});

test('session/created reconciliation keeps the pinned block sorted by recent session activity', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2'],
    workspaces: [
      { id: 'p1', sessionIds: ['s1'] },
      { id: 'p2', sessionIds: ['s2'] },
      { id: 'u1', sessionIds: [] },
    ],
    summaries: [
      { sessionId: 's1', updatedAt: 10 },
      { sessionId: 's2', updatedAt: 50 },
    ],
  });
  apply(host.ctx);
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1']);

  host.calls.insertBefore.length = 0;
  host.prepareWorkspace({ id: 'w-new', sessionIds: ['blank-session'] });
  host.setOrderNow(['w-new', 'p1', 'p2', 'u1']);
  host.emitSessionCreated({ id: 'blank-session' });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'w-new', 'u1']);
  host.dispose();
});

test('deleting workspaces keeps the remaining pinned block sorted by recent session activity', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2', 'p3'],
    workspaces: [
      { id: 'p1', sessionIds: ['s1'] },
      { id: 'p2', sessionIds: ['s2'] },
      { id: 'p3', sessionIds: ['s3'] },
      { id: 'u1', sessionIds: [] },
      { id: 'u2', sessionIds: [] },
    ],
    summaries: [
      { sessionId: 's1', updatedAt: 100 },
      { sessionId: 's2', updatedAt: 300 },
      { sessionId: 's3', updatedAt: 200 },
    ],
  });
  apply(host.ctx);
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p3', 'p1', 'u1', 'u2']);

  host.emitGlobalWithOrder(['u2', 'p1', 'p3', 'u1', 'p2'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p3', 'p1', 'u2', 'u1']);

  host.emitGlobalWithOrder(['u1', 'p3', 'p1'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p3', 'p1', 'u1']);

  host.emitGlobalWithOrder(['u1', 'p1'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'u1']);
  host.dispose();
});

test('a message in a pinned workspace moves it to the front of the pinned block without touching unpinned order', async () => {
  const host = createEventHost({
    pinned: ['p1', 'p2'],
    workspaces: [
      { id: 'p1', sessionIds: ['s1'] },
      { id: 'p2', sessionIds: ['s2'] },
      { id: 'u1', sessionIds: ['s3'] },
      { id: 'u2', sessionIds: ['s4'] },
    ],
    summaries: [
      { sessionId: 's1', updatedAt: 50 },
      { sessionId: 's2', updatedAt: 10 },
      { sessionId: 's3', updatedAt: 5 },
      { sessionId: 's4', updatedAt: 1 },
    ],
  });
  apply(host.ctx);
  await drain();
  assert.deepEqual(host.ids(), ['p1', 'p2', 'u1', 'u2']);

  host.calls.insertBefore.length = 0;
  host.emitUserMessage('s2');
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2']);
  assert.deepEqual(host.calls.insertBefore, [['p2', 'p1']]);

  host.calls.insertBefore.length = 0;
  host.emitUserMessage('s2');
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2']);
  assert.deepEqual(host.calls.insertBefore, [], 'a message in the first pinned workspace writes nothing');

  host.emitGlobalWithOrder(['p1', 'u1', 'p2', 'u2'], { stale: true });
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u1', 'u2'],
    'reconciliation keeps the realtime activity order of the pinned block');

  host.calls.insertBefore.length = 0;
  host.emitUserMessage('s4');
  await drain();
  assert.deepEqual(host.ids(), ['p2', 'p1', 'u2', 'u1']);
  assert.deepEqual(host.calls.insertBefore, [['u2', 'u1']]);
  host.dispose();
});
