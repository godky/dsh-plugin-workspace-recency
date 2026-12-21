import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ERROR_CODES } from '../src/errors.mjs';
import { PIN_STORE_FILENAME, createFilePinStore, createTemporaryPinPath } from '../src/pins.mjs';
import { createRecencyController } from '../src/recency.mjs';

async function withTempDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-recency-pins-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('file pin store returns an empty list when the document is missing', async () => {
  await withTempDir(async (dir) => {
    const store = createFilePinStore(join(dir, PIN_STORE_FILENAME));
    assert.deepEqual(store.load(), []);
  });
});

test('file pin store round-trips ordered ids atomically without leftovers', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    const store = createFilePinStore(file);
    await store.save(['w2', 'w1', 'w2', '', 7, null]);
    assert.deepEqual(store.load(), ['w2', 'w1']);
    const document = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(document, { version: 1, pinnedWorkspaceIds: ['w2', 'w1'] });
    assert.deepEqual(await readdir(dir), [PIN_STORE_FILENAME]);
    await store.save(['w1']);
    assert.deepEqual(store.load(), ['w1']);
    assert.deepEqual(await readdir(dir), [PIN_STORE_FILENAME]);
  });
});

test('file pin store rejects malformed documents and unknown versions with a stable error name', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    const store = createFilePinStore(file);
    for (const text of [
      '{',
      'null',
      '[]',
      '{"pinnedWorkspaceIds":"bad"}',
      '{"version":1}',
      '{"version":2,"pinnedWorkspaceIds":["w1"]}',
      '{"version":"1","pinnedWorkspaceIds":["w1"]}',
      '{"pinnedWorkspaceIds":["w1"]}',
    ]) {
      await writeFile(file, text, 'utf8');
      assert.throws(() => store.load(), (error) => {
        assert.equal(error.name, 'PinStoreError');
        assert.match(error.message, /malformed/u);
        return true;
      }, text);
    }
  });
});

test('file pin store rejects malformed ids inside a valid document', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    await writeFile(file, JSON.stringify({ version: 1, pinnedWorkspaceIds: ['w1', 4, '', 'w1', 'w2'] }), 'utf8');
    assert.deepEqual(createFilePinStore(file).load(), ['w1', 'w2']);
  });
});

test('file pin store removes the temporary file when rename fails', async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, PIN_STORE_FILENAME);
    await mkdir(target);
    const store = createFilePinStore(target);
    await assert.rejects(store.save(['w1']));
    assert.deepEqual(await readdir(dir), [PIN_STORE_FILENAME]);
  });
});

test('file pin store surfaces write failures without leaving temporary files', async () => {
  await withTempDir(async (dir) => {
    const blocker = join(dir, 'not-a-directory');
    await writeFile(blocker, 'file', 'utf8');
    const store = createFilePinStore(join(blocker, PIN_STORE_FILENAME));
    await assert.rejects(store.save(['w1']));
    assert.deepEqual(await readdir(dir), ['not-a-directory']);
  });
});

test('file pin store skips writing when the signal is already aborted', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    const store = createFilePinStore(file);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(store.save(['w1'], { signal: abort.signal }), (error) => error.name === 'AbortError');
    assert.deepEqual(await readdir(dir), []);
  });
});

test('file pin store aborts a write in progress without committing or leaving temporary files', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    const store = createFilePinStore(file);
    await store.save(['w1']);
    const abort = new AbortController();
    const pending = store.save(['w2'], { signal: abort.signal });
    // Let the queued save reach writeFile, then cancel while the write is in flight.
    await Promise.resolve();
    await Promise.resolve();
    abort.abort();
    await assert.rejects(pending, (error) => error.name === 'AbortError');
    assert.deepEqual(await readdir(dir), [PIN_STORE_FILENAME]);
    assert.equal(existsSync(file), true);
    assert.deepEqual(store.load(), ['w1'], 'aborted write must not replace the existing document');
  });
});

test('temporary pin paths carry an unpredictable random suffix', () => {
  const seen = new Set();
  for (let index = 0; index < 32; index += 1) {
    const temporary = createTemporaryPinPath('C:\\profile\\workspace-recency-pins.json');
    assert.match(temporary, /\.\d+\.[0-9a-f]{16}\.tmp$/u);
    seen.add(temporary);
  }
  assert.equal(seen.size, 32, 'each temporary path must get its own random suffix');
});

test('file pin store serializes concurrent saves without leftovers', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    const store = createFilePinStore(file);
    await Promise.all([store.save(['a']), store.save(['b']), store.save(['c'])]);
    assert.deepEqual(await readdir(dir), [PIN_STORE_FILENAME]);
    const value = store.load();
    assert.equal(value.length, 1);
    assert.ok(['a', 'b', 'c'].includes(value[0]));
  });
});

test('an unknown pin-store version reports PIN_FAILED and degrades to no pins until the next write', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, PIN_STORE_FILENAME);
    await writeFile(file, JSON.stringify({ version: 2, pinnedWorkspaceIds: ['w1'] }), 'utf8');
    const order = [{ id: 'w1', sessionIds: [] }, { id: 'w2', sessionIds: [] }];
    const registry = {
      archivedSessionIds: [],
      list: () => order.map((workspace) => ({ ...workspace, sessionIds: [...workspace.sessionIds] })),
      async insertBefore() { return order.map((workspace) => workspace.id); },
    };
    const failures = [];
    const controller = createRecencyController({
      workspaceRegistry: registry,
      sessionController: { list: async () => ({ items: [] }) },
      pinStore: createFilePinStore(file),
      reportFailure: (failure) => failures.push(failure),
    });
    assert.equal(failures.length, 1);
    assert.equal(failures[0].code, ERROR_CODES.PIN_FAILED);
    assert.equal(failures[0].name, 'PinStoreError');
    assert.deepEqual(controller.getPinnedWorkspaceIds(), []);
    const outcome = await controller.pinWorkspace('w1');
    assert.equal(outcome.status, 'pinned');
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 1, pinnedWorkspaceIds: ['w1'] });
  });
});
