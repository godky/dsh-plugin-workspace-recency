/**
 * Runtime owner for recent-session workspace ordering and workspace pins
 * (P2/P6): keeps the startup summary read off the serial write queue,
 * serializes every durable write, persists workspace pins, reconciles the
 * pinned block after external workspace changes, and reports sanitized
 * failures without throwing out of event delivery.
 */
import { ERROR_CODES, describeFailure } from './errors.mjs';
import {
  compareWorkspaceActivity,
  isHiddenSessionOrigin,
  isUserMessageEvent,
  latestActiveWorkspaceIdFromActivity,
  latestSessionActivity,
  normalizePinnedWorkspaceIds,
  ownerWorkspaceId,
  parseWorkspaceOrderChange,
  planNextWorkspaceOrderMove,
  shouldNormalizeWorkspaceOrder,
  workspaceOrderIdsFromList,
} from './plan.mjs';

/** Error name thrown by the registry when the workspace or anchor vanished before the write. */
const ORDER_INVALID_NAME = 'WorkspaceOrderInvalidError';

/** Error name used when a reorder pass exhausts its bounded step limit. */
const ORDER_UNSETTLED_NAME = 'WorkspaceOrderUnsettledError';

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

/** Yield one macrotask so the registry publishes its state after domain/changed. */
function yieldToMacrotask() {
  return new Promise((resolve) => setTimeout(resolve, 0));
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

function workspaceListReadError(message) {
  const error = new Error(message);
  error.name = 'WorkspaceRegistryReadError';
  return error;
}

function workspaceOrderUnsettledError() {
  const error = new Error('workspace order did not settle within the step limit');
  error.name = ORDER_UNSETTLED_NAME;
  return error;
}

/**
 * Advance a validated workspace list snapshot by one insertBefore-like move
 * without mutating the input, matching the registry's move semantics.
 */
function advanceOrderSnapshot(workspaces, move) {
  if (!Array.isArray(workspaces)) return workspaces;
  const item = workspaces.find((workspace) => workspace?.id === move.id);
  if (item === undefined) return workspaces;
  const without = workspaces.filter((workspace) => workspace?.id !== move.id);
  if (move.beforeId === undefined) return [...without, item];
  const at = without.findIndex((workspace) => workspace?.id === move.beforeId);
  return at < 0
    ? [...without, item]
    : [...without.slice(0, at), item, ...without.slice(at)];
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
 * summaries without entering the write queue; `onSessionEvent`,
 * `onDomainChanged` and `onSessionCreated` handle live host notifications;
 * `dispose()` stops all of them. Pin operations share the same serial write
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
  // Session-level activity contributions: sessionId -> { summaryAt?, realtime? }.
  // Workspace activity is derived from current ownership and archived state
  // whenever an order is planned, so archiving a session drops its cached
  // contribution on the next reorder (reconcile, pin/unpin or message).
  const activityBySession = new Map();
  let realtimeClock = 0;
  let tail = Promise.resolve();
  let knownOrder = null;
  let reconcileScheduled = false;
  let reconcileQueued = false;
  let reconcileRecheck = false;
  let wantPinnedNormalize = false;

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

  const hasPinnedIds = () => pinnedIds.some((id) => typeof id === 'string' && id !== '');

  const hasPinnedIdInKnownOrder = () => {
    if (!hasPinnedIds()) return false;
    if (!Array.isArray(knownOrder)) return true;
    return knownOrder.some((id) => pinnedIds.includes(id));
  };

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

  const rememberSummaryActivity = (workspaces, summaries, archivedSessionIds) => {
    const latestBySession = latestSessionActivity(summaries, archivedSessionIds);
    if (latestBySession.size === 0 || !Array.isArray(workspaces)) return;
    const owned = new Set();
    for (const workspace of workspaces) {
      if (workspace === null || typeof workspace !== 'object'
        || typeof workspace.id !== 'string' || workspace.id === ''
        || !Array.isArray(workspace.sessionIds)) continue;
      for (const sessionId of workspace.sessionIds) {
        if (typeof sessionId === 'string' && latestBySession.has(sessionId)) owned.add(sessionId);
      }
    }
    for (const sessionId of owned) {
      const updatedAt = latestBySession.get(sessionId);
      const entry = activityBySession.get(sessionId) ?? {};
      if (entry.summaryAt === undefined || updatedAt > entry.summaryAt) {
        entry.summaryAt = updatedAt;
        activityBySession.set(sessionId, entry);
      }
    }
  };

  // Realtime messages have no timestamp payload; allocate a globally monotonic
  // sequence that always ranks above every startup summary timestamp while
  // preserving the order among multiple live messages.
  const rememberRealtimeActivity = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId === '') return;
    realtimeClock += 1;
    const entry = activityBySession.get(sessionId) ?? {};
    entry.realtime = realtimeClock;
    activityBySession.set(sessionId, entry);
  };

  const currentActivityByWorkspace = (workspaces) => {
    const activity = new Map();
    if (!Array.isArray(workspaces)) return activity;
    const archived = new Set(readArchivedSessionIds());
    for (const workspace of workspaces) {
      if (workspace === null || typeof workspace !== 'object'
        || typeof workspace.id !== 'string' || workspace.id === ''
        || !Array.isArray(workspace.sessionIds)) continue;
      let best;
      for (const sessionId of workspace.sessionIds) {
        if (typeof sessionId !== 'string' || sessionId === '' || archived.has(sessionId)) continue;
        const entry = activityBySession.get(sessionId);
        if (entry === undefined) continue;
        const candidate = entry.realtime !== undefined ? { realtime: entry.realtime } : entry.summaryAt;
        if (candidate === undefined) continue;
        if (best === undefined || compareWorkspaceActivity(candidate, best) > 0) best = candidate;
      }
      if (best !== undefined) activity.set(workspace.id, best);
    }
    return activity;
  };

  const rememberKnownOrder = (workspaces) => {
    const ids = workspaceOrderIdsFromList(workspaces);
    if (ids !== undefined) knownOrder = ids;
    return ids;
  };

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

  // Apply the planned order one write at a time, preferring a fresh registry
  // read before every move so external changes between writes cannot leave a
  // stale anchor behind. When a read throws or returns an invalid list, fall
  // back to the last validated snapshot (advanced locally after each
  // successful move) and keep finishing the remaining moves; the pass fails
  // only when no usable fallback exists or the bounded step limit is reached
  // without confirming a stable order, and never reports success then.
  const applyPlannedOrder = async (
    workspaces,
    targetId,
    activity = currentActivityByWorkspace(workspaces),
    { fallbackSnapshot } = {},
  ) => {
    let lastValidated;
    if (workspaceOrderIdsFromList(workspaces) !== undefined) {
      lastValidated = workspaces;
    } else if (workspaceOrderIdsFromList(fallbackSnapshot) !== undefined) {
      lastValidated = fallbackSnapshot;
    }
    if (lastValidated !== undefined) rememberKnownOrder(lastValidated);
    let changed = false;
    let steps = 0;
    let maxSteps = Math.max(Array.isArray(lastValidated) ? lastValidated.length : 0, 2);
    while (steps < maxSteps) {
      if (disposed) return { ok: false, changed };
      let latest;
      let readError;
      try {
        const listed = workspaceRegistry.list();
        if (workspaceOrderIdsFromList(listed) !== undefined) {
          latest = listed;
        } else {
          readError = workspaceListReadError('workspace list unavailable while applying workspace order');
        }
      } catch (error) {
        readError = error;
      }
      if (latest !== undefined) {
        lastValidated = latest;
      } else if (lastValidated !== undefined) {
        latest = lastValidated;
      } else {
        return { ok: false, changed, error: readError };
      }
      const ids = rememberKnownOrder(latest);
      if (ids === undefined) return { ok: false, changed, error: readError };
      if (ids.length < 2) return { ok: true, changed };
      if (steps === 0) maxSteps = Math.max(maxSteps, ids.length);
      const move = planNextWorkspaceOrderMove(latest, pinnedIds, targetId, activity);
      if (move === undefined) return { ok: true, changed };
      if (disposed) return { ok: false, changed };
      try {
        await workspaceRegistry.insertBefore(move.id, move.beforeId);
        changed = true;
      } catch (error) {
        // The registry rejects ids missing from the durable order; that is a
        // concurrent delete between list() and insertBefore(), not a failure to retry.
        if (error?.name === ORDER_INVALID_NAME) return { ok: false, changed };
        throw error;
      }
      const advanced = advanceOrderSnapshot(latest, move);
      lastValidated = advanced;
      const advancedIds = workspaceOrderIdsFromList(advanced);
      if (advancedIds !== undefined) knownOrder = advancedIds;
      steps += 1;
    }
    return { ok: false, changed, error: workspaceOrderUnsettledError() };
  };

  const reportUnsettled = (result) => {
    if (!disposed && result?.ok === false && result.error?.name === ORDER_UNSETTLED_NAME) {
      report(ERROR_CODES.REORDER_FAILED, result.error);
    }
  };

  const cancelStartup = () => {
    startupCancelled = true;
    const cancel = cancelStartupRead;
    cancelStartupRead = null;
    if (cancel !== null) cancel();
  };

  const normalizePinnedBlock = async (workspaces, options) => {
    try {
      const result = await applyPlannedOrder(workspaces, undefined, undefined, options);
      if (!result.ok && !disposed && result.error !== undefined) {
        report(ERROR_CODES.REORDER_FAILED, result.error);
      }
    } catch (error) {
      report(ERROR_CODES.REORDER_FAILED, error);
    }
  };

  const requestReconcile = () => {
    if (disposed) return;
    if (reconcileQueued) {
      reconcileRecheck = true;
      return;
    }
    if (reconcileScheduled) return;
    reconcileScheduled = true;
    // Coalesce same-turn domain bursts before scheduling on the serial queue;
    // the queued task still yields a macrotask before reading.
    Promise.resolve().then(() => {
      reconcileScheduled = false;
      if (disposed) return;
      enqueueReconcile();
    });
  };

  const enqueueReconcile = () => {
    if (disposed) return;
    reconcileQueued = true;
    reconcileRecheck = false;
    schedule(async () => {
      try {
        if (disposed) return;
        const normalizePins = wantPinnedNormalize;
        wantPinnedNormalize = false;
        if (!normalizePins || !hasPinnedIds()) return;
        // Let the registry publish its state after the domain/changed emission.
        await yieldToMacrotask();
        if (disposed) return;
        let workspaces;
        try {
          workspaces = workspaceRegistry.list();
        } catch (error) {
          report(ERROR_CODES.REORDER_FAILED, error);
          return;
        }
        if (!Array.isArray(workspaces)) return;
        rememberKnownOrder(workspaces);
        if (workspaces.length === 0) return;
        try {
          const result = await applyPlannedOrder(workspaces, undefined);
          reportUnsettled(result);
        } catch (error) {
          report(ERROR_CODES.REORDER_FAILED, error);
        }
      } finally {
        reconcileQueued = false;
        if (!disposed && reconcileRecheck) {
          reconcileRecheck = false;
          requestReconcile();
        }
      }
    });
  };

  const onDomainChanged = (change) => {
    if (disposed) return;
    try {
      const order = parseWorkspaceOrderChange(change);
      if (order !== undefined) {
        const previousKnown = knownOrder;
        const needsNormalize = hasPinnedIds()
          && shouldNormalizeWorkspaceOrder(change, previousKnown, pinnedIds);
        knownOrder = order;
        if (needsNormalize) {
          wantPinnedNormalize = true;
          requestReconcile();
        }
      }
    } catch {
      // A hostile or malformed change event must never escape into domain emission.
    }
  };

  const onSessionCreated = () => {
    if (disposed || !hasPinnedIdInKnownOrder()) return;
    wantPinnedNormalize = true;
    requestReconcile();
  };

  const onSessionEvent = (session, event) => {
    if (disposed || !isUserMessageEvent(event)) return;
    const sessionId = session?.id;
    if (typeof sessionId !== 'string' || sessionId === '') return;
    if (isHiddenSessionOrigin(session?.header?.origin)) return;
    if (isArchived(sessionId)) return;
    // Only a confirmed visible, unarchived, workspace-owned user message may
    // abandon the in-flight startup read. Ownership is probed synchronously so
    // invalid and unowned messages are ignored without queueing work; the
    // actual cancellation is deferred until the queued task revalidates and is
    // about to apply the reorder, so a message that can no longer be applied
    // leaves startup normalization running.
    let owned = false;
    let listFailed = false;
    try {
      owned = ownerWorkspaceId(workspaceRegistry.list(), sessionId) !== undefined;
    } catch {
      listFailed = true;
    }
    if (!owned && !listFailed) return;
    schedule(async () => {
      if (disposed || isHiddenSessionOrigin(session?.header?.origin)) return;
      // Archived state or ownership can change between event delivery and task execution.
      if (isArchived(sessionId)) return;
      const workspaces = workspaceRegistry.list();
      if (!Array.isArray(workspaces)) return;
      const order = rememberKnownOrder(workspaces);
      const owner = ownerWorkspaceId(workspaces, sessionId);
      if (owner === undefined) return;
      rememberRealtimeActivity(sessionId);
      const result = await applyPlannedOrder(workspaces, owner);
      reportUnsettled(result);
      if (!disposed && result.ok && order !== undefined) cancelStartup();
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
    if (!Array.isArray(initial) || initial.length < 2) {
      rememberKnownOrder(initial);
      return;
    }
    rememberKnownOrder(initial);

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
    await schedule(async () => {
      if (disposed || startupCancelled) return;
      const workspaces = workspaceRegistry.list();
      if (!Array.isArray(workspaces)) return;
      rememberKnownOrder(workspaces);
      const archived = readArchivedSessionIds();
      if (summaries !== null) rememberSummaryActivity(workspaces, summaries, archived);
      if (workspaces.length < 2) return;
      const activity = currentActivityByWorkspace(workspaces);
      const target = latestActiveWorkspaceIdFromActivity(workspaces, activity, pinnedIds);
      const result = await applyPlannedOrder(workspaces, target, activity);
      reportUnsettled(result);
    });
  };

  const pinWorkspace = async (workspaceId, signal) => {
    if (disposed || typeof workspaceId !== 'string' || workspaceId === '') return { status: 'unavailable' };
    if (signal?.aborted === true) return { status: 'cancelled' };
    const outcome = await schedule(async () => {
      if (disposed) return { status: 'unavailable' };
      if (signal?.aborted === true) return { status: 'cancelled' };
      const workspaces = workspaceRegistry.list();
      if (!Array.isArray(workspaces)) return { status: 'unavailable' };
      rememberKnownOrder(workspaces);
      const workspace = workspaces.find((candidate) => candidate?.id === workspaceId);
      const normalized = normalizePinnedWorkspaceIds(workspaces, pinnedIds);
      if (workspace === undefined) return { status: 'missing' };
      if (normalized.includes(workspaceId)) {
        pinnedIds = normalized;
        await normalizePinnedBlock(workspaces);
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
      let latest = workspaces;
      let listReadFailed = false;
      try {
        const current = workspaceRegistry.list();
        if (workspaceOrderIdsFromList(current) !== undefined) latest = current;
        else {
          report(ERROR_CODES.PIN_FAILED, workspaceListReadError('workspace list unavailable after pin save'));
          listReadFailed = true;
        }
      } catch (error) {
        // Fall back to the snapshot read before persistence completed, but
        // surface the list read failure as documented.
        report(ERROR_CODES.PIN_FAILED, error);
        listReadFailed = true;
      }
      await normalizePinnedBlock(latest, listReadFailed ? { fallbackSnapshot: workspaces } : undefined);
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
      rememberKnownOrder(workspaces);
      const normalized = normalizePinnedWorkspaceIds(workspaces, pinnedIds);
      const workspace = workspaces.find((candidate) => candidate?.id === workspaceId);
      if (!normalized.includes(workspaceId)) {
        if (workspace === undefined) return { status: 'missing' };
        pinnedIds = normalized;
        await normalizePinnedBlock(workspaces);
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
      // in-memory pin set and remaining pinned block follow unconditionally.
      pinnedIds = nextPinned;
      let latest = workspaces;
      let listReadFailed = false;
      try {
        const current = workspaceRegistry.list();
        if (workspaceOrderIdsFromList(current) !== undefined) latest = current;
        else {
          report(ERROR_CODES.PIN_FAILED, workspaceListReadError('workspace list unavailable after unpin save'));
          listReadFailed = true;
        }
      } catch (error) {
        // Fall back to the snapshot read before persistence completed, but
        // surface the list read failure as documented.
        report(ERROR_CODES.PIN_FAILED, error);
        listReadFailed = true;
      }
      await normalizePinnedBlock(latest, listReadFailed ? { fallbackSnapshot: workspaces } : undefined);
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
    rememberKnownOrder(workspaces);
    return normalizePinnedWorkspaceIds(workspaces, pinnedIds);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    wantPinnedNormalize = false;
    reconcileRecheck = false;
    reconcileScheduled = false;
    const cancel = cancelStartupRead;
    cancelStartupRead = null;
    if (cancel !== null) cancel();
  };

  return {
    start,
    onSessionEvent,
    onDomainChanged,
    onSessionCreated,
    dispose,
    pinWorkspace,
    unpinWorkspace,
    getPinnedWorkspaceIds,
  };
}
