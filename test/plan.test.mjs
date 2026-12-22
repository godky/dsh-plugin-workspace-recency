import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareWorkspaceActivity,
  isHiddenSessionOrigin,
  isUserMessageEvent,
  latestActiveWorkspaceId,
  latestActiveWorkspaceIdFromActivity,
  latestActivityByWorkspace,
  latestSessionActivity,
  normalizePinnedWorkspaceIds,
  orderPinnedWorkspaceIds,
  ownerWorkspaceId,
  parseWorkspaceOrderChange,
  planNextWorkspaceOrderMove,
  planWorkspaceOrderMoves,
  sameWorkspaceOrder,
  shouldNormalizeWorkspaceOrder,
  workspaceOrderIdsFromList,
} from '../src/plan.mjs';

const workspaces = [
  { id: 'w1', sessionIds: ['s1'] },
  { id: 'w2', sessionIds: ['s2', 's3'] },
  { id: 'w3', sessionIds: [] },
];

test('isHiddenSessionOrigin marks only subagent and side sessions as hidden', () => {
  assert.equal(isHiddenSessionOrigin('subagent'), true);
  assert.equal(isHiddenSessionOrigin('side'), true);
  assert.equal(isHiddenSessionOrigin('rewind'), false);
  assert.equal(isHiddenSessionOrigin(undefined), false);
  assert.equal(isHiddenSessionOrigin('ordinary'), false);
  assert.equal(isHiddenSessionOrigin(null), false);
});

test('isUserMessageEvent admits only user-authored user/message events', () => {
  assert.equal(isUserMessageEvent({ type: 'user/message', data: { source: { kind: 'user' } } }), true);
  assert.equal(isUserMessageEvent({ type: 'user/message', data: { source: { kind: 'system' } } }), false);
  assert.equal(isUserMessageEvent({ type: 'user/message', data: { source: { rpcId: 'r1' } } }), false);
  assert.equal(isUserMessageEvent({ type: 'assistant/message', data: { source: { kind: 'user' } } }), false);
  assert.equal(isUserMessageEvent({ type: 'turn/end', data: {} }), false);
  assert.equal(isUserMessageEvent(null), false);
  assert.equal(isUserMessageEvent(undefined), false);
});

test('ownerWorkspaceId returns the accounting workspace or undefined', () => {
  assert.equal(ownerWorkspaceId(workspaces, 's2'), 'w2');
  assert.equal(ownerWorkspaceId(workspaces, 'unknown'), undefined);
  assert.equal(ownerWorkspaceId(workspaces, ''), undefined);
  assert.equal(ownerWorkspaceId(null, 's1'), undefined);
  assert.equal(ownerWorkspaceId([null, 42, { id: 'w9', sessionIds: 'bad' }, { sessionIds: ['s1'] }], 's1'), undefined);
});

test('latestActiveWorkspaceId picks the newest activity and keeps the earlier workspace on ties', () => {
  const summaries = [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 300 },
    { sessionId: 's3', updatedAt: 200 },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, summaries), 'w2');
  const tie = [
    { sessionId: 's1', updatedAt: 300 },
    { sessionId: 's2', updatedAt: 300 },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, tie), 'w1');
});

test('latestActiveWorkspaceId ignores blank, archived, hidden, unknown and malformed summaries', () => {
  const summaries = [
    { sessionId: 's1', updatedAt: 500, blank: true },
    { sessionId: 's2', updatedAt: 600 },
    { sessionId: 's3', updatedAt: 900, blank: false },
    { sessionId: 's-other', updatedAt: 1000 },
    { sessionId: 's1', updatedAt: 'not-a-number' },
    null,
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, summaries, ['s3']), 'w2');
  assert.equal(latestActiveWorkspaceId(workspaces, [{ sessionId: 's1', updatedAt: 1, blank: true }]), undefined);
  assert.equal(latestActiveWorkspaceId(workspaces, []), undefined);
  assert.equal(latestActiveWorkspaceId([], summaries), undefined);

  const withHidden = [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 900, origin: 'subagent' },
    { sessionId: 's3', updatedAt: 800, origin: 'side' },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, withHidden), 'w1');
});

test('latestActiveWorkspaceId counts rewind sessions like ordinary sessions', () => {
  const summaries = [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 700, origin: 'rewind' },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, summaries), 'w2');
});

test('latestActiveWorkspaceId tolerates malformed workspace rows', () => {
  const malformed = [
    null,
    42,
    { id: 'no-session-list' },
    { id: '', sessionIds: ['s1'] },
    { id: 'w-ok', sessionIds: ['s2'] },
  ];
  assert.equal(latestActiveWorkspaceId(malformed, [{ sessionId: 's2', updatedAt: 10 }]), 'w-ok');
  assert.equal(latestActiveWorkspaceId([null, { sessionIds: ['s1'] }], [{ sessionId: 's1', updatedAt: 10 }]), undefined);
});

test('latestActiveWorkspaceId keeps the latest summary when a session appears twice', () => {
  const summaries = [
    { sessionId: 's1', updatedAt: 10 },
    { sessionId: 's1', updatedAt: 400 },
    { sessionId: 's2', updatedAt: 300 },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, summaries), 'w1');
});

test('latestActiveWorkspaceId skips pinned workspaces and still keeps tie order among the rest', () => {
  const summaries = [
    { sessionId: 's1', updatedAt: 900 },
    { sessionId: 's2', updatedAt: 100 },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, summaries, [], ['w1']), 'w2');
  assert.equal(latestActiveWorkspaceId(workspaces, summaries, [], ['w1', 'w2']), undefined);
  const tie = [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 100 },
  ];
  assert.equal(latestActiveWorkspaceId(workspaces, tie, [], ['w1']), 'w2');
  assert.equal(latestActiveWorkspaceId(workspaces, tie, [], 'not-an-array'), 'w1');
});

test('normalizePinnedWorkspaceIds keeps registry-present ids in pin order without duplicates', () => {
  assert.deepEqual(normalizePinnedWorkspaceIds(workspaces, ['w2', 'missing', 'w1', 'w2', '', 42]), ['w2', 'w1']);
  assert.deepEqual(normalizePinnedWorkspaceIds(workspaces, 'bad'), []);
  assert.deepEqual(normalizePinnedWorkspaceIds(null, ['w1']), []);
});

test('latestActivityByWorkspace keeps the latest qualifying session activity per workspace', () => {
  const activity = latestActivityByWorkspace(workspaces, [
    { sessionId: 's1', updatedAt: 100 },
    { sessionId: 's2', updatedAt: 300 },
    { sessionId: 's3', updatedAt: 200 },
    { sessionId: 's2', updatedAt: 400 },
    { sessionId: 's1', updatedAt: 500, blank: true },
    { sessionId: 's1', updatedAt: 600, origin: 'side' },
    { sessionId: 's1', updatedAt: 700, origin: 'subagent' },
    { sessionId: 's-archived', updatedAt: 900 },
    { sessionId: 's-unowned', updatedAt: 900 },
    { sessionId: 's1', updatedAt: 'not-a-number' },
    null,
  ], ['s-archived']);
  assert.deepEqual([...activity.entries()], [['w1', 100], ['w2', 400]]);
  assert.equal(activity.has('w3'), false);

  const rewind = latestActivityByWorkspace(workspaces, [{ sessionId: 's2', updatedAt: 700, origin: 'rewind' }]);
  assert.deepEqual([...rewind.entries()], [['w2', 700]]);
  assert.equal(latestActivityByWorkspace(workspaces, null).size, 0);
  assert.equal(latestActivityByWorkspace(null, [{ sessionId: 's1', updatedAt: 1 }]).size, 0);
  assert.deepEqual([...latestActivityByWorkspace(
    [null, 42, { id: 'no-sessions' }, { id: '', sessionIds: ['s1'] }, { id: 'w-ok', sessionIds: ['s2'] }],
    [{ sessionId: 's2', updatedAt: 10 }],
  ).entries()], [['w-ok', 10]]);
});

test('latestSessionActivity ignores negative updatedAt while keeping zero as known activity', () => {
  const latest = latestSessionActivity([
    { sessionId: 's-neg', updatedAt: -1 },
    { sessionId: 's-neg-float', updatedAt: -0.5 },
    { sessionId: 's-zero', updatedAt: 0 },
    { sessionId: 's-pos', updatedAt: 5 },
  ]);
  assert.deepEqual([...latest.entries()], [['s-zero', 0], ['s-pos', 5]]);

  const mixed = latestSessionActivity([
    { sessionId: 's-mixed', updatedAt: -10 },
    { sessionId: 's-mixed', updatedAt: 0 },
  ]);
  assert.deepEqual([...mixed.entries()], [['s-mixed', 0]],
    'a negative duplicate must not hide a later non-negative timestamp');

  const list = [
    { id: 'w-neg', sessionIds: ['s-neg'] },
    { id: 'w-zero', sessionIds: ['s-zero'] },
    { id: 'w-unknown', sessionIds: ['s-missing'] },
  ];
  const summaries = [
    { sessionId: 's-neg', updatedAt: -5 },
    { sessionId: 's-zero', updatedAt: 0 },
  ];
  assert.deepEqual([...latestActivityByWorkspace(list, summaries).entries()], [['w-zero', 0]]);
  assert.equal(latestActiveWorkspaceId(list, summaries), 'w-zero',
    'zero is known activity and leads unknown workspaces');
  assert.equal(latestActiveWorkspaceId([{ id: 'w-neg', sessionIds: ['s-neg'] }], summaries), undefined,
    'negative-only activity is ignored');
  assert.deepEqual(orderPinnedWorkspaceIds(['p-unknown', 'p-zero'], { 'p-zero': 0 }), ['p-zero', 'p-unknown'],
    'zero stays known activity ahead of unknown pins');
});

test('orderPinnedWorkspaceIds sorts by activity descending and keeps ties and unknown entries stable', () => {
  const activity = new Map([['p1', 100], ['p2', 300], ['p3', 200]]);
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2', 'p3'], activity), ['p2', 'p3', 'p1']);
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2', 'p3'], { p1: 100, p2: 300, p3: 200 }), ['p2', 'p3', 'p1']);
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2'], { p1: 50, p2: 50 }), ['p1', 'p2'],
    'ties keep the stored pin order');
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2'], { p1: 0 }), ['p1', 'p2'],
    'finite zero counts as known and leads unknown entries');
  assert.deepEqual(orderPinnedWorkspaceIds(['u1', 'p1', 'u2', 'p2'], { p1: 10, p2: 20 }),
    ['p2', 'p1', 'u1', 'u2'], 'unknown entries follow active entries in stored pin order');
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2'], { p1: Number.NaN, p2: Number.POSITIVE_INFINITY }),
    ['p1', 'p2'], 'non-finite activity is treated as unknown');
  assert.deepEqual(orderPinnedWorkspaceIds('bad', activity), []);
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p1', '', 42], activity), ['p1']);
});

test('orderPinnedWorkspaceIds ranks realtime markers above arbitrarily large summary times', () => {
  const activity = new Map([
    ['p1', Number.MAX_VALUE],
    ['p2', { realtime: 1 }],
    ['p3', { realtime: 2 }],
    ['p4', 50],
  ]);
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2', 'p3', 'p4'], activity),
    ['p3', 'p2', 'p1', 'p4']);
  assert.deepEqual(orderPinnedWorkspaceIds(['p1', 'p2'], { p1: { realtime: 'bad' }, p2: 5 }),
    ['p2', 'p1'], 'malformed realtime markers are treated as unknown');
});

test('compareWorkspaceActivity orders realtime ahead of summary times and treats malformed values as unknown', () => {
  assert.ok(compareWorkspaceActivity({ realtime: 1 }, Number.MAX_VALUE) > 0);
  assert.ok(compareWorkspaceActivity(100, { realtime: 1 }) < 0);
  assert.ok(compareWorkspaceActivity({ realtime: 2 }, { realtime: 1 }) > 0);
  assert.equal(compareWorkspaceActivity(10, 10), 0);
  assert.equal(compareWorkspaceActivity(undefined, 10), -1);
  assert.equal(compareWorkspaceActivity({ realtime: Number.NaN }, { realtime: 1 }), -1);
});

test('latestActiveWorkspaceIdFromActivity prefers realtime activity and skips excluded workspaces', () => {
  const list = [
    { id: 'w1', sessionIds: ['s1'] },
    { id: 'w2', sessionIds: [] },
    { id: 'w3', sessionIds: [] },
  ];
  const activity = new Map([
    ['w1', Number.MAX_VALUE],
    ['w2', { realtime: 1 }],
    ['w3', { realtime: 1 }],
  ]);
  assert.equal(latestActiveWorkspaceIdFromActivity(list, activity), 'w2');
  assert.equal(latestActiveWorkspaceIdFromActivity(list, activity, ['w2']), 'w3');
  assert.equal(latestActiveWorkspaceIdFromActivity(list, new Map(), ['w2']), undefined);
  assert.equal(latestActiveWorkspaceIdFromActivity(null, activity), undefined);
});

test('planNextWorkspaceOrderMove returns one move at a time and ignores missing targets', () => {
  const list = [
    { id: 'u1' },
    { id: 'p2' },
    { id: 'u2' },
    { id: 'p1' },
  ];
  assert.deepEqual(planNextWorkspaceOrderMove(list, ['p1', 'p2'], 'u2'), { id: 'p1', beforeId: 'u1' });
  assert.equal(planNextWorkspaceOrderMove(
    [{ id: 'p2' }, { id: 'p1' }, { id: 'u1' }],
    ['p1', 'p2'],
    undefined,
    { p1: 10, p2: 20 },
  ), undefined);
  assert.deepEqual(planNextWorkspaceOrderMove(list, ['p1', 'p2'], 'missing'), { id: 'p1', beforeId: 'u1' });
  assert.equal(planNextWorkspaceOrderMove([{ id: 'u1' }, { id: 'u2' }], [], 'missing'), undefined);
  assert.equal(planNextWorkspaceOrderMove(null, [], 'u1'), undefined);
  assert.equal(planNextWorkspaceOrderMove([{ id: 'u1' }], ['u1'], 'u1'), undefined);
});

test('planWorkspaceOrderMoves keeps pinned workspaces leading and moves activity to the unpinned front', () => {
  const list = [
    { id: 'u1' },
    { id: 'p2' },
    { id: 'u2' },
    { id: 'p1' },
  ];
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'u2'), [
    { id: 'p1', beforeId: 'u1' },
    { id: 'p2', beforeId: 'u1' },
    { id: 'u2', beforeId: 'u1' },
  ]);
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], undefined), [
    { id: 'p1', beforeId: 'u1' },
    { id: 'p2', beforeId: 'u1' },
  ]);
});

test('planWorkspaceOrderMoves sorts the pinned block by activity without reordering unpinned workspaces', () => {
  const list = [
    { id: 'u2' },
    { id: 'p1' },
    { id: 'u1' },
    { id: 'p2' },
  ];
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], undefined, { p1: 20, p2: 50 }), [
    { id: 'p2', beforeId: 'u2' },
    { id: 'p1', beforeId: 'u2' },
  ]);
  const unknownLast = [
    { id: 'p1' },
    { id: 'p3' },
    { id: 'p2' },
    { id: 'u1' },
  ];
  assert.deepEqual(planWorkspaceOrderMoves(unknownLast, ['p1', 'p2', 'p3'], undefined, { p1: 10, p3: 30 }), [
    { id: 'p3', beforeId: 'p1' },
  ]);
  const alreadySorted = [
    { id: 'p2' },
    { id: 'p1' },
    { id: 'u1' },
  ];
  assert.deepEqual(planWorkspaceOrderMoves(alreadySorted, ['p1', 'p2'], undefined, { p1: 10, p2: 20 }), []);
});

test('planWorkspaceOrderMoves moves a pinned target to the front of the pinned block', () => {
  const list = [
    { id: 'p1' },
    { id: 'p2' },
    { id: 'u1' },
    { id: 'u2' },
  ];
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'p2'), [
    { id: 'p2', beforeId: 'p1' },
  ]);
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'p2', { p1: 10, p2: 20 }), [
    { id: 'p2', beforeId: 'p1' },
  ]);
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'p1'), []);
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'u1'), []);
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'u2'), [
    { id: 'u2', beforeId: 'u1' },
  ]);
});

test('planWorkspaceOrderMoves matches the original single-move behavior without pins', () => {
  const list = [{ id: 'w1' }, { id: 'w2' }, { id: 'w3' }];
  assert.deepEqual(planWorkspaceOrderMoves(list, [], 'w3'), [{ id: 'w3', beforeId: 'w1' }]);
  assert.deepEqual(planWorkspaceOrderMoves(list, [], 'w1'), []);
  assert.deepEqual(planWorkspaceOrderMoves(list, ['missing'], 'w2'), [{ id: 'w2', beforeId: 'w1' }]);
});

test('planWorkspaceOrderMoves tolerates malformed, duplicated and single-workspace lists', () => {
  assert.deepEqual(planWorkspaceOrderMoves(null, [], 'w1'), []);
  assert.deepEqual(planWorkspaceOrderMoves([null, 7, { id: 'x' }], [], 'x'), []);
  assert.deepEqual(planWorkspaceOrderMoves([{ id: 'w1' }, { id: 'w1' }], [], 'w1'), []);
  assert.deepEqual(planWorkspaceOrderMoves([{ id: 'w1' }], ['w1'], 'w1'), []);
});


const globalChange = (workspaceIds, extra = {}) => ({
  domain: 'workspace',
  table: '',
  key: '',
  operation: 'put',
  value: { initialized: true, workspaceIds, archivedSessionIds: [], pinnedSessionIds: [], ...extra },
});

test('parseWorkspaceOrderChange reads only workspace-domain global put snapshots', () => {
  assert.deepEqual(parseWorkspaceOrderChange(globalChange(['p1', 'u1'])), ['p1', 'u1']);
  assert.deepEqual(parseWorkspaceOrderChange(globalChange(['a', 'a', 'b'])), ['a', 'b']);
  assert.deepEqual(parseWorkspaceOrderChange(globalChange([])), []);
  const malformed = [
    null,
    undefined,
    'x',
    [],
    { domain: 'other', table: '', key: '', operation: 'put', value: { workspaceIds: ['a'] } },
    { domain: 'workspace', table: 'workspaces', key: 'w1', operation: 'put', value: { workspaceIds: ['a'] } },
    { domain: 'workspace', table: '', key: 'w1', operation: 'put', value: { workspaceIds: ['a'] } },
    { domain: 'workspace', table: '', key: '', operation: 'deleted' },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: null },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: [] },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: {} },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: { workspaceIds: 'a' } },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: { workspaceIds: ['a', ''] } },
    { domain: 'workspace', table: '', key: '', operation: 'put', value: { workspaceIds: ['a', 2] } },
  ];
  for (const change of malformed) {
    assert.equal(parseWorkspaceOrderChange(change), undefined, JSON.stringify(change));
  }
});

test('workspaceOrderIdsFromList extracts valid ids and rejects malformed or duplicated rows', () => {
  assert.deepEqual(workspaceOrderIdsFromList(workspaces), ['w1', 'w2', 'w3']);
  assert.deepEqual(workspaceOrderIdsFromList([]), []);
  assert.equal(workspaceOrderIdsFromList(null), undefined);
  assert.equal(workspaceOrderIdsFromList([null]), undefined);
  assert.equal(workspaceOrderIdsFromList([{ id: '' }]), undefined);
  assert.equal(workspaceOrderIdsFromList([{ id: 'w1' }, { id: 'w1' }]), undefined);
});

test('sameWorkspaceOrder and shouldNormalizeWorkspaceOrder gate redundant scheduling', () => {
  assert.equal(sameWorkspaceOrder(['a', 'b'], ['a', 'b']), true);
  assert.equal(sameWorkspaceOrder(['a', 'b'], ['b', 'a']), false);
  assert.equal(sameWorkspaceOrder(['a'], ['a', 'b']), false);
  assert.equal(sameWorkspaceOrder(null, []), false);

  const changed = globalChange(['u0', 'p1', 'u1']);
  assert.equal(shouldNormalizeWorkspaceOrder(changed, ['p1', 'u1'], ['p1']), true);
  assert.equal(shouldNormalizeWorkspaceOrder(changed, ['u0', 'p1', 'u1'], ['p1']), false);
  assert.equal(shouldNormalizeWorkspaceOrder(globalChange(['u0', 'p1', 'p1', 'u1']), ['u0', 'p1', 'u1'], ['p1']), false);
  assert.equal(shouldNormalizeWorkspaceOrder(changed, ['p1', 'u1'], []), false);
  assert.equal(shouldNormalizeWorkspaceOrder(changed, ['p1', 'u1'], ['other']), false);
  assert.equal(shouldNormalizeWorkspaceOrder(globalChange(['p1']), ['p1'], ['p1']), false);
  assert.equal(shouldNormalizeWorkspaceOrder({ domain: 'workspace', table: 'workspaces', key: 'w1', operation: 'put', value: {} }, null, ['p1']), false);
  assert.equal(shouldNormalizeWorkspaceOrder(null, null, ['p1']), false);
});
