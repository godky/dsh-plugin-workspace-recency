/**
 * Host exact Fetch route for workspace pin state. The shared API channel
 * admits only owner peers; this module validates the tiny JSON contract and
 * delegates every mutation to the runtime controller.
 */

/** Absolute path below `/api`; browser halves address it document-relatively. */
export const PIN_ROUTE_PATH = '/api/workspace-recency.pins';

const MAX_WORKSPACE_ID_LENGTH = 512;

function json(status, body) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

async function readMutation(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return undefined;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const workspaceId = body.workspaceId;
  const pinned = body.pinned;
  if (typeof workspaceId !== 'string') return undefined;
  const trimmedWorkspaceId = workspaceId.trim();
  if (trimmedWorkspaceId === '' || trimmedWorkspaceId.length > MAX_WORKSPACE_ID_LENGTH) return undefined;
  if (typeof pinned !== 'boolean') return undefined;
  return { workspaceId: trimmedWorkspaceId, pinned };
}

/**
 * Build the Fetch handler for reading and updating pinned workspaces.
 *
 * @param {object} controller - recency controller exposing the pin operations.
 * @returns {(request: Request) => Promise<Response>} Fetch-shaped route handler.
 */
export function createPinRouteHandler(controller) {
  return async (request) => {
    if (request.method === 'GET') {
      try {
        return json(200, { ok: true, pinnedWorkspaceIds: controller.getPinnedWorkspaceIds() });
      } catch {
        return json(500, { ok: false, status: 'failed' });
      }
    }
    if (request.method !== 'POST') return json(405, { ok: false, status: 'method-not-allowed' });
    const mutation = await readMutation(request);
    if (mutation === undefined) return json(400, { ok: false, status: 'bad-request' });
    let outcome;
    try {
      outcome = mutation.pinned
        ? await controller.pinWorkspace(mutation.workspaceId, request.signal)
        : await controller.unpinWorkspace(mutation.workspaceId, request.signal);
    } catch {
      return json(500, { ok: false, status: 'failed' });
    }
    switch (outcome?.status) {
      case 'pinned':
      case 'already-pinned':
      case 'unpinned':
      case 'not-pinned':
        return json(200, {
          ok: true,
          status: outcome.status,
          pinnedWorkspaceIds: controller.getPinnedWorkspaceIds(),
        });
      case 'missing':
        return json(404, { ok: false, status: 'missing' });
      case 'cancelled':
        return json(409, { ok: false, status: 'cancelled' });
      case 'unavailable':
        return json(503, { ok: false, status: 'unavailable' });
      default:
        return json(500, { ok: false, status: 'failed' });
    }
  };
}
