/**
 * Cordis Host entry point for `dsh-plugin-workspace-recency`.
 *
 * Pure assembly (P2): admits the required Host capabilities, mounts the
 * runtime controller through `ctx.effect`, wires optional command, HTTP and
 * client-data capabilities, and tears everything down when the plugin is
 * disabled or disposed. No mutable business state lives here.
 *
 * Cordis declarative `inject` keeps the plugin PENDING when a whole service is
 * absent; this entry only raises WORKSPACE_RECENCY_HOST_CAPABILITY_UNAVAILABLE
 * once the services exist but a required member is missing or malformed.
 */
import { join } from 'node:path';
import { ERROR_CODES, WorkspaceRecencyError } from './errors.mjs';
import { registerWorkspacePinCommands } from './commands.mjs';
import { PIN_STORE_FILENAME, createFilePinStore } from './pins.mjs';
import { createRecencyController } from './recency.mjs';
import { PIN_ROUTE_PATH, createPinRouteHandler } from './routes.mjs';

export const name = 'workspace-recency';
export const inject = Object.freeze(['workspaceRegistry', 'sessionController']);

function resolveService(ctx, key) {
  const direct = ctx?.[key];
  if (direct !== undefined) return direct;
  return typeof ctx?.get === 'function' ? ctx.get(key) : undefined;
}

function resolveOptionalService(ctx, key) {
  try {
    return typeof ctx?.get === 'function' ? ctx.get(key) : undefined;
  } catch {
    return undefined;
  }
}

function admitsArchivedSessionIds(registry) {
  try {
    return Array.isArray(registry?.archivedSessionIds);
  } catch {
    return false;
  }
}

function admit(condition, capability) {
  if (!condition) {
    throw new WorkspaceRecencyError(
      ERROR_CODES.HOST_CAPABILITY_UNAVAILABLE,
      `workspace-recency requires ${capability}`,
    );
  }
}

function resolvePinStore(ctx) {
  const profile = resolveOptionalService(ctx, 'profileContext');
  if (profile === null || typeof profile !== 'object' || typeof profile.dir !== 'string' || profile.dir === '') {
    return undefined;
  }
  return createFilePinStore(join(profile.dir, PIN_STORE_FILENAME));
}

function disposeFiber(fiber) {
  if (fiber === null || fiber === undefined || typeof fiber.dispose !== 'function') return;
  Promise.resolve(fiber.dispose()).catch(() => {});
}

/**
 * Mount the recency controller on the Host context.
 *
 * @param {object} ctx - Cordis Host context with `workspaceRegistry`, `sessionController`, `on` and `effect`.
 * @returns {(() => void) | undefined} teardown when no `ctx.effect` is present; otherwise undefined.
 */
export function apply(ctx) {
  if (ctx === null || typeof ctx !== 'object') return undefined;
  const registry = resolveService(ctx, 'workspaceRegistry');
  const sessions = resolveService(ctx, 'sessionController');
  admit(
    typeof registry?.list === 'function' && typeof registry?.insertBefore === 'function'
      && admitsArchivedSessionIds(registry),
    'workspaceRegistry.list, workspaceRegistry.insertBefore and workspaceRegistry.archivedSessionIds',
  );
  admit(typeof sessions?.list === 'function', 'sessionController.list');
  admit(typeof ctx.on === 'function', 'the Host session/event listener');

  const controller = createRecencyController({
    workspaceRegistry: registry,
    sessionController: sessions,
    pinStore: resolvePinStore(ctx),
    reportFailure(failure) {
      const line = ['workspace-recency:', failure.code, failure.name, failure.message]
        .filter((part) => part !== undefined && part !== null && part !== '');
      if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(...line);
      else console.warn(...line);
    },
  });

  const mount = () => {
    const stop = ctx.on('session/event', controller.onSessionEvent);
    controller.start();
    const routeFiber = typeof ctx.inject === 'function'
      ? ctx.inject(['connection'], (scope) => {
        if (typeof scope.connection?.fetch?.register !== 'function') return;
        const handler = createPinRouteHandler(controller);
        scope.effect(() => scope.connection.fetch.register({
          path: PIN_ROUTE_PATH,
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: handler,
        }), 'workspace-recency: pin route');
      })
      : undefined;
    const commandFiber = typeof ctx.inject === 'function'
      ? ctx.inject(['commands'], (scope) => {
        if (typeof scope.commands?.register !== 'function') return;
        scope.effect(() => registerWorkspacePinCommands(scope.commands, controller), 'workspace-recency: commands');
      })
      : undefined;
    return () => {
      controller.dispose();
      if (typeof stop === 'function') stop();
      disposeFiber(routeFiber);
      disposeFiber(commandFiber);
    };
  };

  if (typeof ctx.effect === 'function') {
    ctx.effect(mount, name);
    return undefined;
  }
  return mount();
}

export default Object.freeze({ name, inject, apply });
