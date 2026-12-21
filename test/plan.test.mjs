import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findMatchingWorkspaces,
  isHiddenSessionOrigin,
  isUserMessageEvent,
  latestActiveWorkspaceId,
  normalizePinnedWorkspaceIds,
  ownerWorkspaceId,
  planWorkspaceOrderMoves,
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

test('planWorkspaceOrderMoves leaves a pinned target inside the pinned block unchanged', () => {
  const list = [
    { id: 'p1' },
    { id: 'p2' },
    { id: 'u1' },
    { id: 'u2' },
  ];
  assert.deepEqual(planWorkspaceOrderMoves(list, ['p1', 'p2'], 'p2'), []);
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

test('findMatchingWorkspaces resolves id, path, title and reports duplicate titles', () => {
  const list = [
    { id: 'w1', title: 'Alpha', path: 'C:\\work\\alpha' },
    { id: 'w2', title: 'Beta', path: 'C:\\work\\beta' },
    { id: 'w3', title: 'Beta', path: 'C:\\work\\beta-two' },
  ];
  assert.deepEqual(findMatchingWorkspaces(list, 'w1').map((item) => item.id), ['w1']);
  assert.deepEqual(findMatchingWorkspaces(list, 'C:\\work\\alpha').map((item) => item.id), ['w1']);
  assert.deepEqual(findMatchingWorkspaces(list, 'c:\\work\\alpha').map((item) => item.id), ['w1']);
  assert.deepEqual(findMatchingWorkspaces(list, 'Alpha').map((item) => item.id), ['w1']);
  assert.deepEqual(findMatchingWorkspaces(list, 'alpha').map((item) => item.id), ['w1']);
  assert.deepEqual(findMatchingWorkspaces(list, 'Beta').map((item) => item.id), ['w2', 'w3']);
  assert.deepEqual(findMatchingWorkspaces(list, 'C:\\work\\beta-two').map((item) => item.id), ['w3']);
  assert.deepEqual(findMatchingWorkspaces(list, '   '), []);
  assert.deepEqual(findMatchingWorkspaces(list, 'missing'), []);
  assert.deepEqual(findMatchingWorkspaces(null, 'alpha'), []);
  assert.deepEqual(findMatchingWorkspaces([null, 42, { title: 'x' }], 'x'), []);
});
