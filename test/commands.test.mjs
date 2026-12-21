import assert from 'node:assert/strict';
import test from 'node:test';
import { registerWorkspacePinCommands } from '../src/commands.mjs';
import { createRecencyController } from '../src/recency.mjs';

function createRegistry(workspaces) {
  const order = workspaces.map((workspace) => ({
    id: workspace.id,
    title: workspace.title ?? workspace.id,
    path: workspace.path ?? `/workspaces/${workspace.id}`,
    sessionIds: [...(workspace.sessionIds ?? [])],
  }));
  return {
    archivedSessionIds: [],
    list: () => order.map((workspace) => ({ ...workspace, sessionIds: [...workspace.sessionIds] })),
    async insertBefore(id, beforeId) {
      const from = order.findIndex((workspace) => workspace.id === id);
      const moved = order.splice(from, 1)[0];
      const at = beforeId === undefined ? order.length : order.findIndex((workspace) => workspace.id === beforeId);
      order.splice(at, 0, moved);
      return order.map((workspace) => workspace.id);
    },
    order,
    ids: () => order.map((workspace) => workspace.id),
  };
}

function createCommands() {
  const registered = new Map();
  const disposed = [];
  return {
    registered,
    disposed,
    register(definition) {
      registered.set(definition.name, definition);
      const dispose = () => {
        registered.delete(definition.name);
        disposed.push(definition.name);
      };
      return dispose;
    },
  };
}

function createSetup(workspaces = [
  { id: 'w1', title: 'One', path: 'C:\\work\\one', sessionIds: ['s1'] },
  { id: 'w2', title: 'Two', path: 'C:\\work\\two', sessionIds: ['s2'] },
  { id: 'w3', title: 'Two', path: 'C:\\work\\two-b', sessionIds: ['s3'] },
]) {
  const registry = createRegistry(workspaces);
  const failures = [];
  const saved = [];
  const controller = createRecencyController({
    workspaceRegistry: registry,
    sessionController: { list: async () => ({ items: [] }) },
    pinStore: {
      load: () => [],
      save: async (ids) => { saved.push([...ids]); },
    },
    reportFailure: (failure) => failures.push(failure),
  });
  const commands = createCommands();
  const teardown = registerWorkspacePinCommands(commands, controller);
  const invoke = (name, sessionId, rawInput = '', signal = undefined) => {
    const definition = commands.registered.get(name);
    assert.ok(definition, `command ${name} must be registered`);
    return definition.handler({
      agent: { session: { id: sessionId } },
      rawInput,
      signal: signal ?? new AbortController().signal,
    });
  };
  return { registry, controller, commands, failures, saved, invoke, teardown };
}

test('pin commands register with stable names, descriptions and input hints, and tear down', () => {
  const { commands, teardown } = createSetup();
  assert.deepEqual([...commands.registered.keys()], ['pin-workspace', 'unpin-workspace', 'pinned-workspaces']);
  for (const definition of commands.registered.values()) {
    assert.equal(typeof definition.description, 'string');
    assert.ok(definition.description.length > 0);
  }
  assert.deepEqual(commands.registered.get('pin-workspace').input, { hint: '[workspace name or path]' });
  assert.deepEqual(commands.registered.get('unpin-workspace').input, { hint: '[workspace name or path]' });
  teardown();
  assert.equal(commands.registered.size, 0);
  assert.deepEqual(commands.disposed.sort(), ['pin-workspace', 'pinned-workspaces', 'unpin-workspace']);
});

test('pin-workspace pins the current session workspace or a named workspace', async () => {
  const { registry, saved, invoke } = createSetup();
  const current = await invoke('pin-workspace', 's2');
  assert.deepEqual(current, { kind: 'success', text: 'Pinned workspace "Two".' });
  assert.deepEqual(registry.ids(), ['w2', 'w1', 'w3']);
  assert.deepEqual(saved, [['w2']]);

  const repeated = await invoke('pin-workspace', 's2');
  assert.deepEqual(repeated, { kind: 'success', text: 'Workspace "Two" is already pinned.' });

  const byPath = await invoke('pin-workspace', 's1', ' c:\\work\\one ');
  assert.equal(byPath.kind, 'success');
  assert.match(byPath.text, /Pinned workspace "One"/u);
  assert.deepEqual(registry.ids(), ['w1', 'w2', 'w3']);
  assert.deepEqual(saved.at(-1), ['w1', 'w2']);

  const byId = await invoke('pin-workspace', 's1', 'w3');
  assert.equal(byId.kind, 'success');
  assert.deepEqual(registry.ids(), ['w3', 'w1', 'w2']);

  const ambiguous = await invoke('pin-workspace', 's1', 'Two');
  assert.equal(ambiguous.kind, 'error');
  assert.match(ambiguous.text, /Multiple workspaces match "Two"/u);

  const notFound = await invoke('pin-workspace', 's1', 'missing');
  assert.equal(notFound.kind, 'error');
  assert.match(notFound.text, /No workspace matches "missing"/u);

  const unowned = await invoke('pin-workspace', 'unknown');
  assert.equal(unowned.kind, 'error');
  assert.match(unowned.text, /does not belong to a workspace/u);
});

test('unpin-workspace removes pins and leaves the workspace in place', async () => {
  const { registry, saved, invoke } = createSetup();
  await invoke('pin-workspace', 's2');
  const unpinned = await invoke('unpin-workspace', 's2');
  assert.deepEqual(unpinned, { kind: 'success', text: 'Unpinned workspace "Two".' });
  assert.deepEqual(registry.ids(), ['w2', 'w1', 'w3']);
  assert.deepEqual(saved.at(-1), []);

  const repeated = await invoke('unpin-workspace', 's2');
  assert.deepEqual(repeated, { kind: 'success', text: 'Workspace "Two" is not pinned.' });

  const byTitle = await invoke('unpin-workspace', 's1', 'two');
  assert.equal(byTitle.kind, 'error');
  assert.match(byTitle.text, /Multiple workspaces match "two"/u);

  const notFound = await invoke('unpin-workspace', 's1', 'missing');
  assert.equal(notFound.kind, 'error');
  assert.match(notFound.text, /No workspace matches "missing"/u);

  const unowned = await invoke('unpin-workspace', 'unknown');
  assert.equal(unowned.kind, 'error');
  assert.match(unowned.text, /does not belong to a workspace/u);
});

test('pinned-workspaces lists pinned workspaces in pin order and rejects arguments', async () => {
  const { invoke } = createSetup();
  assert.deepEqual(await invoke('pinned-workspaces', 's1'), { kind: 'success', text: 'No pinned workspaces.' });
  await invoke('pin-workspace', 's2');
  await invoke('pin-workspace', 's1');
  const listed = await invoke('pinned-workspaces', 's1');
  assert.equal(listed.kind, 'success');
  assert.equal(listed.text, 'Pinned workspaces:\n1. One (C:\\work\\one)\n2. Two (C:\\work\\two)');
  const withArgs = await invoke('pinned-workspaces', 's1', ' extra');
  assert.equal(withArgs.kind, 'error');
  assert.match(withArgs.text, /Usage: \/pinned-workspaces/u);
});

test('pin commands forward invocation.signal and report cancellation from the controller', async () => {
  const calls = [];
  const controller = {
    resolveWorkspaceTarget: () => ({ status: 'ok', workspace: { id: 'w1', title: 'One', path: '/w1' } }),
    async pinWorkspace(workspaceId, signal) {
      calls.push(['pin', workspaceId, signal]);
      return { status: 'cancelled' };
    },
    async unpinWorkspace(workspaceId, signal) {
      calls.push(['unpin', workspaceId, signal]);
      return { status: 'cancelled' };
    },
    listPinnedWorkspaces: () => [],
  };
  const commands = createCommands();
  registerWorkspacePinCommands(commands, controller);
  const signal = new AbortController().signal;
  const invocation = (name) => commands.registered.get(name).handler({
    agent: { session: { id: 's1' } },
    rawInput: '',
    signal,
  });
  assert.deepEqual(await invocation('pin-workspace'), { kind: 'error', text: 'Cancelled.' });
  assert.deepEqual(await invocation('unpin-workspace'), { kind: 'error', text: 'Cancelled.' });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['pin', 'w1', signal]);
  assert.deepEqual(calls[1], ['unpin', 'w1', signal]);
});

test('aborted invocations cancel and partial registration failures roll back', async () => {
  const { registry, invoke, commands } = createSetup();
  const abort = new AbortController();
  abort.abort();
  const cancelledPin = await invoke('pin-workspace', 's2', '', abort.signal);
  assert.deepEqual(cancelledPin, { kind: 'error', text: 'Cancelled.' });
  assert.equal((await invoke('unpin-workspace', 's2', '', abort.signal)).kind, 'error');
  assert.equal((await invoke('pinned-workspaces', 's1', '', abort.signal)).kind, 'error');
  assert.deepEqual(registry.ids(), ['w1', 'w2', 'w3']);

  const disposed = createSetup();
  disposed.controller.dispose();
  const unavailable = await disposed.invoke('pin-workspace', 's2');
  assert.equal(unavailable.kind, 'error');
  assert.match(unavailable.text, /unavailable/u);

  const rollback = createCommands();
  const originalRegister = rollback.register.bind(rollback);
  let calls = 0;
  rollback.register = (definition) => {
    calls += 1;
    if (calls === 2) throw new Error('duplicate command');
    return originalRegister(definition);
  };
  assert.throws(() => registerWorkspacePinCommands(rollback, disposed.controller), /duplicate command/u);
  assert.equal(rollback.registered.has('pin-workspace'), false);
  assert.deepEqual(rollback.disposed, ['pin-workspace']);
});
