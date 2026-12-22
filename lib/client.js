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
    var FAILURE_NOTICE_GAP_MS = 30000;
    var PIN_BADGE_ATTR = 'data-workspace-recency-pin-badge';
    var PIN_BADGE_SELECTOR = '[' + PIN_BADGE_ATTR + ']';
    var WORKSPACE_ROW_PREFIX = 'workspace:';
    var SVG_NS = 'http://www.w3.org/2000/svg';
    var PIN_BADGE_STYLE = 'display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;'
      + 'flex-shrink:0;width:16px;height:20px;margin-left:2px;'
      + 'color:var(--dsw-alias-label-caption, currentColor);pointer-events:none;user-select:none;';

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

    function workspaceIdFromRowKey(rowKey) {
      if (typeof rowKey !== 'string' || rowKey.indexOf(WORKSPACE_ROW_PREFIX) !== 0) return '';
      var workspaceId = rowKey.slice(WORKSPACE_ROW_PREFIX.length);
      return workspaceId === '' ? '' : workspaceId;
    }

    function isBadgeElement(node) {
      return node !== null && node !== undefined && typeof node.getAttribute === 'function'
        && node.getAttribute(PIN_BADGE_ATTR) !== null;
    }

    function createSvgNode(doc, tag) {
      if (typeof doc.createElementNS === 'function') return doc.createElementNS(SVG_NS, tag);
      return doc.createElement(tag);
    }

    function createPinBadgeElement(doc) {
      var badge = doc.createElement('span');
      badge.setAttribute(PIN_BADGE_ATTR, 'true');
      badge.setAttribute('data-icon', 'workspace-recency-pin-badge');
      badge.setAttribute('aria-hidden', 'true');
      badge.setAttribute('style', PIN_BADGE_STYLE);
      var svg = createSvgNode(doc, 'svg');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('focusable', 'false');
      var head = createSvgNode(doc, 'path');
      head.setAttribute('d', PIN_HEAD_PATH);
      head.setAttribute('fill', 'currentColor');
      head.setAttribute('stroke', 'currentColor');
      head.setAttribute('stroke-width', '1');
      head.setAttribute('stroke-linejoin', 'round');
      var tail = createSvgNode(doc, 'path');
      tail.setAttribute('d', PIN_TAIL_PATH);
      tail.setAttribute('fill', 'currentColor');
      svg.appendChild(head);
      svg.appendChild(tail);
      badge.appendChild(svg);
      return badge;
    }

    /**
     * Find where a badge can sit in an official workspace header row without
     * relying on CSS-module class names: after the title container and before
     * the trailing actions container. Returns null when no title-like child
     * exists so an incompatible DOM degrades silently.
     */
    function findBadgePlacement(row) {
      var children;
      try { children = row.children; } catch (_error) { return null; }
      if (!children || typeof children.length !== 'number' || children.length === 0) return null;
      var titleChild = null;
      var actionChild = null;
      for (var index = 0; index < children.length; index += 1) {
        var child = children[index];
        if (child === null || child === undefined || isBadgeElement(child)) continue;
        var hasButton = false;
        if (typeof child.querySelector === 'function') {
          try { hasButton = child.querySelector('button') !== null; } catch (_error) { hasButton = false; }
        }
        if (hasButton) {
          if (actionChild === null) actionChild = child;
          continue;
        }
        var text = typeof child.textContent === 'string' ? child.textContent.replace(/\s+/g, ' ').trim() : '';
        if (text !== '' && titleChild === null) titleChild = child;
      }
      if (titleChild === null) return null;
      if (actionChild !== null) return { before: actionChild };
      var next = titleChild.nextElementSibling || titleChild.nextSibling || null;
      if (next !== null && next.parentNode === row) return { before: next };
      return { before: null };
    }

    /**
     * Best-effort sidebar DOM enhancement: mark pinned workspace rows using
     * the official `data-row-key="workspace:<workspaceId>"` mapping and cached
     * pin ids. All DOM work is isolated from the context menu and pin HTTP
     * flow; missing DOM/Observer support or an incompatible row silently skips.
     */
    function createWorkspacePinBadgeEnhancer(state) {
      if (typeof document === 'undefined' || document === null) return null;
      if (typeof MutationObserver !== 'function') return null;
      var doc = document;
      if (typeof doc.querySelectorAll !== 'function' || typeof doc.createElement !== 'function') return null;
      var observer = null;
      var disposed = false;
      var scheduled = false;
      var tracked = [];
      var unsubscribe = null;

      function removeNode(node) {
        try {
          if (node !== null && node !== undefined && node.parentNode) node.parentNode.removeChild(node);
        } catch (_error) {}
      }

      function badgesDirectlyIn(row) {
        var found = [];
        var children;
        try { children = row.children; } catch (_error) { return found; }
        if (!children || typeof children.length !== 'number') return found;
        for (var index = 0; index < children.length; index += 1) {
          if (isBadgeElement(children[index])) found.push(children[index]);
        }
        return found;
      }

      function sync() {
        if (disposed) return;
        var kept = [];
        try {
          var snapshot = state.getSnapshot();
          var pinned = snapshot !== null && snapshot !== undefined && Array.isArray(snapshot.pinnedIds)
            ? snapshot.pinnedIds : null;
          var rows = doc.querySelectorAll('[data-row-key]');
          var count = rows !== null && rows !== undefined && typeof rows.length === 'number' ? rows.length : 0;
          for (var index = 0; index < count; index += 1) {
            if (disposed) break;
            var row = rows[index];
            try {
              if (row === null || row === undefined || typeof row.getAttribute !== 'function') continue;
              var workspaceId = workspaceIdFromRowKey(row.getAttribute('data-row-key'));
              var wanted = workspaceId !== '' && pinned !== null && pinned.indexOf(workspaceId) !== -1;
              var existing = badgesDirectlyIn(row);
              if (!wanted) {
                for (var oldIndex = 0; oldIndex < existing.length; oldIndex += 1) removeNode(existing[oldIndex]);
                continue;
              }
              var badge = existing.length > 0 ? existing[0] : null;
              for (var extraIndex = 1; extraIndex < existing.length; extraIndex += 1) removeNode(existing[extraIndex]);
              if (badge === null) {
                var placement = findBadgePlacement(row);
                if (placement === null) continue;
                badge = createPinBadgeElement(doc);
                if (placement.before !== null && placement.before !== undefined
                    && placement.before.parentNode === row && typeof row.insertBefore === 'function') {
                  row.insertBefore(badge, placement.before);
                } else if (typeof row.appendChild === 'function') {
                  row.appendChild(badge);
                } else {
                  badge = null;
                }
              }
              if (badge !== null) kept.push(badge);
            } catch (_rowError) {
              // Skip a malformed row; other rows and the menu keep working.
            }
          }
          for (var trackedIndex = 0; trackedIndex < tracked.length; trackedIndex += 1) {
            var previous = tracked[trackedIndex];
            if (kept.indexOf(previous) === -1) removeNode(previous);
          }
          tracked = kept;
        } catch (_error) {
          // DOM enhancement is best-effort and must never throw into the host page.
        }
      }

      function scheduleSync() {
        if (disposed || scheduled) return;
        scheduled = true;
        Promise.resolve().then(function () {
          scheduled = false;
          if (disposed) return;
          sync();
        });
      }

      try {
        unsubscribe = state.subscribe(scheduleSync);
        observer = new MutationObserver(function () { scheduleSync(); });
        var target = doc.documentElement || doc.body || doc;
        observer.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-row-key'],
        });
      } catch (_error) {
        if (typeof unsubscribe === 'function') {
          try { unsubscribe(); } catch (_unsubscribeError) {}
        }
        unsubscribe = null;
        if (observer !== null) {
          try { observer.disconnect(); } catch (_disconnectError) {}
        }
        observer = null;
        return null;
      }

      scheduleSync();

      return {
        dispose: function () {
          if (disposed) return;
          disposed = true;
          if (observer !== null) {
            try { observer.disconnect(); } catch (_error) {}
            observer = null;
          }
          if (typeof unsubscribe === 'function') {
            try { unsubscribe(); } catch (_error) {}
            unsubscribe = null;
          }
          for (var index = 0; index < tracked.length; index += 1) removeNode(tracked[index]);
          tracked = [];
          try {
            if (typeof doc.querySelectorAll === 'function') {
              var stray = doc.querySelectorAll(PIN_BADGE_SELECTOR);
              var count = stray !== null && stray !== undefined && typeof stray.length === 'number' ? stray.length : 0;
              for (var strayIndex = 0; strayIndex < count; strayIndex += 1) removeNode(stray[strayIndex]);
            }
          } catch (_error) {}
        },
      };
    }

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

    function pinnedSetsEqual(current, next) {
      if (!Array.isArray(current) || !Array.isArray(next)) return false;
      var currentSet = Object.create(null);
      var currentSize = 0;
      for (var index = 0; index < current.length; index += 1) {
        var currentId = current[index];
        if (currentSet[currentId] === true) continue;
        currentSet[currentId] = true;
        currentSize += 1;
      }
      var nextSet = Object.create(null);
      var nextSize = 0;
      for (var otherIndex = 0; otherIndex < next.length; otherIndex += 1) {
        var nextId = next[otherIndex];
        if (nextSet[nextId] === true) continue;
        nextSet[nextId] = true;
        nextSize += 1;
        if (currentSet[nextId] !== true) return false;
      }
      return nextSize === currentSize;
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
          // Advance the generation even when membership is unchanged so an
          // older in-flight GET cannot overwrite this authoritative response.
          sequence += 1;
          if (pinnedSetsEqual(snapshot.pinnedIds, ids)) return;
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

    function isPinAllowed(ctx, workspaceId) {
      try {
        if (ctx === null || ctx === undefined || typeof ctx.get !== 'function') return true;
        var service = ctx.get('remoteAccess');
        if (service === null || service === undefined || typeof service.source !== 'function') return true;
        var source = service.source('workspace', workspaceId, 'workspace/insertBefore');
        if (source === null || source === undefined || typeof source.getSnapshot !== 'function') return true;
        return source.getSnapshot() !== false;
      } catch (_error) {
        return true;
      }
    }

    function createPinRuntime(ctx, state, lifetime) {
      var refreshing;
      var pendingRefresh = false;
      var lastFailureAt = null;

      function nowMs() {
        try {
          if (typeof Date !== 'undefined' && Date !== null && typeof Date.now === 'function') return Date.now();
        } catch (_error) {}
        return 0;
      }

      function notify(text, success) {
        try {
          var contextMenus = ctx !== null && ctx !== undefined ? ctx.contextMenus : undefined;
          if (contextMenus !== null && contextMenus !== undefined && typeof contextMenus.notify === 'function') {
            contextMenus.notify(text, success);
          }
        } catch (_error) {
          // Host notifications are optional and must never break the pin flow.
        }
      }

      /**
       * Background pin-list refresh shared by initial load and page-lifecycle
       * events. One request is in flight at a time; the per-request sequence
       * and timeout inside refreshPinnedIds still guard against late responses.
       */
      function refreshInBackground() {
        if (refreshing !== undefined) return refreshing;
        return startRefresh();
      }

      /**
       * Failure recovery must not reuse a GET that was already in flight
       * before the failed POST (it may have read the pre-POST state). Queue
       * exactly one follow-up refresh to run after the in-flight request
       * settles, unless the plugin lifetime has been aborted.
       */
      function refreshAfterFailure() {
        if (refreshing !== undefined) {
          pendingRefresh = true;
          return refreshing;
        }
        return startRefresh();
      }

      function startRefresh() {
        var signal = lifetime !== undefined ? lifetime.signal : undefined;
        if (signal !== undefined && signal !== null && signal.aborted === true) {
          pendingRefresh = false;
          return Promise.resolve({ status: 'aborted' });
        }
        var request;
        try {
          request = refreshPinnedIds(state, signal);
        } catch (_error) {
          request = Promise.resolve({ status: 'failed' });
        }
        var current = Promise.resolve(request).then(function (result) {
          if (refreshing === current) refreshing = undefined;
          if (pendingRefresh) {
            pendingRefresh = false;
            if (!(signal !== undefined && signal !== null && signal.aborted === true)) {
              startRefresh();
            }
          }
          return result;
        }, function () {
          if (refreshing === current) refreshing = undefined;
          if (pendingRefresh) {
            pendingRefresh = false;
            if (!(signal !== undefined && signal !== null && signal.aborted === true)) {
              startRefresh();
            }
          }
        });
        refreshing = current;
        return current;
      }

      function failOnce(text) {
        var now = nowMs();
        if (lastFailureAt !== null && now - lastFailureAt < FAILURE_NOTICE_GAP_MS) return;
        lastFailureAt = now;
        notify(text, false);
      }

      return {
        state: state,
        lifetime: lifetime,
        notify: notify,
        failOnce: failOnce,
        refreshInBackground: refreshInBackground,
        refreshAfterFailure: refreshAfterFailure,
      };
    }

    function mutatePin(ctx, t, runtime, workspaceId, displayTitle, pinned) {
      var init = {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ workspaceId: workspaceId, pinned: pinned }),
      };
      if (runtime.lifetime !== undefined) init.signal = runtime.lifetime.signal;
      return Promise.resolve().then(function () {
        return requestPinRoute(init);
      }).then(function (response) {
        return response.json().catch(function () { return null; }).then(function (value) {
          var ids = value !== null && typeof value === 'object' ? parsePinnedIds(value) : null;
          if (!response.ok || value === null || typeof value !== 'object' || value.ok !== true || ids === null) {
            throw new Error('pin update failed');
          }
          runtime.state.publish(ids);
          var name = typeof displayTitle === 'string' && displayTitle !== '' ? displayTitle : workspaceId;
          runtime.notify(t(pinned ? 'pinnedNotice' : 'unpinnedNotice', { name: name }), true);
        });
      }).catch(function () {
        if (runtime.lifetime !== undefined && runtime.lifetime.signal.aborted === true) return;
        runtime.failOnce(t(pinned ? 'pinFailed' : 'unpinFailed'));
        runtime.refreshAfterFailure();
      });
    }

    function actionsFor(ctx, t, runtime, workspaceId, displayTitle, pinned) {
      return [{
        id: pinned ? 'unpinWorkspace' : 'pinWorkspace',
        label: t(pinned ? 'unpinWorkspace' : 'pinWorkspace'),
        icon: { key: pinned ? 'workspaceRecency.unpin' : 'workspaceRecency.pin' },
        failureLabel: t(pinned ? 'unpinFailed' : 'pinFailed'),
        run: function () {
          return mutatePin(ctx, t, runtime, workspaceId, displayTitle, !pinned);
        },
      }];
    }

    function resolvePinActions(ctx, t, runtime, pendingRefreshes, target, signal) {
      if (signal !== undefined && signal !== null && signal.aborted === true) return [];
      var workspaceId = target && typeof target.workspaceId === 'string' ? target.workspaceId : '';
      if (workspaceId === '') return [];
      if (!isPinAllowed(ctx, workspaceId)) return [];
      if (pendingRefreshes[workspaceId] === true) {
        delete pendingRefreshes[workspaceId];
        refreshPinnedIds(runtime.state, signal).catch(function () {});
      }
      var cached = runtime.state.getSnapshot().pinnedIds;
      var pinned = cached !== null && cached.indexOf(workspaceId) !== -1;
      return actionsFor(ctx, t, runtime, workspaceId, target.displayTitle, pinned);
    }

    var inject = ['contextMenus', 'slots', 'locale'];

    function apply(ctx) {
      var state = createPinState();
      var pendingRefreshes = Object.create(null);
      var lifetime = typeof AbortController === 'function' ? new AbortController() : undefined;
      var runtime = createPinRuntime(ctx, state, lifetime);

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
            return resolvePinActions(ctx, t, runtime, pendingRefreshes, target, signal);
          },
        });
      }, 'workspace-recency: pin menu');

      ctx.effect(function () {
        var enhancer = createWorkspacePinBadgeEnhancer(state);
        if (enhancer === null) return function () {};
        return function () { enhancer.dispose(); };
      }, 'workspace-recency: pin badges');

      ctx.effect(function () {
        var targetWindow = typeof window !== 'undefined' && window !== null
          && typeof window.addEventListener === 'function'
          && typeof window.removeEventListener === 'function'
          ? window
          : null;
        var targetDocument = typeof document !== 'undefined' && document !== null
          && typeof document.addEventListener === 'function'
          && typeof document.removeEventListener === 'function'
          ? document
          : null;
        if (targetWindow === null && targetDocument === null) return function () {};
        var onFocus = function () { runtime.refreshInBackground(); };
        var onOnline = function () { runtime.refreshInBackground(); };
        var onVisibility = function () {
          try {
            if (typeof document === 'undefined' || document === null || document.visibilityState !== 'visible') return;
          } catch (_error) {
            return;
          }
          runtime.refreshInBackground();
        };
        if (targetWindow !== null) {
          try {
            targetWindow.addEventListener('focus', onFocus);
            targetWindow.addEventListener('online', onOnline);
          } catch (_error) {}
        }
        if (targetDocument !== null) {
          try {
            targetDocument.addEventListener('visibilitychange', onVisibility);
          } catch (_error) {}
        }
        return function () {
          if (targetWindow !== null) {
            try {
              targetWindow.removeEventListener('focus', onFocus);
              targetWindow.removeEventListener('online', onOnline);
            } catch (_error) {}
          }
          if (targetDocument !== null) {
            try {
              targetDocument.removeEventListener('visibilitychange', onVisibility);
            } catch (_error) {}
          }
        };
      }, 'workspace-recency: pin refresh');

      if (lifetime !== undefined) {
        ctx.effect(function () {
          return function () { lifetime.abort(); };
        }, 'workspace-recency: pin requests');
      }
      runtime.refreshInBackground();
    }

    module.exports = { inject: inject, apply: apply };
    return module.exports;
  },
});
