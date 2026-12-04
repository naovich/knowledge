import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import { join } from 'node:path';

const maxSupportedBytes = 32 * 1024 * 1024;
const defaultBytes = 1024 * 1024;
const pendingCommits = new Map<string, Promise<void>>();
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const errorCode = (error: unknown) => isRecord(error) ? error.code : undefined;
const own = (stat: { uid: number; mode: number }) =>
  (stat.mode & 0o077) === 0 && (!process.getuid || stat.uid === process.getuid());

export type Snapshot<T> = { generation: number; payload: T };
export type CommitResult<T> =
  | { status: 'conflict'; currentGeneration: number }
  | { status: 'committed'; snapshot: Snapshot<T>; directorySync: 'synced' | 'unsupported' | 'failed' };

type ErrorKind = 'UNSAFE_PATH' | 'INVALID_SNAPSHOT' | 'INVALID_PAYLOAD' | 'SNAPSHOT_TOO_LARGE';
export class SnapshotError extends Error {
  readonly code: ErrorKind;
  constructor(code: ErrorKind, message: string, cause?: unknown) {
    super(message, { cause });
    this.code = code;
  }
}

type Options<T> = {
  decode: (payload: unknown) => T;
  initial: T;
  maxBytes?: number;
};

function validGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Prototype for a single local API process owning a private data directory.
 * All helper instances resolving the same directory share compare-and-set serialization.
 * The decoder must be pure and describe a JSON-compatible persistent representation.
 */
export async function makeAtomicSnapshot<T>(directory: string, options: Options<T>) {
  const maxBytes = options.maxBytes ?? defaultBytes;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > maxSupportedBytes)
    throw new RangeError('Snapshot bounds must be between 1 byte and 32 MiB.');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || !own(stat))
    throw new SnapshotError('UNSAFE_PATH', 'The snapshot directory must be private, owned and not a symlink.');
  const dir = await fs.realpath(directory);
  const path = join(dir, 'snapshot.json');

  function encode(generation: number, payload: T) {
    try {
      const representation = JSON.stringify({ schemaVersion: 1, generation, payload });
      if (Buffer.byteLength(representation) > maxBytes)
        throw new SnapshotError('SNAPSHOT_TOO_LARGE', 'The snapshot exceeds the configured bound.');
      const asJson: unknown = JSON.parse(representation);
      if (!isRecord(asJson) || !Object.hasOwn(asJson, 'payload'))
        throw new SnapshotError('INVALID_PAYLOAD', 'The payload must be JSON serializable.');
      const checked = options.decode(asJson.payload);
      return { bytes: Buffer.from(representation), snapshot: { generation, payload: checked } };
    } catch (error) {
      if (error instanceof SnapshotError) throw error;
      throw new SnapshotError('INVALID_PAYLOAD', 'The payload does not satisfy the snapshot schema.', error);
    }
  }

  const initial = encode(0, options.initial).bytes.toString('utf8');
  function decode(bytes: Uint8Array, virtual = false): Snapshot<T> {
    try {
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!isRecord(value) || Object.keys(value).length !== 3 || !Object.hasOwn(value, 'payload') ||
        value.schemaVersion !== 1 || !validGeneration(value.generation) || (value.generation === 0 && !virtual))
        throw new Error('Invalid snapshot envelope.');
      return { generation: value.generation, payload: options.decode(value.payload) };
    } catch (error) {
      throw new SnapshotError('INVALID_SNAPSHOT', 'The existing snapshot does not satisfy its schema.', error);
    }
  }

  async function read(): Promise<Snapshot<T>> {
    let file;
    try {
      file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return decode(Buffer.from(initial), true);
      if (errorCode(error) === 'ELOOP')
        throw new SnapshotError('UNSAFE_PATH', 'The snapshot file must not be a symlink.', error);
      throw error;
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || !own(stat))
        throw new SnapshotError('UNSAFE_PATH', 'The snapshot must be a private regular file owned by the process.');
      if (stat.size > maxBytes)
        throw new SnapshotError('SNAPSHOT_TOO_LARGE', 'The existing snapshot exceeds the configured bound.');
      // Read at most one extra byte even if an external process modifies this descriptor in place.
      const bytes = Buffer.alloc(Math.min(stat.size + 1, maxBytes + 1));
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset > maxBytes)
        throw new SnapshotError('SNAPSHOT_TOO_LARGE', 'The existing snapshot exceeds the configured bound.');
      if (offset !== stat.size)
        throw new SnapshotError('INVALID_SNAPSHOT', 'The snapshot changed while it was being read.');
      return decode(bytes.subarray(0, offset));
    } finally { await file.close(); }
  }

  async function syncDirectory(): Promise<'synced' | 'unsupported' | 'failed'> {
    try {
      const handle = await fs.open(dir, constants.O_RDONLY | constants.O_DIRECTORY);
      try { await handle.sync(); }
      finally { await handle.close(); }
      return 'synced';
    } catch (error) {
      return ['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(String(errorCode(error))) ? 'unsupported' : 'failed';
    }
  }

  async function commit(expectedGeneration: number, payload: T): Promise<CommitResult<T>> {
    if (!validGeneration(expectedGeneration))
      throw new RangeError('The expected generation must be a non-negative safe integer.');
    const operation = (pendingCommits.get(path) ?? Promise.resolve()).then(async (): Promise<CommitResult<T>> => {
      const current = await read();
      if (current.generation !== expectedGeneration)
        return { status: 'conflict', currentGeneration: current.generation };
      if (current.generation === Number.MAX_SAFE_INTEGER)
        throw new SnapshotError('INVALID_SNAPSHOT', 'No further generation can safely be allocated.');
      const { bytes, snapshot } = encode(current.generation + 1, payload);
      const temp = join(dir, '.snapshot-' + randomUUID());
      let published = false;
      try {
        const file = await fs.open(temp, 'wx', 0o600);
        try {
          await file.writeFile(bytes);
          await file.sync();
        } finally { await file.close(); }
        await fs.rename(temp, path);
        published = true;
        // Publication already happened. Do not falsely report that the old generation remains
        // visible if directory fsync cannot provide a full power-loss durability guarantee.
        return { status: 'committed', snapshot, directorySync: await syncDirectory() };
      } finally {
        if (!published) await fs.rm(temp, { force: true }).catch(() => undefined);
      }
    });
    const tail = operation.then(() => undefined, () => undefined);
    pendingCommits.set(path, tail);
    try { return await operation; }
    finally { if (pendingCommits.get(path) === tail) pendingCommits.delete(path); }
  }

  return { read, commit };
}
