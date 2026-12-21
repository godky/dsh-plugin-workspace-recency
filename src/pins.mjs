/**
 * Durable storage for pinned workspace ids: one JSON document in the active
 * profile directory. The runtime controller owns ordering and validation;
 * this module only decodes and atomically replaces the document.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rename, unlink, writeFile } from 'node:fs/promises';

const STORE_VERSION = 1;

/** File name used inside the profile directory for pinned workspace ids. */
export const PIN_STORE_FILENAME = 'workspace-recency-pins.json';

function invalidStoreError() {
  const error = new Error('pinned workspace store is malformed');
  error.name = 'PinStoreError';
  return error;
}

function abortError() {
  const error = new Error('pinned workspace store write aborted');
  error.name = 'AbortError';
  return error;
}

function normalizeIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const result = [];
  for (const id of ids) {
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function decodePinned(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalidStoreError();
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidStoreError();
  if (value.version !== STORE_VERSION) throw invalidStoreError();
  if (!Array.isArray(value.pinnedWorkspaceIds)) throw invalidStoreError();
  return normalizeIds(value.pinnedWorkspaceIds);
}

/**
 * Build the temporary file path used by one atomic pin-document write.
 * The random suffix keeps concurrent writers inside one process from
 * colliding on a shared temporary name.
 *
 * @param {string} filePath - Target pin document path.
 * @returns {string} temporary path beside the target document.
 */
export function createTemporaryPinPath(filePath) {
  return `${filePath}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
}

/**
 * Create a pin store backed by one JSON document.
 *
 * @param {string} filePath - Absolute path of the pin document.
 * @returns {{
 *   load: () => string[],
 *   save: (ids: readonly string[], options?: {signal?: AbortSignal}) => Promise<void>,
 * }}
 */
export function createFilePinStore(filePath) {
  let writeTail = Promise.resolve();

  const performSave = async (ids, signal) => {
    if (signal?.aborted) throw abortError();
    const pinnedWorkspaceIds = normalizeIds(ids);
    const payload = `${JSON.stringify({ version: STORE_VERSION, pinnedWorkspaceIds }, null, 2)}\n`;
    const temporary = createTemporaryPinPath(filePath);
    try {
      await writeFile(temporary, payload, { encoding: 'utf8', signal });
      if (signal?.aborted) throw abortError();
      await rename(temporary, filePath);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  };

  return {
    load() {
      let text;
      try {
        text = readFileSync(filePath, 'utf8');
      } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
      }
      return decodePinned(text);
    },
    save(ids, options = {}) {
      const signal = options !== null && typeof options === 'object' ? options.signal : undefined;
      const operation = writeTail.then(() => performSave(ids, signal), () => performSave(ids, signal));
      writeTail = operation.then(() => undefined, () => undefined);
      return operation;
    },
  };
}
