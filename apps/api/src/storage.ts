import { constants, openAsBlob } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { ApiError, type Source } from './model.ts';

export const sourceIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const originalName = (source: Source) => source.kind === 'text' ? 'original.txt' : 'original.pdf';
const missing = () => new ApiError(404, 'SOURCE_NOT_FOUND', 'Ce PDF n’existe pas.');
const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

export async function makeSourceStore(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const dir = await lstat(root);
  if (!dir.isDirectory() || (dir.mode & 0o077) !== 0)
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');

  function sourceDir(id: string) {
    if (!sourceIdPattern.test(id)) throw missing();
    return join(root, id);
  }

  async function get(id: string): Promise<Source> {
    try {
      return JSON.parse(await readFile(join(sourceDir(id), 'source.json'), 'utf8')) as Source;
    } catch (error) {
      if (isMissing(error)) throw missing();
      throw error;
    }
  }

  return {
    get,
    async list() {
      const dirs = await readdir(root, { withFileTypes: true });
      const sources = await Promise.all(dirs.filter(d => d.isDirectory() && sourceIdPattern.test(d.name)).map(d => get(d.name)));
      return sources.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    },
    async create(filename: string, context: string, bytes: Uint8Array, description: Pick<Source, 'kind' | 'title'> = {}): Promise<Source> {
      const source: Source = {
        id: randomUUID(), filename, context, ...description, createdAt: new Date().toISOString(),
        status: 'error', prepared: null, error: 'Le PDF est conservé. La préparation n’a pas abouti ; tu peux la relancer.',
      };
      const temp = await mkdtemp(join(root, '.source-'));
      try {
        await writeFile(join(temp, originalName(source)), bytes, { flag: 'wx', mode: 0o600 });
        await writeFile(join(temp, 'source.json'), JSON.stringify(source), { flag: 'wx', mode: 0o600 });
        await rename(temp, sourceDir(source.id));
      } catch (error) {
        await rm(temp, { recursive: true, force: true });
        throw error;
      }
      return source;
    },
    async save(source: Source) {
      const dest = sourceDir(source.id);
      const temp = join(dest, '.source-' + randomUUID());
      try {
        await writeFile(temp, JSON.stringify(source), { flag: 'wx', mode: 0o600 });
        await rename(temp, join(dest, 'source.json'));
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
      return source;
    },
    blob(id: string) {
      return openAsBlob(join(sourceDir(id), 'original.pdf'), { type: 'application/pdf' });
    },
    readText(source: Source) {
      return readFile(join(sourceDir(source.id), 'original.txt'), 'utf8');
    },
    file(source: Source) {
      return open(join(sourceDir(source.id), originalName(source)), constants.O_RDONLY | constants.O_NOFOLLOW);
    },
  };
}

export type SourceStore = Awaited<ReturnType<typeof makeSourceStore>>;
