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
 * Find workspaces matching a command query: exact id, then exact path, then
 * case-insensitive path, then exact title, then case-insensitive title.
 * Duplicate titles stay ambiguous so callers can ask for the full path.
 *
 * @param {readonly {id?: unknown, title?: unknown, path?: unknown}[]} workspaces - current registry list.
 * @param {string} query - user-supplied workspace name, path or id.
 * @returns {object[]} matching workspace rows, empty when none qualify.
 */
export function findMatchingWorkspaces(workspaces, query) {
  if (!Array.isArray(workspaces) || typeof query !== 'string') return [];
  const text = query.trim();
  if (text === '') return [];
  const valid = workspaces.filter((workspace) => workspace !== null && typeof workspace === 'object'
    && typeof workspace.id === 'string' && workspace.id !== '');
  const byId = valid.filter((workspace) => workspace.id === text);
  if (byId.length > 0) return byId;
  const byPath = valid.filter((workspace) => workspace.path === text);
  if (byPath.length > 0) return byPath;
  const lower = text.toLowerCase();
  const byPathInsensitive = valid.filter((workspace) => typeof workspace.path === 'string'
    && workspace.path.toLowerCase() === lower);
  if (byPathInsensitive.length > 0) return byPathInsensitive;
  const byTitle = valid.filter((workspace) => workspace.title === text);
  if (byTitle.length > 0) return byTitle;
  return valid.filter((workspace) => typeof workspace.title === 'string' && workspace.title.toLowerCase() === lower);
}
