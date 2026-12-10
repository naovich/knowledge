import { constants, openAsBlob } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

import { ApiError, imageMime, isLegacyWord, isMediaKind, isStoredWebUrl, mediaKind, mediaMime, type Source, wordMime } from './model.ts';
import { isPrepared } from './prepared-schema.ts';

export const sourceIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const versionPattern = /^[a-f0-9]{64}$/;
const metadataLimit = 32 * 1024;
const preparedLimit = 36 * 1024 * 1024; // Includes JSON encoding overhead and projected block text.
const originalName = (source: Source) => source.kind === 'text' ? 'original.txt' : source.kind === 'docx' ? (isLegacyWord(source.filename) ? 'original.doc' : 'original.docx') : source.kind === 'image' ? 'original.image' : source.kind === 'web' ? 'original.url' : isMediaKind(source.kind) ? 'original.media' : 'original.pdf';
const missing = () => new ApiError(404, 'SOURCE_NOT_FOUND', 'Cette source n’existe pas.');
const corrupt = () => new ApiError(422, 'SOURCE_UNREADABLE', 'Les données locales de cette source sont illisibles.');
const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
type Metadata = Omit<Source, 'prepared'>;
type Index = Metadata & { preparedVersion: string | null };

const record = (value: unknown) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
function validateMetadata(input: unknown, id: string): Metadata {
  if (!record(input)) throw corrupt();
  const entry = input as Partial<Source>;
  const { filename, context, status, createdAt, error, kind, title } = entry;
  if (entry.id !== id || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
    typeof filename !== 'string' || typeof context !== 'string' || !status ||
    !['ready', 'partial', 'empty', 'error'].includes(status) || (error !== undefined && typeof error !== 'string') ||
    (kind !== undefined && kind !== 'pdf' && kind !== 'text' && kind !== 'docx' && kind !== 'image' && kind !== 'web' && !isMediaKind(kind)) || (kind==='image'&&!imageMime(filename)) || (kind === 'web' && !isStoredWebUrl(filename)) || (isMediaKind(kind) && mediaKind(filename) !== kind) || (title !== undefined && typeof title !== 'string'))
    throw corrupt();
  return {
    id, filename, context, status, createdAt, ...(error !== undefined ? { error } : {}),
    ...(kind !== undefined ? { kind } : {}), ...(title !== undefined ? { title } : {}),
  };
}
async function readJson(path: string, limit: number): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw corrupt();
    return JSON.parse(await file.readFile('utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw corrupt();
    throw error;
  } finally {
    await file.close();
  }
}
async function atomicJson(dest: string, filename: string, json: string) {
  const temp = join(dest, '.source-' + randomUUID());
  try {
    await writeFile(temp, json, { flag: 'wx', mode: 0o600 });
    await rename(temp, join(dest, filename));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
function preparedFile(version: string) {
  return 'prepared-' + version + '.json';
}
async function persist(dest: string, source: Source) {
  const { prepared, ...rest } = source;
  const content = prepared === null ? null : JSON.stringify(prepared);
  if (content !== null && Buffer.byteLength(content) > preparedLimit) throw corrupt();
  const preparedVersion = content === null ? null : createHash('sha256').update(content).digest('hex');
  const index = JSON.stringify({ ...rest, preparedVersion });
  if (Buffer.byteLength(index) > metadataLimit) throw corrupt();
  if (content !== null && preparedVersion) await atomicJson(dest, preparedFile(preparedVersion), content);
  // Only publish the new metadata after its payload is complete. Readers who
  // saw the preceding index can finish from that generation.
  await atomicJson(dest, 'metadata.json', index);
  return source;
}

export async function makeSourceStore(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const dir = await lstat(root);
  if (!dir.isDirectory() || (dir.mode & 0o077) !== 0)
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');

  function sourceDir(id: string) {
    if (!sourceIdPattern.test(id)) throw missing();
    return join(root, id);
  }
  async function index(id: string): Promise<Index> {
    let value: unknown;
    try {
      value = await readJson(join(sourceDir(id), 'metadata.json'), metadataLimit);
    } catch (error) {
      if (isMissing(error)) {
        // Distinguish an unknown identifier from a known directory with absent metadata.
        try { await lstat(sourceDir(id)); }
        catch (directoryError) { if (isMissing(directoryError)) throw missing(); throw directoryError; }
        throw corrupt();
      }
      throw error;
    }
    const meta = validateMetadata(value, id);
    const { preparedVersion } = value as Partial<Index>;
    if (preparedVersion !== null && (typeof preparedVersion !== 'string' || !versionPattern.test(preparedVersion))) throw corrupt();
    return { ...meta, preparedVersion };
  }

  // Upgrade once before accepting reads, skipping ill-formed legacy records.
  // Never read prepared payloads in the list route; they may be large.
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !sourceIdPattern.test(entry.name)) continue;
    const dest = sourceDir(entry.name);
    const legacy = join(dest, 'source.json');
    let first: Index | undefined;
    try { first = await index(entry.name); } catch { /* An absent index is expected for old sources. */ }
    if (!first) {
      let hasIndex: boolean;
      try { await lstat(join(dest, 'metadata.json')); hasIndex = true; }
      catch (error) { if (!isMissing(error)) continue; hasIndex = false; }
      if (hasIndex) continue; // An existing but corrupt index does not fall back to stale legacy data.
      try {
        const value = await readJson(legacy, preparedLimit + metadataLimit);
        const meta = validateMetadata(value, entry.name);
        const { prepared } = value as Partial<Source>;
        if (prepared !== null && !isPrepared(prepared)) throw corrupt();
        await persist(dest, { ...meta, prepared });
        first = await index(entry.name);
      } catch {
        continue; // Leave the original and legacy file untouched; list reports this entry unavailable.
      }
    }
    // Previous generations may still be read while the API is running. On
    // startup, before this single-instance pilot listens, remove older versions.
    try {
      await rm(legacy, { force: true });
      const keep = first.preparedVersion ? preparedFile(first.preparedVersion) : null;
      for (const name of await readdir(dest)) {
        if (name !== keep && /^prepared-[a-f0-9]{64}\.json$/.test(name)) await rm(join(dest, name), { force: true });
      }
    } catch { /* Old generation retention is preferable to making the source unavailable. */ }
  }

  async function metadata(id: string): Promise<Source> {
    const { preparedVersion: _version, ...meta } = await index(id);
    return { ...meta, prepared: null };
  }

  async function getVersioned(id: string): Promise<{ source: Source; preparedVersion: string | null }> {
    const { preparedVersion, ...meta } = await index(id);
    if (preparedVersion === null) return { source: { ...meta, prepared: null }, preparedVersion };
    try {
      const value = await readJson(join(sourceDir(id), preparedFile(preparedVersion)), preparedLimit);
      if (!isPrepared(value)) throw corrupt();
      return { source: { ...meta, prepared: value }, preparedVersion };
    } catch (error) {
      if (isMissing(error)) throw corrupt();
      throw error;
    }
  }

  return {
    metadata,
    async preparedSnapshot(id: string) {
      const { preparedVersion, ...meta } = await index(id);
      if (preparedVersion === null || (meta.status !== 'ready' && meta.status !== 'partial')) throw missing();
      try {
        const value = await readJson(join(sourceDir(id), preparedFile(preparedVersion)), preparedLimit);
        if (!isPrepared(value)) throw corrupt();
        return { source: meta, prepared: value, preparedVersion };
      } catch (error) {
        if (isMissing(error)) throw corrupt();
        throw error;
      }
    },
    async preparedReferences(id: string, blockIds: readonly string[]) {
      const { preparedVersion, ...meta } = await index(id);
      if (preparedVersion === null || (meta.status !== 'ready' && meta.status !== 'partial')) throw missing();
      try {
        const value = await readJson(join(sourceDir(id), preparedFile(preparedVersion)), preparedLimit);
        if (!isPrepared(value)) throw corrupt();
        const requested = new Set(blockIds);
        const blocks = (value.blocks ?? []).filter(candidate => requested.has(candidate.blockId));
        return { source: meta, blocks, preparedVersion };
      } catch (error) {
        if (isMissing(error)) throw corrupt();
        throw error;
      }
    },
    getVersioned,
    async get(id: string): Promise<Source> { return (await getVersioned(id)).source; },
    async list() {
      const dirs = await readdir(root, { withFileTypes: true });
      const sources: Source[] = [];
      let unavailableCount = 0;
      for (const dir of dirs) {
        if (!dir.isDirectory() || !sourceIdPattern.test(dir.name)) continue;
        try { sources.push(await metadata(dir.name)); }
        catch { unavailableCount++; }
      }
      sources.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      return { sources, ...(unavailableCount ? { unavailableCount } : {}) };
    },
    async create(filename: string, context: string, bytes: Uint8Array, description: Pick<Source, 'kind' | 'title'> = {}): Promise<Source> {
      const source: Source = {
        id: randomUUID(), filename, context, ...description, createdAt: new Date().toISOString(),
        status: 'error', prepared: null,
        error: description.kind === 'text'
          ? 'Le texte est conservé. La préparation n’a pas abouti ; tu peux la relancer.'
          : description.kind === 'web'
          ? 'L’adresse de la page est conservée. La préparation n’a pas abouti ; tu peux la relancer.'
          : 'Le fichier est conservé. La préparation n’a pas abouti ; tu peux la relancer.',
      };
      const temp = await mkdtemp(join(root, '.source-'));
      try {
        await writeFile(join(temp, originalName(source)), bytes, { flag: 'wx', mode: 0o600 });
        await persist(temp, source);
        await rename(temp, sourceDir(source.id));
      } catch (error) {
        await rm(temp, { recursive: true, force: true });
        throw error;
      }
      return source;
    },
    save(source: Source) {
      return persist(sourceDir(source.id), source);
    },
    blob(source: Source) {
      return openAsBlob(join(sourceDir(source.id), originalName(source)), { type: isMediaKind(source.kind) ? mediaMime(source.filename)! : source.kind === 'docx' ? wordMime(source.filename) : source.kind==='image'?imageMime(source.filename)!:'application/pdf' });
    },
    async readText(source: Source) {
      if (source.kind !== 'text') throw corrupt();
      const file = await open(join(sourceDir(source.id), originalName(source)), constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 512 * 1024) throw corrupt();
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.readFile());
      } finally {
        await file.close();
      }
    },
    file(source: Source) {
      return open(join(sourceDir(source.id), originalName(source)), constants.O_RDONLY | constants.O_NOFOLLOW);
    },
  };
}

export type SourceStore = Awaited<ReturnType<typeof makeSourceStore>>;
