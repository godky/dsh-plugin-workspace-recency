/**
 * Slash commands for workspace pinning. Registered only when the Host
 * `commands` service is composed; all workspace state stays in the controller.
 */

function sessionIdOf(invocation) {
  const id = invocation?.agent?.session?.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

function inputOf(invocation) {
  return typeof invocation?.rawInput === 'string' ? invocation.rawInput : '';
}

function workspaceLabel(workspace, fallback) {
  const title = typeof workspace?.title === 'string' && workspace.title !== '' ? workspace.title : fallback;
  return `"${title}"`;
}

function resolutionFailure(resolution, query) {
  switch (resolution.status) {
    case 'no-workspace':
      return 'This session does not belong to a workspace. Pass a workspace name or path.';
    case 'not-found':
      return `No workspace matches "${query}".`;
    case 'ambiguous':
      return `Multiple workspaces match "${query}". Use the full path.`;
    default:
      return 'Workspace pins are unavailable right now.';
  }
}

async function handlePin(invocation, controller) {
  if (invocation?.signal?.aborted) return { kind: 'error', text: 'Cancelled.' };
  const query = inputOf(invocation).trim();
  const resolution = controller.resolveWorkspaceTarget(sessionIdOf(invocation), query);
  if (resolution.status !== 'ok') {
    return { kind: 'error', text: resolutionFailure(resolution, query) };
  }
  const target = resolution.workspace;
  const outcome = await controller.pinWorkspace(target.id, invocation?.signal);
  const label = workspaceLabel(outcome.workspace, target.title);
  switch (outcome.status) {
    case 'pinned':
      return { kind: 'success', text: `Pinned workspace ${label}.` };
    case 'already-pinned':
      return { kind: 'success', text: `Workspace ${label} is already pinned.` };
    case 'cancelled':
      return { kind: 'error', text: 'Cancelled.' };
    case 'missing':
      return { kind: 'error', text: 'The workspace no longer exists.' };
    default:
      return { kind: 'error', text: `Could not pin workspace ${label}.` };
  }
}

async function handleUnpin(invocation, controller) {
  if (invocation?.signal?.aborted) return { kind: 'error', text: 'Cancelled.' };
  const query = inputOf(invocation).trim();
  const resolution = controller.resolveWorkspaceTarget(sessionIdOf(invocation), query);
  if (resolution.status !== 'ok') {
    return { kind: 'error', text: resolutionFailure(resolution, query) };
  }
  const target = resolution.workspace;
  const outcome = await controller.unpinWorkspace(target.id, invocation?.signal);
  const label = workspaceLabel(outcome.workspace, target.title);
  switch (outcome.status) {
    case 'unpinned':
      return { kind: 'success', text: `Unpinned workspace ${label}.` };
    case 'not-pinned':
      return { kind: 'success', text: `Workspace ${label} is not pinned.` };
    case 'cancelled':
      return { kind: 'error', text: 'Cancelled.' };
    case 'missing':
      return { kind: 'error', text: 'The workspace no longer exists.' };
    default:
      return { kind: 'error', text: `Could not unpin workspace ${label}.` };
  }
}

function handleList(invocation, controller) {
  if (invocation?.signal?.aborted) return { kind: 'error', text: 'Cancelled.' };
  if (inputOf(invocation).trim() !== '') {
    return { kind: 'error', text: 'Usage: /pinned-workspaces (no arguments)' };
  }
  const pinned = controller.listPinnedWorkspaces();
  if (pinned.length === 0) return { kind: 'success', text: 'No pinned workspaces.' };
  const lines = pinned.map((workspace, index) => {
    const location = typeof workspace.path === 'string' && workspace.path !== '' ? ` (${workspace.path})` : '';
    return `${index + 1}. ${workspace.title}${location}`;
  });
  return { kind: 'success', text: `Pinned workspaces:\n${lines.join('\n')}` };
}

/**
 * Register the workspace pin commands on a Host command registry.
 *
 * @param {{register: (definition: object) => (() => void) | undefined}} commands - Host command registry.
 * @param {object} controller - Recency controller exposing the pin operations.
 * @returns {() => void} teardown that unregisters every registered command.
 */
export function registerWorkspacePinCommands(commands, controller) {
  const disposers = [];
  const register = (definition) => {
    const dispose = commands.register(definition);
    if (typeof dispose === 'function') disposers.push(dispose);
  };
  const disposeAll = () => {
    while (disposers.length > 0) {
      const dispose = disposers.pop();
      try { dispose(); } catch { /* registration cleanup must not block the rest */ }
    }
  };
  try {
    register({
      name: 'pin-workspace',
      description: 'Pin a workspace to the top of the workspace list',
      input: { hint: '[workspace name or path]' },
      handler: (invocation) => handlePin(invocation, controller),
    });
    register({
      name: 'unpin-workspace',
      description: 'Unpin a workspace so recent activity can move it again',
      input: { hint: '[workspace name or path]' },
      handler: (invocation) => handleUnpin(invocation, controller),
    });
    register({
      name: 'pinned-workspaces',
      description: 'List pinned workspaces',
      handler: (invocation) => handleList(invocation, controller),
    });
  } catch (error) {
    disposeAll();
    throw error;
  }
  return disposeAll;
}
