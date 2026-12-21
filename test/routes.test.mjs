import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { apply, inject, name } from '../src/index.mjs';
import { PIN_STORE_FILENAME } from '../src/pins.mjs';
import { PIN_ROUTE_PATH, createPinRouteHandler } from '../src/routes.mjs';

const ROUTE = `http://dsh.invalid${PIN_ROUTE_PATH}`;

function createStubController(overrides = {}) {
  const state = {
    pinned: [...(overrides.pinned ?? ['w2'])],
    pinCalls: [],
    unpinCalls: [],
    pinSignals: [],
    unpinSignals: [],
  };
  const controller = {
    state,
    getPinnedWorkspaceIds() {
      if (overrides.getPinnedWorkspaceIds !== undefined) return overrides.getPinnedWorkspaceIds(state);
      return [...state.pinned];
    },
    async pinWorkspace(workspaceId, signal) {
      state.pinCalls.push(workspaceId);
      state.pinSignals.push(signal);
      if (overrides.pinWorkspace !== undefined) return overrides.pinWorkspace(workspaceId, state, signal);
      if (!state.pinned.includes(workspaceId)) state.pinned.unshift(workspaceId);
      return { status: 'pinned', workspace: { id: workspaceId, title: workspaceId, path: '' } };
    },
    async unpinWorkspace(workspaceId, signal) {
      state.unpinCalls.push(workspaceId);
      state.unpinSignals.push(signal);
      if (overrides.unpinWorkspace !== undefined) return overrides.unpinWorkspace(workspaceId, state, signal);
      state.pinned = state.pinned.filter((id) => id !== workspaceId);
      return { status: 'unpinned', workspace: { id: workspaceId, title: workspaceId, path: '' } };
    },
  };
  return controller;
}

const post = (body) => new Request(ROUTE, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('pin route GET returns the pinned ids with no-store caching', async () => {
  const controller = createStubController();
  const handler = createPinRouteHandler(controller);
  const response = await handler(new Request(ROUTE, { method: 'GET' }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, pinnedWorkspaceIds: ['w2'] });
});

test('pin route POST pins and unpins workspaces and echoes the new id set', async () => {
  const controller = createStubController();
  const handler = createPinRouteHandler(controller);
  const pinnedRequest = post({ workspaceId: 'w1', pinned: true });
  const pinned = await handler(pinnedRequest);
  assert.equal(pinned.status, 200);
  assert.deepEqual(await pinned.json(), {
    ok: true,
    status: 'pinned',
    pinnedWorkspaceIds: ['w1', 'w2'],
  });
  assert.deepEqual(controller.state.pinCalls, ['w1']);
  assert.equal(controller.state.pinSignals[0], pinnedRequest.signal);

  const unpinnedRequest = post({ workspaceId: 'w2', pinned: false });
  const unpinned = await handler(unpinnedRequest);
  assert.equal(unpinned.status, 200);
  assert.deepEqual(await unpinned.json(), {
    ok: true,
    status: 'unpinned',
    pinnedWorkspaceIds: ['w1'],
  });
  assert.deepEqual(controller.state.unpinCalls, ['w2']);
  assert.equal(controller.state.unpinSignals[0], unpinnedRequest.signal);
});

test('pin route trims workspaceId before using it and rejects oversized ids after trimming', async () => {
  const controller = createStubController();
  const handler = createPinRouteHandler(controller);
  const response = await handler(post({ workspaceId: '  w1 \t', pinned: true }));
  assert.equal(response.status, 200);
  assert.deepEqual(controller.state.pinCalls, ['w1']);
  assert.deepEqual(await response.json(), {
    ok: true,
    status: 'pinned',
    pinnedWorkspaceIds: ['w1', 'w2'],
  });
  const tooLong = await handler(post({ workspaceId: ` ${'w'.repeat(513)} `, pinned: true }));
  assert.equal(tooLong.status, 400);
  assert.deepEqual(await tooLong.json(), { ok: false, status: 'bad-request' });
  const boundary = await handler(post({ workspaceId: ` ${'w'.repeat(512)} `, pinned: true }));
  assert.equal(boundary.status, 200);
  assert.equal(controller.state.pinCalls.at(-1).length, 512);
});

test('pin route GET reports a controller failure without throwing', async () => {
  const handler = createPinRouteHandler(createStubController({
    getPinnedWorkspaceIds: () => { throw new Error('pin state exploded'); },
  }));
  const response = await handler(new Request(ROUTE, { method: 'GET' }));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { ok: false, status: 'failed' });
});

test('pin route maps idempotent and host failure outcomes to stable statuses', async () => {
  const idempotent = createPinRouteHandler(createStubController({
    pinWorkspace: () => ({ status: 'already-pinned', workspace: { id: 'w2', title: 'ok', path: '' } }),
    unpinWorkspace: () => ({ status: 'not-pinned', workspace: { id: 'w2', title: 'ok', path: '' } }),
  }));
  const alreadyPinned = await idempotent(post({ workspaceId: 'w2', pinned: true }));
  assert.equal(alreadyPinned.status, 200);
  assert.deepEqual(await alreadyPinned.json(), {
    ok: true,
    status: 'already-pinned',
    pinnedWorkspaceIds: ['w2'],
  });
  const notPinned = await idempotent(post({ workspaceId: 'w2', pinned: false }));
  assert.equal(notPinned.status, 200);
  assert.deepEqual(await notPinned.json(), {
    ok: true,
    status: 'not-pinned',
    pinnedWorkspaceIds: ['w2'],
  });

  for (const [status, expected] of [['missing', 404], ['unavailable', 503], ['failed', 500], ['weird', 500]]) {
    const handler = createPinRouteHandler(createStubController({
      pinWorkspace: () => ({ status }),
    }));
    const response = await handler(post({ workspaceId: 'w2', pinned: true }));
    assert.equal(response.status, expected, status);
    assert.deepEqual(await response.json(), { ok: false, status: status === 'missing' || status === 'unavailable' ? status : 'failed' });
  }

  const throwing = createPinRouteHandler(createStubController({
    pinWorkspace: () => { throw new Error('unexpected'); },
  }));
  const thrown = await throwing(post({ workspaceId: 'w2', pinned: true }));
  assert.equal(thrown.status, 500);
  assert.deepEqual(await thrown.json(), { ok: false, status: 'failed' });
});

test('pin route maps cancelled mutations to a 409 conflict for both pin and unpin', async () => {
  for (const pinned of [true, false]) {
    const controller = createStubController({
      pinWorkspace: () => ({ status: 'cancelled' }),
      unpinWorkspace: () => ({ status: 'cancelled' }),
    });
    const handler = createPinRouteHandler(controller);
    const response = await handler(post({ workspaceId: ' w2 ', pinned }));
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { ok: false, status: 'cancelled' });
    assert.deepEqual(pinned ? controller.state.pinCalls : controller.state.unpinCalls, ['w2']);
  }
});

test('pin route rejects malformed bodies, unsupported methods and oversized ids', async () => {
  const handler = createPinRouteHandler(createStubController());
  const invalidBodies = [
    '{',
    'null',
    '[]',
    { workspaceId: 'w1' },
    { workspaceId: '', pinned: true },
    { workspaceId: '   ', pinned: true },
    { workspaceId: 'w'.repeat(513), pinned: true },
    { workspaceId: 42, pinned: true },
    { workspaceId: 'w1', pinned: 'yes' },
  ];
  for (const body of invalidBodies) {
    const response = await handler(post(body));
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { ok: false, status: 'bad-request' });
  }
  const put = await handler(new Request(ROUTE, { method: 'PUT' }));
  assert.equal(put.status, 405);
  assert.deepEqual(await put.json(), { ok: false, status: 'method-not-allowed' });
});

test('apply wires the pin route and slash commands through optional services', async () => {
  assert.equal(name, 'workspace-recency');
  assert.deepEqual([...inject], ['workspaceRegistry', 'sessionController']);
  const profileDir = await mkdtemp(join(tmpdir(), 'workspace-recency-profile-'));
  const routes = [];
  const commands = new Map();
  const injectedDeps = [];
  const order = [{ id: 'w1', sessionIds: ['s1'] }, { id: 'w2', sessionIds: ['s2'] }];
  const archived = [];
  const registry = {
    list: () => order.map((workspace) => ({ ...workspace, sessionIds: [...workspace.sessionIds] })),
    insertBefore: async (id, beforeId) => {
      const from = order.findIndex((workspace) => workspace.id === id);
      const moved = order.splice(from, 1)[0];
      const at = beforeId === undefined ? order.length : order.findIndex((workspace) => workspace.id === beforeId);
      order.splice(at, 0, moved);
      return order.map((workspace) => workspace.id);
    },
    get archivedSessionIds() { return archived; },
  };
  const services = {
    profileContext: { dir: profileDir },
    connection: {
      fetch: {
        register(route) {
          routes.push(route);
          return async () => { const index = routes.indexOf(route); if (index >= 0) routes.splice(index, 1); };
        },
      },
    },
    commands: {
      register(definition) {
        commands.set(definition.name, definition);
        return () => { commands.delete(definition.name); };
      },
    },
  };
  const teardown = [];
  const scope = {
    connection: services.connection,
    commands: services.commands,
    effect(callback) {
      const dispose = callback();
      if (typeof dispose === 'function') teardown.push(dispose);
      return () => { if (typeof dispose === 'function') dispose(); };
    },
  };
  const ctx = {
    workspaceRegistry: registry,
    sessionController: { list: async () => ({ items: [] }) },
    logger: { warn() {} },
    on() { return () => {}; },
    effect(callback) {
      const stop = callback();
      teardown.push(stop);
      return () => { if (typeof stop === 'function') stop(); };
    },
    get(key) { return services[key]; },
    inject(deps, callback) {
      injectedDeps.push([...deps]);
      callback(scope);
      return { dispose: async () => {} };
    },
  };
  try {
    apply(ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(injectedDeps, [['connection'], ['commands']]);
    assert.equal(routes.length, 1);
    assert.equal(routes[0].path, PIN_ROUTE_PATH);
    assert.deepEqual(routes[0].methods, ['GET', 'POST']);
    assert.equal(routes[0].requestBody, 'buffered');
    assert.deepEqual([...commands.keys()].sort(), ['pin-workspace', 'pinned-workspaces', 'unpin-workspace']);
    const response = await routes[0].fetch(post({ workspaceId: 'w2', pinned: true }));
    assert.equal(response.status, 200);
    assert.deepEqual(order.map((workspace) => workspace.id), ['w2', 'w1']);
    const stored = JSON.parse(await readFile(join(profileDir, PIN_STORE_FILENAME), 'utf8'));
    assert.deepEqual(stored, { version: 1, pinnedWorkspaceIds: ['w2'] });
    while (teardown.length > 0) {
      const stop = teardown.pop();
      if (typeof stop === 'function') await stop();
    }
    assert.equal(routes.length, 0);
    assert.equal(commands.size, 0);
  } finally {
    await rm(profileDir, { recursive: true, force: true });
  }
});
