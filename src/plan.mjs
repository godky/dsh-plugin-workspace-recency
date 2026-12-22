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
  const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : []);
  const excluded = new Set(Array.isArray(excludedWorkspaceIds) ? excludedWorkspaceIds : []);
  const latestBySession = new Map();
  for (const summary of summaries) {
    if (summary === null || typeof summary !== 'object') continue;
    if (summary.blank === true || isHiddenSessionOrigin(summary.origin)) continue;
    const sessionId = summary.sessionId;
    if (typeof sessionId !== 'string' || sessionId === '' || archived.has(sessionId)) continue;
    const updatedAt = summary.updatedAt;
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) continue;
    const previous = latestBySession.get(sessionId);
    if (previous === undefined || updatedAt > previous) latestBySession.set(sessionId, updatedAt);
  }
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

/**
 * Plan the minimal DOM-insertBefore-like moves that turn the current registry
 * order into the desired order: pinned workspaces form the leading block in
 * pin order, then the unpinned workspaces in their existing order with the
 * optional activity target moved to the front of the unpinned block. A pinned
 * target never moves within the pinned block.
 *
 * @param {readonly {id: string}[]} workspaces - current registry order.
 * @param {readonly string[]} pinnedIds - pin order, most recently pinned first.
 * @param {string | undefined} [targetId] - workspace of the most recent user activity.
 * @returns {{id: string, beforeId: string | undefined}[]} ordered writes to apply.
 */
export function planWorkspaceOrderMoves(workspaces, pinnedIds, targetId) {
  if (!Array.isArray(workspaces)) return [];
  const ids = [];
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.id !== 'string' || workspace.id === '') return [];
    if (ids.includes(workspace.id)) return [];
    ids.push(workspace.id);
  }
  if (ids.length < 2) return [];
  const pinned = normalizePinnedWorkspaceIds(workspaces, pinnedIds);
  const pinnedSet = new Set(pinned);
  const unpinned = ids.filter((id) => !pinnedSet.has(id));
  if (typeof targetId === 'string' && targetId !== '' && !pinnedSet.has(targetId)) {
    const at = unpinned.indexOf(targetId);
    if (at > 0) {
      unpinned.splice(at, 1);
      unpinned.unshift(targetId);
    }
  }
  const desired = [...pinned, ...unpinned];
  const actual = [...ids];
  const moves = [];
  for (let index = 0; index < desired.length; index += 1) {
    const want = desired[index];
    if (actual[index] === want) continue;
    const from = actual.indexOf(want);
    if (from < 0) continue;
    actual.splice(from, 1);
    actual.splice(index, 0, want);
    moves.push({ id: want, beforeId: actual[index + 1] });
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
