/**
 * Pure planning helpers for workspace recency ordering and pinning: no host
 * calls and no mutable state. The runtime module owns listeners, queueing and
 * writes.
 */

/** Upstream `SessionOrigin` values hidden from sidebar rows (subagent children and side conversations). */
const HIDDEN_SESSION_ORIGINS = new Set(['subagent', 'side']);

/**
 * Whether a session origin is hidden from sidebar session rows.
 * Upstream `SessionSummary.origin` / `Session.header.origin` expose
 * `subagent | side | rewind`; `rewind` is listed like an ordinary session.
 *
 * @param {unknown} origin - session origin field when present.
 * @returns {boolean} true for hidden `subagent` or `side` sessions.
 */
export function isHiddenSessionOrigin(origin) {
  return typeof origin === 'string' && HIDDEN_SESSION_ORIGINS.has(origin);
}

/**
 * Whether a `session/event` payload is a user-authored message.
 * Only those events advance list activity in the Host session controller.
 *
 * @param {unknown} event - event payload passed to the `session/event` listener.
 * @returns {boolean} true for a user-authored `user/message`.
 */
export function isUserMessageEvent(event) {
  return event?.type === 'user/message' && event?.data?.source?.kind === 'user';
}

/**
 * Find the workspace that accounts the named session.
 *
 * @param {readonly {id: string, sessionIds?: readonly string[]}[]} workspaces - current registry order.
 * @param {string} sessionId - session identity from the event.
 * @returns {string | undefined} owning workspace id, or undefined when no workspace accounts it.
 */
export function ownerWorkspaceId(workspaces, sessionId) {
  if (!Array.isArray(workspaces) || typeof sessionId !== 'string' || sessionId === '') return undefined;
  for (const workspace of workspaces) {
    if (typeof workspace?.id !== 'string' || workspace.id === '') continue;
    if (Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) return workspace.id;
  }
  return undefined;
}

/**
 * Collect the latest qualifying session activity time per session id.
 * Qualifying summaries are visible (not `subagent` / `side`), unarchived,
 * non-blank, carry a non-empty session id and a non-negative finite numeric
 * `updatedAt`; duplicate rows for one session keep the maximum.
 *
 * @param {unknown} summaries - session list rows.
 * @param {readonly string[]} archivedSessionIds - registry-global archived session set.
 * @returns {Map<string, number>} session id -> latest qualifying updatedAt.
 */
export function latestSessionActivity(summaries, archivedSessionIds) {
  const latestBySession = new Map();
  if (!Array.isArray(summaries)) return latestBySession;
  const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : []);
  for (const summary of summaries) {
    if (summary === null || typeof summary !== 'object') continue;
    if (summary.blank === true || isHiddenSessionOrigin(summary.origin)) continue;
    const sessionId = summary.sessionId;
    if (typeof sessionId !== 'string' || sessionId === '' || archived.has(sessionId)) continue;
    const updatedAt = summary.updatedAt;
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt < 0) continue;
    const previous = latestBySession.get(sessionId);
    if (previous === undefined || updatedAt > previous) latestBySession.set(sessionId, updatedAt);
  }
  return latestBySession;
}

/**
 * Compute the latest qualifying session activity time for every workspace.
 * Each workspace uses the maximum `updatedAt` across its qualifying sessions;
 * workspaces without qualifying activity are omitted from the result.
 *
 * @param {readonly {id: string, sessionIds?: readonly string[]}[]} workspaces - current registry order.
 * @param {readonly {sessionId?: string, updatedAt?: number, blank?: boolean, origin?: string}[]} summaries - session list rows.
 * @param {readonly string[]} [archivedSessionIds] - registry-global archived session set.
 * @returns {Map<string, number>} workspace id -> latest qualifying session updatedAt.
 */
export function latestActivityByWorkspace(workspaces, summaries, archivedSessionIds = []) {
  const activity = new Map();
  if (!Array.isArray(workspaces) || workspaces.length === 0 || !Array.isArray(summaries)) return activity;
  const latestBySession = latestSessionActivity(summaries, archivedSessionIds);
  if (latestBySession.size === 0) return activity;
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === ''
      || !Array.isArray(workspace.sessionIds)) continue;
    let workspaceAt = -Infinity;
    for (const sessionId of workspace.sessionIds) {
      const updatedAt = latestBySession.get(sessionId);
      if (updatedAt !== undefined && updatedAt > workspaceAt) workspaceAt = updatedAt;
    }
    if (workspaceAt === -Infinity) continue;
    const previous = activity.get(workspace.id);
    if (previous === undefined || workspaceAt > previous) activity.set(workspace.id, workspaceAt);
  }
  return activity;
}

/**
 * Pick the workspace with the most recent non-blank, non-archived, visible
 * session activity. Hidden `subagent` and `side` sessions are excluded like
 * the Host sidebar excludes them. Ties keep the earlier workspace in the
 * current registry order, so the front workspace never moves for a tie alone.
 *
 * @param {readonly {id: string, sessionIds?: readonly string[]}[]} workspaces - current registry order.
 * @param {readonly {sessionId?: string, updatedAt?: number, blank?: boolean, origin?: string}[]} summaries - session list rows.
 * @param {readonly string[]} [archivedSessionIds] - registry-global archived session set.
 * @param {readonly string[]} [excludedWorkspaceIds] - workspace ids skipped by this selection (pinned workspaces).
 * @returns {string | undefined} workspace id to move ahead, or undefined when none has activity.
 */
export function latestActiveWorkspaceId(
  workspaces,
  summaries,
  archivedSessionIds = [],
  excludedWorkspaceIds = [],
) {
  if (!Array.isArray(workspaces) || workspaces.length === 0 || !Array.isArray(summaries)) return undefined;
  const excluded = new Set(Array.isArray(excludedWorkspaceIds) ? excludedWorkspaceIds : []);
  const latestBySession = latestSessionActivity(summaries, archivedSessionIds);
  let bestId;
  let bestAt = -Infinity;
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === ''
      || !Array.isArray(workspace.sessionIds)) continue;
    if (excluded.has(workspace.id)) continue;
    let workspaceAt = -Infinity;
    for (const sessionId of workspace.sessionIds) {
      const updatedAt = latestBySession.get(sessionId);
      if (updatedAt !== undefined && updatedAt > workspaceAt) workspaceAt = updatedAt;
    }
    if (workspaceAt > bestAt) {
      bestAt = workspaceAt;
      bestId = workspace.id;
    }
  }
  return bestAt === -Infinity ? undefined : bestId;
}

/**
 * Normalize an activity value into a comparable rank. Finite numbers are
 * startup-summary timestamps; `{ realtime: <finite number> }` markers carry
 * live user-message order and rank above every summary timestamp.
 *
 * @param {unknown} value - raw activity value.
 * @returns {{realtime: boolean, rank: number} | undefined} normalized rank, or undefined when unknown.
 */
function normalizeActivityValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { realtime: false, rank: value };
  }
  if (value !== null && typeof value === 'object'
    && typeof value.realtime === 'number' && Number.isFinite(value.realtime)) {
    return { realtime: true, rank: value.realtime };
  }
  return undefined;
}

function compareNormalizedActivity(left, right) {
  if (left === undefined) return right === undefined ? 0 : -1;
  if (right === undefined) return 1;
  if (left.realtime !== right.realtime) return left.realtime ? 1 : -1;
  if (left.rank > right.rank) return 1;
  if (left.rank < right.rank) return -1;
  return 0;
}

/**
 * Compare two raw activity values (finite summary timestamps or
 * `{ realtime: <finite number> }` live-message markers). Returns a positive
 * number when `left` is newer, negative when older, and zero when both are
 * equal or both unknown. Any realtime marker is newer than any summary
 * timestamp; higher ranks win within the same kind.
 *
 * @param {unknown} left - first activity value.
 * @param {unknown} right - second activity value.
 * @returns {number} comparator result (positive when left is more recent).
 */
export function compareWorkspaceActivity(left, right) {
  return compareNormalizedActivity(normalizeActivityValue(left), normalizeActivityValue(right));
}

function readActivity(activityByWorkspace, workspaceId) {
  const value = activityByWorkspace instanceof Map
    ? activityByWorkspace.get(workspaceId)
    : activityByWorkspace !== null && typeof activityByWorkspace === 'object'
      ? activityByWorkspace[workspaceId]
      : undefined;
  return normalizeActivityValue(value);
}

/**
 * Order pinned workspace ids by latest qualifying session activity
 * (descending, newest first). Activity values are finite summary timestamps
 * or `{ realtime: <finite number> }` live-message markers; any realtime
 * marker ranks above every summary timestamp. Entries without finite
 * activity information follow all active entries; ties and unknown entries
 * keep their input order, which is the stored pin order (most recently
 * pinned first).
 *
 * @param {readonly string[]} pinnedIds - normalized pinned ids in stored pin order.
 * @param {ReadonlyMap<string, number | {realtime: number}> | Record<string, number | {realtime: number}> | undefined} [activityByWorkspace] - latest activity per workspace id.
 * @returns {string[]} pinned ids in display order.
 */
export function orderPinnedWorkspaceIds(pinnedIds, activityByWorkspace) {
  if (!Array.isArray(pinnedIds)) return [];
  const entries = [];
  const seen = new Set();
  for (const id of pinnedIds) {
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      id,
      index: entries.length,
      activity: readActivity(activityByWorkspace, id),
    });
  }
  entries.sort((left, right) => {
    const comparison = compareNormalizedActivity(left.activity, right.activity);
    if (comparison !== 0) return -comparison;
    return left.index - right.index;
  });
  return entries.map((entry) => entry.id);
}

/**
 * Pick the workspace with the most recent activity from a maintained
 * activity map. Workspaces without activity and excluded workspace ids are
 * skipped; ties keep the earlier workspace in the current registry order.
 *
 * @param {readonly {id: string, sessionIds?: readonly string[]}[]} workspaces - current registry order.
 * @param {ReadonlyMap<string, number | {realtime: number}> | Record<string, number | {realtime: number}> | undefined} activityByWorkspace - latest activity per workspace id.
 * @param {readonly string[]} [excludedWorkspaceIds] - workspace ids skipped by this selection (pinned workspaces).
 * @returns {string | undefined} workspace id to move ahead, or undefined when none has activity.
 */
export function latestActiveWorkspaceIdFromActivity(
  workspaces,
  activityByWorkspace,
  excludedWorkspaceIds = [],
) {
  if (!Array.isArray(workspaces) || workspaces.length === 0) return undefined;
  const excluded = new Set(Array.isArray(excludedWorkspaceIds) ? excludedWorkspaceIds : []);
  let bestId;
  let best;
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === ''
      || !Array.isArray(workspace.sessionIds)) continue;
    if (excluded.has(workspace.id)) continue;
    const activity = readActivity(activityByWorkspace, workspace.id);
    if (activity === undefined) continue;
    if (compareNormalizedActivity(activity, best) > 0) {
      best = activity;
      bestId = workspace.id;
    }
  }
  return bestId;
}

/**
 * Filter persisted pin ids to unique non-empty strings present in the current
 * registry order. Order is preserved (most recently pinned first).
 *
 * @param {readonly {id?: unknown}[]} workspaces - current registry list.
 * @param {unknown} pinnedIds - stored pin order.
 * @returns {string[]} sanitized pin ids still present in the registry.
 */
export function normalizePinnedWorkspaceIds(workspaces, pinnedIds) {
  if (!Array.isArray(workspaces) || !Array.isArray(pinnedIds)) return [];
  const existing = new Set();
  for (const workspace of workspaces) {
    if (typeof workspace?.id === 'string' && workspace.id !== '') existing.add(workspace.id);
  }
  const seen = new Set();
  const result = [];
  for (const id of pinnedIds) {
    if (typeof id !== 'string' || id === '' || seen.has(id) || !existing.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function collectWorkspaceIds(workspaces) {
  if (!Array.isArray(workspaces)) return undefined;
  const ids = [];
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === '') return undefined;
    if (ids.includes(workspace.id)) return undefined;
    ids.push(workspace.id);
  }
  return ids;
}

function desiredWorkspaceOrder(workspaces, ids, pinnedIds, targetId, activityByWorkspace) {
  const pinned = normalizePinnedWorkspaceIds(workspaces, pinnedIds);
  const orderedPinned = orderPinnedWorkspaceIds(pinned, activityByWorkspace);
  if (typeof targetId === 'string' && targetId !== '') {
    const at = orderedPinned.indexOf(targetId);
    if (at > 0) {
      orderedPinned.splice(at, 1);
      orderedPinned.unshift(targetId);
    }
  }
  const pinnedSet = new Set(orderedPinned);
  const unpinned = ids.filter((id) => !pinnedSet.has(id));
  if (typeof targetId === 'string' && targetId !== '' && !pinnedSet.has(targetId)) {
    const at = unpinned.indexOf(targetId);
    if (at > 0) {
      unpinned.splice(at, 1);
      unpinned.unshift(targetId);
    }
  }
  return [...orderedPinned, ...unpinned];
}

/**
 * Plan the next single DOM-insertBefore-like move that moves the current
 * registry order one step toward the desired order: pinned workspaces form
 * the leading block sorted by latest qualifying session activity
 * (ties/unknowns keep stored pin order), then the unpinned workspaces in
 * their existing order with the optional activity target moved to the front
 * of the unpinned block. A pinned target moves to the front of the pinned
 * block because it is the newest activity. Missing targets or pinned ids are
 * ignored, so a concurrent delete after planning cannot leave a stale anchor
 * in this result.
 *
 * @param {readonly {id: string}[]} workspaces - current registry order.
 * @param {readonly string[]} pinnedIds - pinned ids in stored pin order, most recently pinned first.
 * @param {string | undefined} [targetId] - workspace of the most recent user activity.
 * @param {ReadonlyMap<string, number | {realtime: number}> | Record<string, number | {realtime: number}> | undefined} [activityByWorkspace] - latest activity per workspace id (summary timestamps or realtime markers).
 * @returns {{id: string, beforeId: string | undefined} | undefined} next write to apply, or undefined when already ordered.
 */
export function planNextWorkspaceOrderMove(workspaces, pinnedIds, targetId, activityByWorkspace) {
  const ids = collectWorkspaceIds(workspaces);
  if (ids === undefined || ids.length < 2) return undefined;
  const desired = desiredWorkspaceOrder(workspaces, ids, pinnedIds, targetId, activityByWorkspace);
  for (let index = 0; index < desired.length; index += 1) {
    const want = desired[index];
    if (ids[index] === want) continue;
    if (!ids.includes(want)) continue;
    // The already-matched prefix means `want` currently sits after `index`;
    // inserting it before `ids[index]` is the same write as the multi-move
    // planner would emit for this position.
    return { id: want, beforeId: ids[index] };
  }
  return undefined;
}

/**
 * Plan the minimal DOM-insertBefore-like moves that turn the current registry
 * order into the desired order by repeatedly applying the next single move.
 *
 * @param {readonly {id: string}[]} workspaces - current registry order.
 * @param {readonly string[]} pinnedIds - pinned ids in stored pin order, most recently pinned first.
 * @param {string | undefined} [targetId] - workspace of the most recent user activity.
 * @param {ReadonlyMap<string, number | {realtime: number}> | Record<string, number | {realtime: number}> | undefined} [activityByWorkspace] - latest activity per workspace id (summary timestamps or realtime markers).
 * @returns {{id: string, beforeId: string | undefined}[]} ordered writes to apply.
 */
export function planWorkspaceOrderMoves(workspaces, pinnedIds, targetId, activityByWorkspace) {
  if (!Array.isArray(workspaces)) return [];
  const moves = [];
  const maxSteps = Math.max(workspaces.length, 2);
  let current = workspaces;
  for (let step = 0; step < maxSteps; step += 1) {
    const move = planNextWorkspaceOrderMove(current, pinnedIds, targetId, activityByWorkspace);
    if (move === undefined) break;
    moves.push(move);
    const item = current.find((workspace) => workspace?.id === move.id);
    const without = current.filter((workspace) => workspace?.id !== move.id);
    if (move.beforeId === undefined) {
      current = [...without, item];
    } else {
      const at = without.findIndex((workspace) => workspace?.id === move.beforeId);
      current = at < 0
        ? [...without, item]
        : [...without.slice(0, at), item, ...without.slice(at)];
    }
  }
  return moves;
}

/**
 * Extract the durable workspace-domain global state from a `domain/changed`
 * event. Only a `put` of the global singleton of the `workspace` domain
 * carries it; workspace record tables, other domains, deletions and malformed
 * payloads return undefined.
 *
 * @param {unknown} change - `domain/changed` event payload.
 * @returns {Record<string, unknown> | undefined} global state view.
 */
export function workspaceGlobalState(change) {
  if (change === null || typeof change !== 'object' || Array.isArray(change)) return undefined;
  if (change.domain !== 'workspace' || change.table !== '' || change.key !== '') return undefined;
  if (change.operation !== 'put') return undefined;
  const value = change.value;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value;
}

/**
 * Parse the normalized workspace order from a workspace-domain global change.
 * Malformed payloads return undefined; duplicate ids are tolerated by keeping
 * the first occurrence in order.
 *
 * @param {unknown} change - `domain/changed` event payload.
 * @returns {string[] | undefined} normalized ordered workspace ids.
 */
export function parseWorkspaceOrderChange(change) {
  const value = workspaceGlobalState(change);
  if (value === undefined || !Array.isArray(value.workspaceIds)) return undefined;
  const seen = new Set();
  const ids = [];
  for (const id of value.workspaceIds) {
    if (typeof id !== 'string' || id === '') return undefined;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * Extract the ordered workspace ids from a registry list snapshot.
 *
 * @param {unknown} workspaces - current workspace registry list snapshot.
 * @returns {string[] | undefined} ordered ids, or undefined for malformed lists.
 */
export function workspaceOrderIdsFromList(workspaces) {
  if (!Array.isArray(workspaces)) return undefined;
  const ids = [];
  const seen = new Set();
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === '') {
      return undefined;
    }
    if (seen.has(workspace.id)) return undefined;
    seen.add(workspace.id);
    ids.push(workspace.id);
  }
  return ids;
}

/**
 * Whether two workspace-order snapshots contain the same ids in the same order.
 *
 * @param {readonly string[] | undefined} left - first order.
 * @param {readonly string[] | undefined} right - second order.
 * @returns {boolean} true only for two valid equal orders.
 */
export function sameWorkspaceOrder(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * Whether a workspace-domain global change should schedule pinned-block
 * normalization: pinned ids must exist, the event must carry a valid order,
 * at least one pinned workspace must be present, and the order must differ
 * from the last known order.
 *
 * @param {unknown} change - `domain/changed` event payload.
 * @param {readonly string[] | undefined} knownOrder - last applied or observed order.
 * @param {readonly string[]} pinnedIds - configured pinned workspace ids.
 * @returns {boolean} true when reconciliation should be scheduled.
 */
export function shouldNormalizeWorkspaceOrder(change, knownOrder, pinnedIds) {
  if (!Array.isArray(pinnedIds) || !pinnedIds.some((id) => typeof id === 'string' && id !== '')) return false;
  const order = parseWorkspaceOrderChange(change);
  if (order === undefined || order.length < 2) return false;
  if (!order.some((id) => pinnedIds.includes(id))) return false;
  return !sameWorkspaceOrder(order, knownOrder);
}
