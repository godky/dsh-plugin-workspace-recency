/**
 * DSH Web client half for `dsh-plugin-workspace-recency`.
 *
 * Hand-written DSH lazy-CJS bundle (no build step). It registers one factory
 * with `window.__ModuleLoader__`, requires only the shared `react` platform
 * module, contributes a pin/unpin action to the official `workspace` context
 * menu (right-click or the row's ellipsis button), and renders the pin glyphs
 * as inline SVG components.
 *
 * Host communication uses one owner-only exact Fetch route:
 *   GET  api/workspace-recency.pins             -> { ok, pinnedWorkspaceIds }
 *   POST api/workspace-recency.pins { workspaceId, pinned }
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-workspace-recency',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    var React = require('react');
    var h = React.createElement;

    var NS = 'workspaceRecency';
    var PIN_ROUTE = 'api/workspace-recency.pins';
    var REFRESH_TIMEOUT_MS = 1000;

    var zh = {
      pinWorkspace: '置顶工作区',
      unpinWorkspace: '取消置顶',
      pinFailed: '置顶工作区失败，请稍后重试',
      unpinFailed: '取消置顶工作区失败，请稍后重试',
      pinnedNotice: '已置顶工作区“{name}”',
      unpinnedNotice: '已取消置顶工作区“{name}”',
    };

    var en = {
      pinWorkspace: 'Pin workspace',
      unpinWorkspace: 'Unpin workspace',
      pinFailed: 'Failed to pin workspace. Please try again.',
      unpinFailed: 'Failed to unpin workspace. Please try again.',
      pinnedNotice: 'Pinned workspace "{name}"',
      unpinnedNotice: 'Unpinned workspace "{name}"',
    };

    // Inline artwork matching the official product pin glyphs (outline / filled).
    var PIN_HEAD_PATH = 'M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z';
    var PIN_TAIL_PATH = 'M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z';

    function createPinIcon(filled) {
      return function PinIcon(props) {
        var size = props !== null && props !== undefined && typeof props.size === 'number' ? props.size : 16;
        var className = props !== null && props !== undefined ? props.className : undefined;
        return h('svg', {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          className: className,
          'aria-hidden': 'true',
          'data-icon': filled ? 'workspace-recency-pin-fill' : 'workspace-recency-pin-outline',
        },
        h('path', {
          d: PIN_HEAD_PATH,
          fill: filled ? 'currentColor' : 'none',
          stroke: 'currentColor',
          strokeWidth: 1,
          strokeLinejoin: 'round',
          vectorEffect: 'non-scaling-stroke',
        }),
        h('path', { d: PIN_TAIL_PATH, fill: 'currentColor' }));
      };
    }

    var IconPinOutline = createPinIcon(false);
    var IconPinFill = createPinIcon(true);

    function parsePinnedIds(value) {
      if (value === null || typeof value !== 'object' || !Array.isArray(value.pinnedWorkspaceIds)) return null;
      var seen = Object.create(null);
      var ids = [];
      for (var index = 0; index < value.pinnedWorkspaceIds.length; index += 1) {
        var id = value.pinnedWorkspaceIds[index];
        if (typeof id !== 'string' || id === '' || seen[id] === true) return null;
        seen[id] = true;
        ids.push(id);
      }
      return ids;
    }

    function createPinState() {
      var snapshot = { pinnedIds: null };
      var listeners = [];
      var sequence = 0;
      return {
        getSnapshot: function () { return snapshot; },
        subscribe: function (listener) {
          listeners.push(listener);
          return function () {
            var index = listeners.indexOf(listener);
            if (index !== -1) listeners.splice(index, 1);
          };
        },
        nextSequence: function () {
          sequence += 1;
          return sequence;
        },
        currentSequence: function () { return sequence; },
        publish: function (ids) {
          sequence += 1;
          snapshot = { pinnedIds: ids.slice() };
          var current = listeners.slice();
          for (var index = 0; index < current.length; index += 1) current[index]();
        },
      };
    }

    function requestPinRoute(init) {
      var base = typeof document !== 'undefined' && typeof document.baseURI === 'string' ? document.baseURI : undefined;
      var url = base === undefined ? PIN_ROUTE : new URL(PIN_ROUTE, base).href;
      var transport = typeof globalThis !== 'undefined' && globalThis.__DSH_TRANSPORT__
        && typeof globalThis.__DSH_TRANSPORT__.fetch === 'function'
        ? globalThis.__DSH_TRANSPORT__.fetch
        : undefined;
      if (transport !== undefined) return transport(url, init);
      return fetch(url, init);
    }

    /**
     * Refresh the cached pin ids. Each request carries a sequence number so a
     * late response can never overwrite newer state (a later GET or POST).
     * Menu-close abort, timeout and ordinary failures are distinguished; none
     * of them clears the existing cache.
     */
    function refreshPinnedIds(state, signal) {
      if (signal !== undefined && signal !== null && signal.aborted === true) {
        return Promise.resolve({ status: 'aborted' });
      }
      var seq = state.nextSequence();
      var controller = typeof AbortController === 'function' ? new AbortController() : undefined;
      var timedOut = false;
      var timer;
      var onMenuAbort = function () {
        if (controller !== undefined) controller.abort();
      };
      if (signal !== undefined && signal !== null && controller !== undefined) {
        if (signal.aborted === true) controller.abort();
        else if (typeof signal.addEventListener === 'function') {
          signal.addEventListener('abort', onMenuAbort, { once: true });
        }
      }
      if (typeof setTimeout === 'function') {
        timer = setTimeout(function () {
          timedOut = true;
          if (controller !== undefined) controller.abort();
        }, REFRESH_TIMEOUT_MS);
      }
      function cleanup() {
        if (timer !== undefined && typeof clearTimeout === 'function') clearTimeout(timer);
        if (signal !== undefined && signal !== null && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onMenuAbort);
        }
      }
      var requestSignal = controller !== undefined ? controller.signal : signal;
      var init = { method: 'GET', headers: { accept: 'application/json' } };
      if (requestSignal !== undefined && requestSignal !== null) init.signal = requestSignal;
      var request;
      try {
        request = requestPinRoute(init);
      } catch (_error) {
        cleanup();
        return Promise.resolve({ status: signal !== undefined && signal !== null && signal.aborted === true ? 'aborted' : 'failed' });
      }
      return Promise.resolve(request).then(function (response) {
        if (!response.ok) throw new Error('pin state request failed');
        return response.json();
      }).then(function (value) {
        cleanup();
        if (signal !== undefined && signal !== null && signal.aborted === true) return { status: 'aborted' };
        if (timedOut) return { status: 'timeout' };
        if (seq !== state.currentSequence()) return { status: 'stale' };
        if (value === null || typeof value !== 'object' || value.ok !== true) return { status: 'failed' };
        var ids = parsePinnedIds(value);
        if (ids === null) return { status: 'failed' };
        state.publish(ids);
        return { status: 'updated', pinnedIds: ids };
      }, function () {
        cleanup();
        if (signal !== undefined && signal !== null && signal.aborted === true) return { status: 'aborted' };
        if (timedOut) return { status: 'timeout' };
        if (requestSignal !== undefined && requestSignal !== null && requestSignal.aborted === true) return { status: 'aborted' };
        if (seq !== state.currentSequence()) return { status: 'stale' };
        return { status: 'failed' };
      });
    }

    function mutatePin(ctx, t, state, workspaceId, displayTitle, pinned, lifetime) {
      var init = {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ workspaceId: workspaceId, pinned: pinned }),
      };
      if (lifetime !== undefined) init.signal = lifetime.signal;
      return Promise.resolve().then(function () {
        return requestPinRoute(init);
      }).then(function (response) {
        return response.json().catch(function () { return null; }).then(function (value) {
          var ids = value !== null && typeof value === 'object' ? parsePinnedIds(value) : null;
          if (!response.ok || value === null || typeof value !== 'object' || value.ok !== true || ids === null) {
            throw new Error('pin update failed');
          }
          state.publish(ids);
          var name = typeof displayTitle === 'string' && displayTitle !== '' ? displayTitle : workspaceId;
          ctx.contextMenus.notify(t(pinned ? 'pinnedNotice' : 'unpinnedNotice', { name: name }), true);
        });
      }).catch(function () {
        if (lifetime !== undefined && lifetime.signal.aborted === true) return;
        ctx.contextMenus.notify(t(pinned ? 'pinFailed' : 'unpinFailed'), false);
      });
    }

    function actionsFor(ctx, t, state, workspaceId, displayTitle, pinned, lifetime) {
      return [{
        id: pinned ? 'unpinWorkspace' : 'pinWorkspace',
        label: t(pinned ? 'unpinWorkspace' : 'pinWorkspace'),
        icon: { key: pinned ? 'workspaceRecency.unpin' : 'workspaceRecency.pin' },
        failureLabel: t(pinned ? 'unpinFailed' : 'pinFailed'),
        run: function () {
          return mutatePin(ctx, t, state, workspaceId, displayTitle, !pinned, lifetime);
        },
      }];
    }

    function resolvePinActions(ctx, t, state, pendingRefreshes, target, signal, lifetime) {
      if (signal !== undefined && signal !== null && signal.aborted === true) return [];
      var workspaceId = target && typeof target.workspaceId === 'string' ? target.workspaceId : '';
      if (workspaceId === '') return [];
      if (pendingRefreshes[workspaceId] === true) {
        delete pendingRefreshes[workspaceId];
        refreshPinnedIds(state, signal).catch(function () {});
      }
      var cached = state.getSnapshot().pinnedIds;
      var pinned = cached !== null && cached.indexOf(workspaceId) !== -1;
      return actionsFor(ctx, t, state, workspaceId, target.displayTitle, pinned, lifetime);
    }

    var inject = ['contextMenus', 'slots', 'locale'];

    function apply(ctx) {
      var state = createPinState();
      var pendingRefreshes = Object.create(null);
      var lifetime = typeof AbortController === 'function' ? new AbortController() : undefined;

      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en });
      }, 'workspace-recency: locale');

      var t = ctx.locale.bind(NS);

      ctx.slots.inject('contextMenu.icon', function* () {
        yield ctx.slots.register(
          { name: 'contextMenu.icon', key: 'workspaceRecency.pin' },
          IconPinOutline,
        );
        yield ctx.slots.register(
          { name: 'contextMenu.icon', key: 'workspaceRecency.unpin' },
          IconPinFill,
        );
      });

      ctx.effect(function () {
        return ctx.contextMenus.register({
          id: 'workspace-recency.pin',
          target: 'workspace',
          order: 200,
          observe: function (target) {
            var workspaceId = target && typeof target.workspaceId === 'string' ? target.workspaceId : '';
            if (workspaceId !== '') pendingRefreshes[workspaceId] = true;
            return [state, ctx.locale];
          },
          resolve: function (target, signal) {
            return resolvePinActions(ctx, t, state, pendingRefreshes, target, signal, lifetime);
          },
        });
      }, 'workspace-recency: pin menu');

      if (lifetime !== undefined) {
        ctx.effect(function () {
          return function () { lifetime.abort(); };
        }, 'workspace-recency: pin requests');
        refreshPinnedIds(state, lifetime.signal).catch(function () {});
      } else {
        refreshPinnedIds(state, undefined).catch(function () {});
      }
    }

    module.exports = { inject: inject, apply: apply };
    return module.exports;
  },
});
