/**
 * Runtime owner for recent-session workspace ordering and workspace pins
 * (P2/P6): keeps the startup summary read off the serial write queue,
 * serializes every durable write, persists workspace pins, and reports
 * sanitized failures without throwing out of event delivery.
 */
import { ERROR_CODES, describeFailure } from './errors.mjs';
import {
  findMatchingWorkspaces,
  isHiddenSessionOrigin,
  isUserMessageEvent,
  latestActiveWorkspaceId,
  normalizePinnedWorkspaceIds,
  ownerWorkspaceId,
  planWorkspaceOrderMoves,
} from './plan.mjs';

/** Error name thrown by the registry when the workspace or anchor vanished before the write. */
const ORDER_INVALID_NAME = 'WorkspaceOrderInvalidError';

/** Abortable timeout for the one-time startup summary read (10 seconds). */
export const STARTUP_SYNC_TIMEOUT_MS = 10_000;

const NOOP_PIN_STORE = Object.freeze({
  load: () => [],
  save: async () => {},
});

function abortError(message) {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/**
 * Race a Host promise against an abort signal. The underlying promise always
 * keeps a rejection handler, so an abandoned slow read cannot become an
 * unhandled rejection after cancellation or timeout.
 */
function raceWithAbort(promise, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError('startup session summary read aborted'));
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

function normalizeLoadedPinnedIds(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const ids = [];
  for (const id of value) {
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function workspaceView(workspace) {
  return {
    id: workspace.id,
    title: typeof workspace.title === 'string' ? workspace.title : workspace.id,
    path: typeof workspace.path === 'string' ? workspace.path : '',
  };
}

/**
 * Create the runtime controller. `start()` asynchronously reads history
 * summaries without entering the write queue; `onSessionEvent` handles user
 * messages; `dispose()` stops both. Pin operations share the same serial write
 * queue and persist through `pinStore`.
 *
 * @param {{
 *   workspaceRegistry: {list: Function, insertBefore: Function, archivedSessionIds: readonly string[]},
 *   sessionController: {list: Function},
 *   reportFailure?: (failure: {code: string, name: string, message: string}) => void,
 *   startupTimeoutMs?: number,
 *   pinStore?: {load: () => unknown, save: (ids: readonly string[]) => Promise<void>},
 * }} ports - Host services, failure sink, optional test timeout and pin store.
 */
export function createRecencyController({
  workspaceRegistry,
  sessionController,
  reportFailure = () => {},
  startupTimeoutMs = STARTUP_SYNC_TIMEOUT_MS,
  pinStore = NOOP_PIN_STORE,
}) {
  let disposed = false;
  let startupCancelled = false;
  let cancelStartupRead = null;
  let pinnedIds = [];
  let tail = Promise.resolve();

  const report = (code, error) => {
    const failure = describeFailure(error, code);
    try {
      reportFailure(failure);
    } catch {
      // A failing log sink must never poison the serial reorder queue (P6).
    }
  };

  try {
    const load = typeof pinStore?.load === 'function' ? pinStore.load : NOOP_PIN_STORE.load;
    pinnedIds = normalizeLoadedPinnedIds(load.call(pinStore));
  } catch (error) {
    pinnedIds = [];
    report(ERROR_CODES.PIN_FAILED, error);
  }

  const savePinned = async (ids, signal) => {
    if (signal?.aborted === true) throw abortError('pin write aborted');
    if (typeof pinStore?.save !== 'function') return;
    await pinStore.save([...ids], { signal });
  };

  const readArchivedSessionIds = () => {
    try {
      const value = workspaceRegistry.archivedSessionIds;
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };

  const isArchived = (sessionId) => readArchivedSessionIds().includes(sessionId);

  // Serial write queue: each task reads fresh registry order, so rapid messages
  // settle on the last workspace that actually received activity.
  const schedule = (task, failureCode = ERROR_CODES.REORDER_FAILED) => {
    const run = tail.then(async () => {
      if (disposed) return { ok: false, cancelled: true };
      try {
        return { ok: true, value: await task() };
      } catch (error) {
        if (!disposed) report(failureCode, error);
        return { ok: false, error };
      }
    });
    tail = run.then(() => undefined);
    return run;
  };

  const applyPlannedOrder = async (workspaces, targetId) => {
    const moves = planWorkspaceOrderMoves(workspaces, pinnedIds, targetId);
    if (moves.length === 0) return false;
    for (const move of moves) {
      if (disposed) return false;
      try {
        await workspaceRegistry.insertBefore(move.id, move.beforeId);
      } catch (error) {
        // The registry rejects ids missing from the durable order; that is a
        // concurrent delete between list() and insertBefore(), not a failure to retry.
        if (error?.name === ORDER_INVALID_NAME) return false;
        throw error;
      }
    }
    return true;
  };

  const cancelStartup = () => {
    startupCancelled = true;
    const cancel = cancelStartupRead;
    cancelStartupRead = null;
    if (cancel !== null) cancel();
  };

  const onSessionEvent = (session, event) => {
    if (disposed || !isUserMessageEvent(event)) return;
    const sessionId = session?.id;
    if (typeof sessionId !== 'string' || sessionId === '') return;
    if (isHiddenSessionOrigin(session?.header?.origin)) return;
    if (isArchived(sessionId)) return;
    // Only a confirmed visible, unarchived, workspace-owned user message may
    // abandon the in-flight startup read. An invalid message must leave startup
    // running so pinned-block restoration still happens.
    let owned = false;
    let listFailed = false;
    try {
      owned = ownerWorkspaceId(workspaceRegistry.list(), sessionId) !== undefined;
    } catch {
      listFailed = true;
    }
    if (!owned && !listFailed) return;
    if (owned) cancelStartup();
    schedule(async () => {
      if (disposed) return;
      // Archived state can change between event delivery and task execution.
      if (isArchived(sessionId)) return;
      const workspaces = workspaceRegistry.list();
      const owner = ownerWorkspaceId(workspaces, sessionId);
      if (owner === undefined) return;
      await applyPlannedOrder(workspaces, owner);
    });
  };

  const start = async () => {
    if (disposed || startupCancelled) return;
    let initial;
    try {
      initial = workspaceRegistry.list();
    } catch (error) {
      report(ERROR_CODES.REORDER_FAILED, error);
      return;
    }
    if (!Array.isArray(initial) || initial.length < 2) return;

    const timeoutMs = Number.isFinite(startupTimeoutMs) && startupTimeoutMs > 0
      ? startupTimeoutMs
      : STARTUP_SYNC_TIMEOUT_MS;
    const readAbort = new AbortController();
    const cancel = () => readAbort.abort();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      readAbort.abort();
    }, timeoutMs);
    cancelStartupRead = cancel;
    const cleanup = () => {
      clearTimeout(timer);
      if (cancelStartupRead === cancel) cancelStartupRead = null;
    };

    let summaries = null;
    let listPromise;
    try {
      listPromise = Promise.resolve(sessionController.list({}, readAbort.signal));
    } catch (error) {
      cleanup();
      if (disposed || startupCancelled) return;
      report(ERROR_CODES.REORDER_FAILED, error);
      listPromise = undefined;
    }

    if (listPromise !== undefined) {
      try {
        const result = await raceWithAbort(listPromise, readAbort.signal);
        cleanup();
        if (disposed || startupCancelled) return;
        summaries = Array.isArray(result?.items) ? result.items : [];
      } catch (error) {
        cleanup();
        if (disposed || startupCancelled) return;
        if (timedOut) {
          const timeoutError = new Error('startup session summary read timed out');
          timeoutError.name = 'TimeoutError';
          report(ERROR_CODES.REORDER_FAILED, timeoutError);
        } else {
          report(ERROR_CODES.REORDER_FAILED, error);
        }
        summaries = null;
      }
    }
    if (disposed || startupCancelled) return;

    // Enqueue exactly one startup task for both the pinned-block restoration
    // and the optional activity target. A failed, timed-out or malformed
    // summary read still normalizes the pinned block with target undefined.
    // If a valid user message arrived meanwhile, startupCancelled discards
    // this stale task; the message task restores the same order.
    await schedule(async () => {
      if (disposed || startupCancelled) return;
      const workspaces = workspaceRegistry.list();
      if (!Array.isArray(workspaces) || workspaces.length < 2) return;
      const archived = readArchivedSessionIds();
      const target = summaries === null
        ? undefined
        : latestActiveWorkspaceId(workspaces, summaries, archived, pinnedIds);
      await applyPlannedOrder(workspaces, target);
    });
  };

  const resolveWorkspaceTarget = (sessionId, query) => {
    if (disposed) return { status: 'unavailable' };
    let workspaces;
    try {
      workspaces = workspaceRegistry.list();
    } catch (error) {
      report(ERROR_CODES.PIN_FAILED, error);
      return { status: 'unavailable' };
    }
    if (!Array.isArray(workspaces)) return { status: 'unavailable' };
    const text = typeof query === 'string' ? query.trim() : '';
    if (text === '') {
      const owner = ownerWorkspaceId(workspaces, sessionId);
      if (owner === undefined) return { status: 'no-workspace' };
      const workspace = workspaces.find((candidate) => candidate?.id === owner);
      return workspace === undefined
        ? { status: 'no-workspace' }
        : { status: 'ok', workspace: workspaceView(workspace) };
    }
    const matches = findMatchingWorkspaces(workspaces, text);
    if (matches.length === 0) return { status: 'not-found' };
    if (matches.length > 1) return { status: 'ambiguous' };
    return { status: 'ok', workspace: workspaceView(matches[0]) };
  };

  const pinWorkspace = async (workspaceId, signal) => {
    if (disposed || typeof workspaceId !== 'string' || workspaceId === '') return { status: 'unavailable' };
    if (signal?.aborted === true) return { status: 'cancelled' };
    const outcome = await schedule(async () => {
      if (disposed) return { status: 'unavailable' };
      if (signal?.aborted === true) return { status: 'cancelled' };
      const workspaces = workspaceRegistry.list();
      if (!Array.isArray(workspaces)) return { status: 'unavailable' };
      const workspace = workspaces.find((candidate) => candidate?.id === workspaceId);
      const normalized = normalizePinnedWorkspaceIds(workspaces, pinnedIds);
      if (workspace === undefined) return { status: 'missing' };
      if (normalized.includes(workspaceId)) {
        pinnedIds = normalized;
        return { status: 'already-pinned', workspace: workspaceView(workspace) };
      }
      if (signal?.aborted === true) return { status: 'cancelled' };
      const nextPinned = [workspaceId, ...normalized];
      try {
        await savePinned(nextPinned, signal);
      } catch (error) {
        if (error?.name === 'AbortError') return { status: 'cancelled' };
        throw error;
      }
      // savePinned resolved: the pin document is committed. From this point the
      // in-memory pin set and workspace order follow unconditionally.
      pinnedIds = nextPinned;
      try {
        await applyPlannedOrder(workspaces, undefined);
      } catch (error) {
        // Pin state is durable; report the failed order write without undoing it.
        report(ERROR_CODES.REORDER_FAILED, error);
      }
      return { status: 'pinned', workspace: workspaceView(workspace) };
    }, ERROR_CODES.PIN_FAILED);
    if (!outcome.ok) return { status: outcome.cancelled ? 'unavailable' : 'failed' };
    return outcome.value;
  };

  const unpinWorkspace = async (workspaceId, signal) => {
    if (disposed || typeof workspaceId !== 'string' || workspaceId === '') return { status: 'unavailable' };
    if (signal?.aborted === true) return { status: 'cancelled' };
    const outcome = await schedule(async () => {
      if (disposed) return { status: 'unavailable' };
      if (signal?.aborted === true) return { status: 'cancelled' };
      const workspaces = workspaceRegistry.list();
      if (!Array.isArray(workspaces)) return { status: 'unavailable' };
      const normalized = normalizePinnedWorkspaceIds(workspaces, pinnedIds);
      const workspace = workspaces.find((candidate) => candidate?.id === workspaceId);
      if (!normalized.includes(workspaceId)) {
        if (workspace === undefined) return { status: 'missing' };
        pinnedIds = normalized;
        return { status: 'not-pinned', workspace: workspaceView(workspace) };
      }
      if (signal?.aborted === true) return { status: 'cancelled' };
      const nextPinned = normalized.filter((id) => id !== workspaceId);
      try {
        await savePinned(nextPinned, signal);
      } catch (error) {
        if (error?.name === 'AbortError') return { status: 'cancelled' };
        throw error;
      }
      // savePinned resolved: the pin document is committed. From this point the
      // in-memory pin set follows unconditionally.
      pinnedIds = nextPinned;
      return {
        status: 'unpinned',
        workspace: workspace === undefined ? { id: workspaceId, title: workspaceId, path: '' } : workspaceView(workspace),
      };
    }, ERROR_CODES.PIN_FAILED);
    if (!outcome.ok) return { status: outcome.cancelled ? 'unavailable' : 'failed' };
    return outcome.value;
  };

  const getPinnedWorkspaceIds = () => {
    if (disposed) return [];
    let workspaces;
    try {
      workspaces = workspaceRegistry.list();
    } catch (error) {
      report(ERROR_CODES.PIN_FAILED, error);
      return [];
    }
    if (!Array.isArray(workspaces)) return [];
    return normalizePinnedWorkspaceIds(workspaces, pinnedIds);
  };

  const listPinnedWorkspaces = () => {
    if (disposed) return [];
    let workspaces;
    try {
      workspaces = workspaceRegistry.list();
    } catch (error) {
      report(ERROR_CODES.PIN_FAILED, error);
      return [];
    }
    if (!Array.isArray(workspaces)) return [];
    const byId = new Map();
    for (const workspace of workspaces) {
      if (workspace !== null && typeof workspace === 'object' && typeof workspace.id === 'string' && !byId.has(workspace.id)) {
        byId.set(workspace.id, workspace);
      }
    }
    return normalizePinnedWorkspaceIds(workspaces, pinnedIds).map((id) => workspaceView(byId.get(id)));
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    const cancel = cancelStartupRead;
    cancelStartupRead = null;
    if (cancel !== null) cancel();
  };

  return {
    start,
    onSessionEvent,
    dispose,
    resolveWorkspaceTarget,
    pinWorkspace,
    unpinWorkspace,
    getPinnedWorkspaceIds,
    listPinnedWorkspaces,
  };
}
