import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)));
const bundleSource = readFileSync(join(pkgDir, 'lib', 'client.js'), 'utf8');
const ROUTE_URL = 'http://dsh.local/app/api/workspace-recency.pins';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function createScheduler() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(callback) {
      const id = nextId;
      nextId += 1;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    runAll() {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, callback] of pending) callback();
    },
    pendingCount() {
      return timers.size;
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
  };
}

function loadBundle(sandbox = {}) {
  const registrations = [];
  const scheduler = createScheduler();
  const window = { __ModuleLoader__: { load: (registration) => { registrations.push(registration); } } };
  const react = {
    createElement(type, props, ...children) {
      return { type, props, children };
    },
  };
  const context = vm.createContext({
    window,
    document: { baseURI: 'http://dsh.local/app/' },
    URL,
    AbortController,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    fetch: async () => { throw new Error('unexpected global fetch'); },
    ...sandbox,
  });
  vm.runInContext(bundleSource, context, { filename: 'lib/client.js' });
  assert.equal(registrations.length, 1);
  const registration = registrations[0];
  assert.equal(registration.id, 'dsh-plugin-workspace-recency');
  assert.equal(typeof registration.factory, 'function');
  const required = [];
  const exportsObject = registration.factory((specifier) => {
    required.push(specifier);
    if (specifier === 'react') return react;
    throw new Error(`unexpected require ${specifier}`);
  });
  return { exports: exportsObject, required, react, scheduler };
}

function createFakeDocument() {
  let document;
  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName;
      this.ownerDocument = document;
      this.parentNode = null;
      this.childNodes = [];
      this._attributes = new Map();
      this._text = '';
      this.namespaceURI = null;
    }

    get children() {
      return this.childNodes.filter((child) => child instanceof FakeElement);
    }

    get nextSibling() {
      if (this.parentNode === null) return null;
      const siblings = this.parentNode.childNodes;
      const index = siblings.indexOf(this);
      return index >= 0 && index + 1 < siblings.length ? siblings[index + 1] : null;
    }

    get nextElementSibling() {
      if (this.parentNode === null) return null;
      const siblings = this.parentNode.children;
      const index = siblings.indexOf(this);
      return index >= 0 && index + 1 < siblings.length ? siblings[index + 1] : null;
    }

    get isConnected() {
      let node = this;
      while (node !== null) {
        if (node === document.documentElement) return true;
        node = node.parentNode;
      }
      return false;
    }

    get textContent() {
      if (this.childNodes.length > 0) return this.childNodes.map((child) => child.textContent).join('');
      return this._text;
    }

    set textContent(value) {
      this._text = String(value);
      for (const child of this.childNodes) child.parentNode = null;
      this.childNodes = [];
    }

    setAttribute(name, value) {
      this._attributes.set(name, String(value));
      if (name === 'data-row-key' && this.isConnected) this.ownerDocument._notifyMutation();
    }

    getAttribute(name) {
      return this._attributes.has(name) ? this._attributes.get(name) : null;
    }

    appendChild(child) {
      if (child.parentNode !== null) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      if (this.isConnected) this.ownerDocument._notifyMutation();
      return child;
    }

    insertBefore(child, reference) {
      if (reference === null || reference === undefined) return this.appendChild(child);
      const index = this.childNodes.indexOf(reference);
      if (index < 0) throw new Error('reference is not a child');
      if (child.parentNode !== null) child.parentNode.removeChild(child);
      const nextIndex = this.childNodes.indexOf(reference);
      child.parentNode = this;
      this.childNodes.splice(nextIndex, 0, child);
      if (this.isConnected) this.ownerDocument._notifyMutation();
      return child;
    }

    removeChild(child) {
      const index = this.childNodes.indexOf(child);
      if (index < 0) throw new Error('not a child');
      this.childNodes.splice(index, 1);
      child.parentNode = null;
      if (this.isConnected) this.ownerDocument._notifyMutation();
      return child;
    }

    querySelectorAll(selector) {
      const results = [];
      const visit = (node) => {
        for (const child of node.childNodes) {
          if (matchesFakeSelector(child, selector)) results.push(child);
          visit(child);
        }
      };
      visit(this);
      return results;
    }

    querySelector(selector) {
      const matches = this.querySelectorAll(selector);
      return matches.length > 0 ? matches[0] : null;
    }
  }

  const matchesFakeSelector = (element, selector) => {
    const text = selector.trim();
    if (text === 'button') return element.tagName.toLowerCase() === 'button';
    const attribute = /^\[([A-Za-z0-9_-]+)(?:="([^"]*)")?\]$/u.exec(text);
    if (attribute !== null) {
      const value = element.getAttribute(attribute[1]);
      if (value === null) return false;
      return attribute[2] === undefined || value === attribute[2];
    }
    return false;
  };

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.connected = false;
      this.scheduled = false;
      this.ownerDocument = null;
    }

    observe(target, options) {
      if (target === null || typeof target !== 'object') throw new TypeError('invalid observe target');
      this.connected = true;
      this.target = target;
      this.options = options;
      this.ownerDocument = target.ownerDocument ?? target;
      this.ownerDocument._observers.add(this);
    }

    disconnect() {
      this.connected = false;
      if (this.ownerDocument !== null) this.ownerDocument._observers.delete(this);
    }

    _schedule() {
      if (!this.connected || this.scheduled) return;
      this.scheduled = true;
      Promise.resolve().then(() => {
        this.scheduled = false;
        if (this.connected) this.callback([], this);
      });
    }
  }

  const observers = new Set();
  document = {
    baseURI: 'http://dsh.local/app/',
    _observers: observers,
    createElement(tagName) { return new FakeElement(tagName); },
    createElementNS(namespaceURI, tagName) {
      const element = new FakeElement(tagName);
      element.namespaceURI = namespaceURI;
      return element;
    },
    querySelectorAll(selector) { return document.documentElement.querySelectorAll(selector); },
    querySelector(selector) { return document.documentElement.querySelector(selector); },
    _notifyMutation() {
      for (const observer of [...observers]) observer._schedule();
    },
    observerCount() {
      return [...observers].filter((observer) => observer.connected).length;
    },
  };
  const html = new FakeElement('html');
  const body = new FakeElement('body');
  html.parentNode = null;
  html.childNodes.push(body);
  body.parentNode = html;
  document.documentElement = html;
  document.body = body;
  // The root element must report itself connected without a document pointer.
  Object.defineProperty(html, 'isConnected', { get: () => true });
  return { document, MutationObserver: FakeMutationObserver };
}

function createFakeSidebar() {
  const { document, MutationObserver } = createFakeDocument();
  const list = document.createElement('div');
  document.body.appendChild(list);
  const rows = new Map();
  function addRow(rowKey, label, options = {}) {
    const row = document.createElement('div');
    if (rowKey !== undefined) row.setAttribute('data-row-key', rowKey);
    if (options.missingTitle === true) {
      row.appendChild(document.createElement('span'));
      list.appendChild(row);
      return row;
    }
    const folder = document.createElement('span');
    folder.appendChild(document.createElement('svg'));
    const chevron = document.createElement('span');
    const projectText = document.createElement('span');
    const title = document.createElement('span');
    title.textContent = label ?? '';
    projectText.appendChild(title);
    const actions = document.createElement('span');
    const menuButton = document.createElement('button');
    menuButton.setAttribute('type', 'button');
    actions.appendChild(menuButton);
    row.appendChild(folder);
    row.appendChild(chevron);
    row.appendChild(projectText);
    row.appendChild(actions);
    list.appendChild(row);
    if (rowKey !== undefined && !rows.has(rowKey)) rows.set(rowKey, []);
    if (rowKey !== undefined) rows.get(rowKey).push(row);
    return row;
  }
  const badgesIn = (row) => row.querySelectorAll('[data-workspace-recency-pin-badge]');
  const pngBadgeCount = (container = list) => container.querySelectorAll('[data-workspace-recency-pin-badge]').length;
  return { document, MutationObserver, list, rows, addRow, badgesIn, pngBadgeCount };
}

function createClientContext() {
  const state = {
    language: 'en',
    locales: new Map(),
    effectLabels: [],
    effects: [],
    slotInjections: [],
    slotRegistrations: [],
    menuContribution: null,
    notices: [],
    childDisposers: [],
  };
  const localeListeners = [];
  let localeSnapshot = { active: 'en', revision: 0 };
  const locale = {
    getSnapshot() {
      return localeSnapshot;
    },
    subscribe(listener) {
      localeListeners.push(listener);
      return () => {
        const index = localeListeners.indexOf(listener);
        if (index >= 0) localeListeners.splice(index, 1);
      };
    },
    register(ns, dicts) {
      state.locales.set(ns, dicts);
      return () => { state.locales.delete(ns); };
    },
    bind(ns) {
      return (key, params) => {
        const dict = state.locales.get(ns)?.[state.language];
        const template = dict?.[key] ?? key;
        if (params === undefined) return template;
        return template.replace(/\{(\w+)\}/g, (_match, name) => String(params[name] ?? ''));
      };
    },
  };
  const slots = {
    inject(name, callback) {
      state.slotInjections.push(name);
      const result = callback();
      const disposers = typeof result === 'function'
        ? [result]
        : result !== undefined && result !== null && typeof result[Symbol.iterator] === 'function'
          ? [...result]
          : [];
      for (const dispose of disposers) if (typeof dispose === 'function') state.childDisposers.push(dispose);
      return () => {};
    },
    register(definition, component) {
      const entry = { definition, component };
      state.slotRegistrations.push(entry);
      return () => {
        const index = state.slotRegistrations.indexOf(entry);
        if (index >= 0) state.slotRegistrations.splice(index, 1);
      };
    },
  };
  const contextMenus = {
    register(contribution) {
      state.menuContribution = contribution;
      return () => { if (state.menuContribution === contribution) state.menuContribution = null; };
    },
    notify(text, success) {
      state.notices.push({ text, success });
    },
  };
  const ctx = {
    locale,
    slots,
    contextMenus,
    effect(callback, label) {
      state.effectLabels.push(label);
      const dispose = callback();
      state.effects.push({ label, dispose });
      return () => { if (typeof dispose === 'function') dispose(); };
    },
  };
  return {
    ctx,
    state,
    setLanguage(language) {
      state.language = language;
      localeSnapshot = { active: language, revision: localeSnapshot.revision + 1 };
      for (const listener of localeListeners.slice()) listener();
    },
    dispose() {
      for (const dispose of state.childDisposers.splice(0).reverse()) dispose();
      for (const effect of state.effects.splice(0).reverse()) {
        if (typeof effect.dispose === 'function') effect.dispose();
      }
    },
  };
}

/**
 * Mirror the official context-menu registry: subscribe to observe() sources
 * first, then resolve synchronously; a source notification re-resolves.
 */
function openMenuSession(contribution, target, signal) {
  const subscriptions = [];
  const updates = [];
  let current = [];
  const prepare = () => {
    const result = contribution.resolve(target, signal);
    assert.equal(result !== null && typeof result === 'object' && typeof result.then === 'function', false,
      'resolve must return actions synchronously');
    current = result;
    updates.push(result);
  };
  for (const source of contribution.observe ? contribution.observe(target) : []) {
    assert.equal(typeof source.getSnapshot, 'function');
    assert.equal(typeof source.subscribe, 'function');
    subscriptions.push(source.subscribe(prepare));
  }
  prepare();
  return {
    get actions() { return current; },
    updates,
    dispose() {
      for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
    },
  };
}

test('client bundle registers the package factory, inline SVG pin icons and the workspace menu', async () => {
  const requests = [];
  const { exports, required, scheduler } = loadBundle({
    fetch: async (url, init) => {
      requests.push({ url, init });
      return response(200, { ok: true, pinnedWorkspaceIds: ['w2'] });
    },
  });
  assert.deepEqual(required, ['react']);
  assert.deepEqual([...exports.inject], ['contextMenus', 'slots', 'locale']);
  assert.equal(typeof exports.apply, 'function');

  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();

  const dictionaries = client.state.locales.get('workspaceRecency');
  assert.ok(dictionaries);
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort());
  assert.ok(client.state.effectLabels.includes('workspace-recency: locale'));
  assert.ok(client.state.effectLabels.includes('workspace-recency: pin menu'));
  assert.ok(client.state.effectLabels.includes('workspace-recency: pin requests'));
  assert.ok(client.state.effectLabels.includes('workspace-recency: pin badges'));

  assert.deepEqual(client.state.slotInjections, ['contextMenu.icon']);
  const iconEntries = client.state.slotRegistrations.map((entry) => ({
    key: entry.definition.key,
    name: entry.definition.name,
    component: entry.component,
  }));
  assert.deepEqual(iconEntries.map(({ key, name }) => ({ key, name })), [
    { key: 'workspaceRecency.pin', name: 'contextMenu.icon' },
    { key: 'workspaceRecency.unpin', name: 'contextMenu.icon' },
  ]);
  const outline = iconEntries[0].component({ size: 14, className: 'mark' });
  assert.equal(outline.type, 'svg');
  assert.equal(outline.props.width, 14);
  assert.equal(outline.props.height, 14);
  assert.equal(outline.props.viewBox, '0 0 16 16');
  assert.equal(outline.props.className, 'mark');
  assert.equal(outline.props['data-icon'], 'workspace-recency-pin-outline');
  assert.equal(outline.children.length, 2);
  assert.equal(outline.children[0].type, 'path');
  assert.equal(outline.children[0].props.fill, 'none');
  assert.equal(outline.children[0].props.stroke, 'currentColor');
  assert.equal(outline.children[1].props.fill, 'currentColor');
  const filled = iconEntries[1].component({});
  assert.equal(filled.type, 'svg');
  assert.equal(filled.props.width, 16);
  assert.equal(filled.props['data-icon'], 'workspace-recency-pin-fill');
  assert.equal(filled.children[0].props.fill, 'currentColor');

  const contribution = client.state.menuContribution;
  assert.equal(contribution.id, 'workspace-recency.pin');
  assert.equal(contribution.target, 'workspace');
  assert.equal(contribution.order, 200);
  assert.equal(typeof contribution.resolve, 'function');
  assert.equal(typeof contribution.observe, 'function');

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, ROUTE_URL);
  assert.equal(requests[0].init.method, 'GET');
  assert.ok(requests[0].init.signal instanceof AbortSignal);

  assert.equal(scheduler.pendingCount(), 0, 'completed prefetch clears its timeout');
  client.dispose();
  assert.equal(client.state.menuContribution, null);
  assert.equal(client.state.locales.size, 0);
  assert.equal(client.state.slotRegistrations.length, 0);
});

test('resolve returns cached actions synchronously, observe updates them, and POST validates pinnedWorkspaceIds', async () => {
  const requests = [];
  let pinned = ['w2'];
  const { exports } = loadBundle({
    fetch: async (url, init) => {
      requests.push({ url, init, body: init.body === undefined ? undefined : JSON.parse(init.body) });
      if (init.method === 'GET') return response(200, { ok: true, pinnedWorkspaceIds: pinned });
      const { workspaceId, pinned: shouldPin } = JSON.parse(init.body);
      if (shouldPin) pinned = [workspaceId, ...pinned.filter((id) => id !== workspaceId)];
      else pinned = pinned.filter((id) => id !== workspaceId);
      return response(200, { ok: true, status: shouldPin ? 'pinned' : 'unpinned', pinnedWorkspaceIds: pinned });
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  const contribution = client.state.menuContribution;

  const signal = new AbortController().signal;
  const session = openMenuSession(contribution, { workspaceId: 'w1', path: 'C:\\w1', displayTitle: 'One' }, signal);
  await settle();
  assert.ok(session.updates.length >= 1);
  const actions = session.actions;
  assert.equal(actions.length, 1);
  assert.equal(actions[0].id, 'pinWorkspace');
  assert.equal(actions[0].label, 'Pin workspace');
  assert.equal(actions[0].icon.key, 'workspaceRecency.pin');
  assert.equal(actions[0].failureLabel, 'Failed to pin workspace. Please try again.');

  await actions[0].run();
  const pinRequest = requests.at(-1);
  assert.equal(pinRequest.init.method, 'POST');
  assert.equal(pinRequest.url, ROUTE_URL);
  assert.equal(pinRequest.init.headers['content-type'], 'application/json');
  assert.ok(pinRequest.init.signal instanceof AbortSignal);
  assert.deepEqual(pinRequest.body, { workspaceId: 'w1', pinned: true });
  assert.deepEqual({ ...client.state.notices.at(-1) }, { text: 'Pinned workspace "One"', success: true });
  assert.deepEqual(pinned, ['w1', 'w2']);
  assert.equal(session.actions[0].id, 'unpinWorkspace', 'observe re-resolves after the mutation publishes');
  assert.equal(session.actions[0].icon.key, 'workspaceRecency.unpin');

  await session.actions[0].run();
  assert.equal(requests.at(-1).body.pinned, false);
  assert.deepEqual({ ...client.state.notices.at(-1) }, { text: 'Unpinned workspace "One"', success: true });
  assert.deepEqual(pinned, ['w2']);

  const postSignal = requests.at(-1).init.signal;
  assert.equal(session.actions[0].label, 'Pin workspace');
  client.setLanguage('zh');
  assert.equal(session.actions[0].label, '置顶工作区',
    'switching locale while the menu is open must update its label through observe');
  const zhSession = openMenuSession(contribution, { workspaceId: 'w3', displayTitle: 'Three' }, signal);
  assert.equal(zhSession.actions[0].label, '置顶工作区');
  zhSession.dispose();
  session.dispose();
  client.dispose();
  assert.equal(postSignal.aborted, true);
});

test('menu opens from cache immediately while a slow refresh times out or aborts without hiding the action', async () => {
  let mode = 'ok';
  let pinned = ['w2'];
  const requests = [];
  const { exports, scheduler } = loadBundle({
    fetch: async (url, init) => {
      requests.push({ url, init });
      if (mode === 'pending') return new Promise(() => {});
      if (mode === 'deferred') return pendingFetch.promise;
      if (mode === 'fail') throw new Error('offline');
      return response(200, { ok: true, pinnedWorkspaceIds: pinned });
    },
  });
  let pendingFetch;
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  const contribution = client.state.menuContribution;
  const target = { workspaceId: 'w2', displayTitle: 'Two' };

  // Cached state is used synchronously while the menu refresh is still pending.
  mode = 'pending';
  const signal = new AbortController().signal;
  const session = openMenuSession(contribution, target, signal);
  assert.equal(session.updates.length, 1);
  assert.equal(session.actions[0].id, 'unpinWorkspace');
  assert.equal(requests.at(-1).init.method, 'GET');
  assert.ok(requests.at(-1).init.signal instanceof AbortSignal);
  const refreshSignal = requests.at(-1).init.signal;

  // Timeout aborts the refresh and keeps the cached state.
  scheduler.runAll();
  assert.equal(refreshSignal.aborted, true);
  await settle();
  assert.equal(session.actions[0].id, 'unpinWorkspace');

  // A non-abort refresh failure also falls back to the cache.
  mode = 'fail';
  const failedSession = openMenuSession(contribution, target, signal);
  await settle();
  assert.equal(failedSession.actions[0].id, 'unpinWorkspace');

  // Menu-close abort cancels the in-flight GET and a late response cannot replace the cache.
  mode = 'deferred';
  pendingFetch = deferred();
  const closing = new AbortController();
  const closingSession = openMenuSession(contribution, target, closing.signal);
  assert.equal(closingSession.actions[0].id, 'unpinWorkspace');
  await settle();
  const closingRefreshSignal = requests.at(-1).init.signal;
  closing.abort();
  assert.equal(closingRefreshSignal.aborted, true);
  pendingFetch.resolve(response(200, { ok: true, pinnedWorkspaceIds: ['stale'] }));
  await settle();
  assert.equal(closingSession.actions[0].id, 'unpinWorkspace', 'aborted refresh must not publish');
  mode = 'ok';
  const afterLate = openMenuSession(contribution, target, signal);
  await settle();
  assert.equal(afterLate.actions[0].id, 'unpinWorkspace');

  // A response arriving after the timeout is ignored as well.
  mode = 'deferred';
  pendingFetch = deferred();
  const timedOutSession = openMenuSession(contribution, target, signal);
  assert.equal(timedOutSession.actions[0].id, 'unpinWorkspace');
  await settle();
  scheduler.runAll();
  pendingFetch.resolve(response(200, { ok: true, pinnedWorkspaceIds: [] }));
  await settle();
  assert.equal(timedOutSession.actions[0].id, 'unpinWorkspace');

  session.dispose();
  failedSession.dispose();
  closingSession.dispose();
  timedOutSession.dispose();
  afterLate.dispose();
  client.dispose();
});

test('a cold menu shows an optimistic action immediately and updates when the refresh resolves', async () => {
  const initial = deferred();
  const { exports } = loadBundle({
    fetch: async () => initial.promise,
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  const contribution = client.state.menuContribution;
  const target = { workspaceId: 'w2', displayTitle: 'Two' };
  const session = openMenuSession(contribution, target, new AbortController().signal);
  assert.equal(session.actions[0].id, 'pinWorkspace', 'a slow initial GET must not hide or block the item');

  initial.resolve(response(200, { ok: true, pinnedWorkspaceIds: ['w2'] }));
  await settle();
  assert.equal(session.actions[0].id, 'unpinWorkspace', 'observe updates the item once the cache arrives');

  const offline = loadBundle({
    fetch: async () => { throw new Error('offline'); },
  });
  const offlineClient = createClientContext();
  offline.exports.apply(offlineClient.ctx);
  await settle();
  const offlineSession = openMenuSession(offlineClient.state.menuContribution,
    { workspaceId: 'w9', displayTitle: 'Nine' }, new AbortController().signal);
  assert.equal(offlineSession.actions[0].id, 'pinWorkspace');
  await settle();
  assert.equal(offlineSession.actions[0].id, 'pinWorkspace');
  assert.equal(offlineClient.state.notices.length, 0);
  session.dispose();
  offlineSession.dispose();
  client.dispose();
  offlineClient.dispose();
});

test('GET responses without ok:true are rejected even with valid pinnedWorkspaceIds', async () => {
  let mode = 'ok';
  const { exports } = loadBundle({
    fetch: async () => {
      if (mode === 'ok') return response(200, { ok: true, pinnedWorkspaceIds: ['w2'] });
      return response(200, { ok: false, pinnedWorkspaceIds: ['w1'] });
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  const contribution = client.state.menuContribution;
  const signal = new AbortController().signal;
  mode = 'ok-false';
  const cached = openMenuSession(contribution, { workspaceId: 'w2', displayTitle: 'Two' }, signal);
  assert.equal(cached.actions[0].id, 'unpinWorkspace');
  await settle();
  assert.equal(cached.actions[0].id, 'unpinWorkspace', 'a GET with ok:false must not replace the cache');
  const other = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal);
  assert.equal(other.actions[0].id, 'pinWorkspace', 'valid ids in an ok:false GET must not be cached');
  await settle();
  assert.equal(other.actions[0].id, 'pinWorkspace');

  const cold = loadBundle({ fetch: async () => response(200, { ok: false, pinnedWorkspaceIds: ['w1'] }) });
  const coldClient = createClientContext();
  cold.exports.apply(coldClient.ctx);
  await settle();
  const coldSession = openMenuSession(coldClient.state.menuContribution,
    { workspaceId: 'w1', displayTitle: 'One' }, signal);
  assert.equal(coldSession.actions[0].id, 'pinWorkspace');
  await settle();
  assert.equal(coldSession.actions[0].id, 'pinWorkspace');
  cached.dispose();
  other.dispose();
  coldSession.dispose();
  client.dispose();
  coldClient.dispose();
});

test('malformed POST responses report failure and never change the cache', async () => {
  let pinned = ['w2'];
  let postMode = 'bad-array';
  const { exports } = loadBundle({
    fetch: async (_url, init) => {
      if (init.method === 'GET') return response(200, { ok: true, pinnedWorkspaceIds: pinned });
      if (postMode === 'throw') throw new Error('offline');
      if (postMode === 'bad-json') return { ok: false, status: 500, async json() { throw new Error('no body'); } };
      if (postMode === 'bad-array') return response(200, { ok: true, pinnedWorkspaceIds: ['w1', 7] });
      if (postMode === 'string-ids') return response(200, { ok: true, pinnedWorkspaceIds: 'w1' });
      if (postMode === 'duplicate') return response(200, { ok: true, pinnedWorkspaceIds: ['w1', 'w1'] });
      if (postMode === 'missing-ids') return response(200, { ok: true });
      if (postMode === 'ok-false') return response(200, { ok: false, pinnedWorkspaceIds: ['w1'] });
      if (postMode === 'http-500') return response(500, { ok: true, pinnedWorkspaceIds: ['w1'] });
      if (postMode === 'cancelled') return response(409, { ok: false, status: 'cancelled' });
      if (postMode === 'empty') return response(200, { ok: true, pinnedWorkspaceIds: [] });
      throw new Error(`unknown mode ${postMode}`);
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  const contribution = client.state.menuContribution;
  const signal = new AbortController().signal;
  for (const mode of ['bad-array', 'string-ids', 'duplicate', 'missing-ids', 'ok-false', 'http-500', 'cancelled', 'bad-json', 'throw']) {
    postMode = mode;
    const session = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal);
    assert.equal(session.actions[0].id, 'pinWorkspace', mode);
    await session.actions[0].run();
    assert.deepEqual({ ...client.state.notices.at(-1) }, {
      text: 'Failed to pin workspace. Please try again.',
      success: false,
    }, mode);
    assert.deepEqual(pinned, ['w2'], mode);
    const verify = openMenuSession(contribution, { workspaceId: 'w2', displayTitle: 'Two' }, signal);
    assert.equal(verify.actions[0].id, 'unpinWorkspace', mode);
    assert.equal(openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal).actions[0].id,
      'pinWorkspace', mode);
    session.dispose();
    verify.dispose();
  }

  postMode = 'empty';
  const successSession = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal);
  await successSession.actions[0].run();
  assert.deepEqual({ ...client.state.notices.at(-1) }, { text: 'Pinned workspace "One"', success: true });
  const updated = openMenuSession(contribution, { workspaceId: 'w2', displayTitle: 'Two' }, signal);
  assert.equal(updated.actions[0].id, 'pinWorkspace', 'valid empty list clears the cache');
  successSession.dispose();
  updated.dispose();
  client.dispose();
});

test('a late GET response cannot overwrite a newer POST or a newer GET response', async () => {
  const requests = [];
  let getMode = 'ok';
  let getDeferred = null;
  let pinned = ['w2'];
  const { exports } = loadBundle({
    fetch: async (_url, init) => {
      requests.push(init);
      if (init.method === 'GET') {
        if (getMode === 'deferred') return getDeferred.promise;
        return response(200, { ok: true, pinnedWorkspaceIds: pinned });
      }
      return response(200, { ok: true, status: 'pinned', pinnedWorkspaceIds: ['w1', 'w2'] });
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  const contribution = client.state.menuContribution;
  const signal = new AbortController().signal;

  // Start a menu refresh GET, then complete a POST that publishes newer state.
  getMode = 'deferred';
  getDeferred = deferred();
  const session = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal);
  assert.equal(session.actions[0].id, 'pinWorkspace');
  await session.actions[0].run();
  assert.equal(session.actions[0].id, 'unpinWorkspace');
  getDeferred.resolve(response(200, { ok: true, pinnedWorkspaceIds: ['stale-old'] }));
  await settle();
  assert.equal(session.actions[0].id, 'unpinWorkspace', 'stale GET after POST must be ignored');
  const check = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal);
  assert.equal(check.actions[0].id, 'unpinWorkspace');
  check.dispose();

  // Two overlapping GETs: the older response resolving last is ignored.
  const first = deferred();
  const second = deferred();
  let calls = 0;
  getMode = 'deferred';
  const reload = loadBundle({
    fetch: async (_url, init) => {
      if (init.method === 'GET') {
        calls += 1;
        return calls === 1 ? response(200, { ok: true, pinnedWorkspaceIds: ['w2'] })
          : calls === 2 ? first.promise
            : second.promise;
      }
      return response(200, { ok: true, status: 'unpinned', pinnedWorkspaceIds: [] });
    },
  });
  const client2 = createClientContext();
  reload.exports.apply(client2.ctx);
  await settle();
  getMode = 'deferred';
  const menu1 = openMenuSession(client2.state.menuContribution, { workspaceId: 'w6', displayTitle: 'Six' }, signal);
  const menu2 = openMenuSession(client2.state.menuContribution, { workspaceId: 'w7', displayTitle: 'Seven' }, signal);
  second.resolve(response(200, { ok: true, pinnedWorkspaceIds: ['w7'] }));
  await settle();
  assert.equal(menu2.actions[0].id, 'unpinWorkspace');
  first.resolve(response(200, { ok: true, pinnedWorkspaceIds: ['w6'] }));
  await settle();
  assert.equal(menu2.actions[0].id, 'unpinWorkspace', 'older GET response must not overwrite newer cache');
  const menu3 = openMenuSession(client2.state.menuContribution, { workspaceId: 'w6', displayTitle: 'Six' }, signal);
  assert.equal(menu3.actions[0].id, 'pinWorkspace');

  session.dispose();
  menu1.dispose();
  menu2.dispose();
  menu3.dispose();
  client.dispose();
  client2.dispose();
});

test('POST requests bind the plugin lifetime signal and cancel on dispose without a notice', async () => {
  const requests = [];
  let postDeferred = null;
  const { exports } = loadBundle({
    fetch: async (_url, init) => {
      requests.push(init);
      if (init.method === 'GET') return response(200, { ok: true, pinnedWorkspaceIds: [] });
      return postDeferred.promise;
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  const contribution = client.state.menuContribution;
  postDeferred = deferred();
  const session = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, new AbortController().signal);
  const pending = session.actions[0].run();
  await settle();
  const postRequest = requests.at(-1);
  assert.equal(postRequest.method, 'POST');
  assert.ok(postRequest.signal instanceof AbortSignal);
  assert.equal(postRequest.signal.aborted, false);
  const abortListener = () => postDeferred.reject(new Error('aborted'));
  postRequest.signal.addEventListener('abort', abortListener);
  client.dispose();
  assert.equal(postRequest.signal.aborted, true);
  await pending;
  assert.equal(client.state.notices.length, 0, 'disposing must not surface a failure notice');
  session.dispose();
});

test('the page transport fetch hook is preferred over global fetch when present', async () => {
  const transportRequests = [];
  let globalCalls = 0;
  const { exports } = loadBundle({
    __DSH_TRANSPORT__: {
      fetch: async (url, init) => {
        transportRequests.push({ url, init });
        return response(200, { ok: true, pinnedWorkspaceIds: ['w1'] });
      },
    },
    fetch: async () => {
      globalCalls += 1;
      return response(200, { ok: true, pinnedWorkspaceIds: [] });
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  assert.equal(globalCalls, 0);
  assert.equal(transportRequests.length, 1);
  assert.equal(transportRequests[0].url, ROUTE_URL);
  assert.equal(transportRequests[0].init.method, 'GET');
  const session = openMenuSession(client.state.menuContribution,
    { workspaceId: 'w1', displayTitle: 'One' }, new AbortController().signal);
  await settle();
  assert.equal(session.actions[0].id, 'unpinWorkspace');
  session.dispose();
  client.dispose();
});

test('pinned workspace rows get a non-interactive inline SVG pin badge from cached state', async () => {
  const sidebar = createFakeSidebar();
  const rowW1 = sidebar.addRow('workspace:w1', 'One');
  const rowW2 = sidebar.addRow('workspace:w2', 'Two');
  const ungrouped = sidebar.addRow('workspace:', 'Two');
  const sessionRow = sidebar.addRow('session:w2', 'Two');
  const untitledRow = sidebar.addRow('workspace:w2', 'Two', { missingTitle: true });
  const noKeyRow = sidebar.addRow(undefined, 'Two');
  const pending = deferred();
  let pinned = ['w2'];
  const requests = [];
  const { exports } = loadBundle({
    document: sidebar.document,
    MutationObserver: sidebar.MutationObserver,
    fetch: async (url, init) => {
      requests.push({ url, init });
      if (init.method === 'GET') return pending.promise;
      return response(200, { ok: true, pinnedWorkspaceIds: pinned });
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  assert.equal(sidebar.pngBadgeCount(), 0, 'badges wait for the cached pin state to load');
  assert.equal(requests.length, 1);

  pending.resolve(response(200, { ok: true, pinnedWorkspaceIds: pinned }));
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 0, 'non-pinned rows must not be marked');
  assert.equal(sidebar.badgesIn(ungrouped).length, 0, 'the ungrouped row has no workspace id');
  assert.equal(sidebar.badgesIn(sessionRow).length, 0, 'session rows are not workspace rows');
  assert.equal(sidebar.badgesIn(untitledRow).length, 0, 'rows without a title structure are skipped');
  assert.equal(sidebar.badgesIn(noKeyRow).length, 0, 'rows without data-row-key are skipped');
  assert.equal(sidebar.badgesIn(rowW2).length, 1);
  assert.equal(sidebar.pngBadgeCount(), 1, 'only the real row for the pinned id is marked');

  const badge = sidebar.badgesIn(rowW2)[0];
  assert.equal(badge.getAttribute('aria-hidden'), 'true');
  assert.equal(badge.getAttribute('data-icon'), 'workspace-recency-pin-badge');
  const style = badge.getAttribute('style');
  assert.match(style, /pointer-events:\s*none/u);
  assert.match(style, /flex-shrink:\s*0/u);
  const svg = badge.children[0];
  assert.equal(svg.tagName.toLowerCase(), 'svg');
  assert.equal(svg.getAttribute('viewBox'), '0 0 16 16');
  assert.equal(svg.children.length, 2);
  assert.equal(svg.children[0].getAttribute('d'), 'M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z');
  const actionsIndex = rowW2.children.findIndex((child) => child.querySelector('button') !== null);
  assert.equal(rowW2.children.indexOf(badge), actionsIndex - 1, 'badge sits after the title and before row actions');

  // Repeated observer callbacks and unrelated row mutations must not duplicate the badge.
  sidebar.document._notifyMutation();
  sidebar.document._notifyMutation();
  rowW2.appendChild(sidebar.document.createElement('span'));
  rowW2.appendChild(sidebar.document.createElement('span'));
  await settle();
  assert.equal(sidebar.badgesIn(rowW2).length, 1, 'the same row keeps exactly one badge');
  assert.equal(sidebar.badgesIn(rowW2)[0], badge, 'existing badge is reused on re-sync');

  client.dispose();
});

test('pin/unpin actions and background refreshes update row badges for multiple pinned workspaces', async () => {
  const sidebar = createFakeSidebar();
  const rowW1 = sidebar.addRow('workspace:w1', 'One');
  const rowW2 = sidebar.addRow('workspace:w2', 'Two');
  const rowW3 = sidebar.addRow('workspace:w3', 'Three');
  let pinned = ['w1'];
  const { exports } = loadBundle({
    document: sidebar.document,
    MutationObserver: sidebar.MutationObserver,
    fetch: async (_url, init) => {
      if (init.method === 'GET') return response(200, { ok: true, pinnedWorkspaceIds: pinned });
      const body = JSON.parse(init.body);
      pinned = body.pinned
        ? [body.workspaceId, ...pinned.filter((id) => id !== body.workspaceId)]
        : pinned.filter((id) => id !== body.workspaceId);
      return response(200, { ok: true, status: body.pinned ? 'pinned' : 'unpinned', pinnedWorkspaceIds: pinned });
    },
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 1);
  assert.equal(sidebar.badgesIn(rowW2).length, 0);
  assert.equal(sidebar.badgesIn(rowW3).length, 0);

  const contribution = client.state.menuContribution;
  const signal = new AbortController().signal;
  const pinW2 = openMenuSession(contribution, { workspaceId: 'w2', displayTitle: 'Two' }, signal);
  assert.equal(pinW2.actions[0].id, 'pinWorkspace');
  await pinW2.actions[0].run();
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 1);
  assert.equal(sidebar.badgesIn(rowW2).length, 1, 'pinning inserts a badge on the newly pinned row');
  assert.equal(sidebar.badgesIn(rowW3).length, 0);

  // Multiple pinned rows and jittery mutations keep one badge per row.
  sidebar.document._notifyMutation();
  rowW1.appendChild(sidebar.document.createElement('span'));
  rowW2.appendChild(sidebar.document.createElement('span'));
  sidebar.document._notifyMutation();
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 1);
  assert.equal(sidebar.badgesIn(rowW2).length, 1);

  const unpinW1 = openMenuSession(contribution, { workspaceId: 'w1', displayTitle: 'One' }, signal);
  assert.equal(unpinW1.actions[0].id, 'unpinWorkspace');
  await unpinW1.actions[0].run();
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 0, 'unpinning removes the badge');
  assert.equal(sidebar.badgesIn(rowW2).length, 1);
  assert.equal(sidebar.badgesIn(rowW3).length, 0);

  // A later background GET refresh publishes new cache state and updates badges.
  pinned = ['w3'];
  const refresh = openMenuSession(contribution, { workspaceId: 'w3', displayTitle: 'Three' }, signal);
  await settle();
  assert.equal(sidebar.badgesIn(rowW2).length, 0, 'background refresh removes stale badges');
  assert.equal(sidebar.badgesIn(rowW3).length, 1, 'background refresh adds new badges');
  assert.equal(sidebar.badgesIn(rowW1).length, 0);
  assert.equal(sidebar.pngBadgeCount(), 1);

  pinW2.dispose();
  unpinW1.dispose();
  refresh.dispose();
  client.dispose();
});

test('rows added, re-keyed or removed after startup are reconciled by the DOM observer', async () => {
  const sidebar = createFakeSidebar();
  const rowW1 = sidebar.addRow('workspace:w1', 'One');
  let pinned = ['w2'];
  const { exports } = loadBundle({
    document: sidebar.document,
    MutationObserver: sidebar.MutationObserver,
    fetch: async () => response(200, { ok: true, pinnedWorkspaceIds: pinned }),
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 0);

  const rowW2 = sidebar.addRow('workspace:w2', 'Two');
  await settle();
  assert.equal(sidebar.badgesIn(rowW2).length, 1, 'a newly rendered pinned row receives a badge');

  rowW2.setAttribute('data-row-key', 'workspace:w1');
  await settle();
  assert.equal(sidebar.badgesIn(rowW2).length, 0, 'a re-keyed non-pinned row loses its badge');
  assert.equal(sidebar.badgesIn(rowW1).length, 0);

  rowW2.setAttribute('data-row-key', 'workspace:w2');
  await settle();
  assert.equal(sidebar.badgesIn(rowW2).length, 1, 'a re-keyed pinned row receives a badge again');

  sidebar.list.removeChild(rowW2);
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 0);
  assert.equal(sidebar.badgesIn(rowW2).length, 0, 'removed rows are cleaned up');
  const replacement = sidebar.addRow('workspace:w2', 'Two');
  await settle();
  assert.equal(sidebar.badgesIn(replacement).length, 1, 'a newly rendered pinned row receives a badge');
  assert.equal(sidebar.badgesIn(rowW1).length, 0);
  client.dispose();
});

test('dispose disconnects the observer, removes every badge and stops further DOM changes', async () => {
  const sidebar = createFakeSidebar();
  const rowW1 = sidebar.addRow('workspace:w1', 'One');
  const rowW2 = sidebar.addRow('workspace:w2', 'Two');
  const { exports } = loadBundle({
    document: sidebar.document,
    MutationObserver: sidebar.MutationObserver,
    fetch: async () => response(200, { ok: true, pinnedWorkspaceIds: ['w1', 'w2'] }),
  });
  const client = createClientContext();
  exports.apply(client.ctx);
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 1);
  assert.equal(sidebar.badgesIn(rowW2).length, 1);
  assert.equal(sidebar.document.observerCount(), 1);

  client.dispose();
  assert.equal(sidebar.pngBadgeCount(), 0, 'dispose removes injected nodes');
  assert.equal(sidebar.document.observerCount(), 0, 'dispose disconnects the MutationObserver');
  assert.equal(rowW1.children.filter((child) => child.getAttribute('data-workspace-recency-pin-badge') !== null).length, 0);
  assert.equal(rowW2.children.filter((child) => child.getAttribute('data-workspace-recency-pin-badge') !== null).length, 0);

  const childCountBefore = sidebar.list.children.length;
  const newNode = sidebar.addRow('workspace:w1', 'Again');
  sidebar.document._notifyMutation();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sidebar.pngBadgeCount(), 0, 'disposed enhancer performs no DOM mutations');
  assert.equal(sidebar.list.children.length, childCountBefore + 1);
  assert.equal(sidebar.badgesIn(newNode).length, 0);
});

test('missing DOM or MutationObserver support degrades silently without breaking menu or pin state', async () => {
  const noDocument = loadBundle({
    document: undefined,
    fetch: async (url) => {
      assert.equal(url, 'api/workspace-recency.pins');
      return response(200, { ok: true, pinnedWorkspaceIds: [] });
    },
  });
  const noDocumentClient = createClientContext();
  assert.doesNotThrow(() => noDocument.exports.apply(noDocumentClient.ctx));
  await settle();
  assert.ok(noDocumentClient.state.effectLabels.includes('workspace-recency: pin badges'));
  assert.ok(noDocumentClient.state.menuContribution !== null);
  noDocumentClient.dispose();

  const sidebar = createFakeSidebar();
  const rowW1 = sidebar.addRow('workspace:w1', 'One');
  const noObserver = loadBundle({
    document: sidebar.document,
    MutationObserver: undefined,
    fetch: async () => response(200, { ok: true, pinnedWorkspaceIds: ['w1'] }),
  });
  const noObserverClient = createClientContext();
  assert.doesNotThrow(() => noObserver.exports.apply(noObserverClient.ctx));
  await settle();
  assert.equal(sidebar.badgesIn(rowW1).length, 0);
  assert.equal(sidebar.document.observerCount(), 0);
  const session = openMenuSession(noObserverClient.state.menuContribution,
    { workspaceId: 'w1', displayTitle: 'One' }, new AbortController().signal);
  assert.equal(session.actions[0].id, 'unpinWorkspace');
  session.dispose();
  noObserverClient.dispose();

  const throwing = loadBundle({
    document: sidebar.document,
    MutationObserver: function ThrowingObserver() { throw new Error('observer unavailable'); },
    fetch: async () => response(200, { ok: true, pinnedWorkspaceIds: ['w1'] }),
  });
  const throwingClient = createClientContext();
  assert.doesNotThrow(() => throwing.exports.apply(throwingClient.ctx));
  await settle();
  assert.equal(sidebar.pngBadgeCount(), 0);
  assert.ok(throwingClient.state.menuContribution !== null);
  throwingClient.dispose();
});

