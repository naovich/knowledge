import { lstat, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { makeCourseStore, type CourseStore } from './courses.ts';
import { makeDomainStore, type DomainStore } from './domains.ts';

export type PersistenceConfig =
  | { driver?: 'file' }
  | { driver: 'postgres'; connectionString: string };

export type KnowledgePersistence = {
  domains: DomainStore;
  courses: CourseStore;
  close(): Promise<void>;
};

export function persistenceConfigFromEnv(env: Record<string, string | undefined>): PersistenceConfig {
  const driver = env.KNOWLEDGE_STORAGE_DRIVER;
  const connectionString = env.KNOWLEDGE_POSTGRES_URL;
  if (driver === undefined || driver === 'file') {
    if (connectionString !== undefined)
      throw new Error('KNOWLEDGE_POSTGRES_URL exige KNOWLEDGE_STORAGE_DRIVER=postgres.');
    return { driver: 'file' };
  }
  if (driver !== 'postgres') throw new Error('KNOWLEDGE_STORAGE_DRIVER doit valoir file ou postgres.');
  if (!connectionString) throw new Error('KNOWLEDGE_POSTGRES_URL est obligatoire avec le pilote postgres.');
  return { driver, connectionString };
}

export async function assertPersistenceDirectory(dataDir: string, config: PersistenceConfig) {
  const marker = join(dataDir, '.knowledge-postgres');
  const existing = await lstat(marker).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (config.driver !== 'postgres') {
    if (existing) throw new Error('Ce dossier est réservé au pilote PostgreSQL.');
    return;
  }
  if (existing?.isDirectory() && !existing.isSymbolicLink()) return;
  if (existing) throw new Error('Marqueur du pilote PostgreSQL invalide.');
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  if ((await readdir(dataDir)).length !== 0)
    throw new Error('Le pilote PostgreSQL exige un nouveau dossier de données vide. Aucune migration automatique.');
}

async function markPostgresDirectory(dataDir: string) {
  const marker = join(dataDir, '.knowledge-postgres');
  const existing = await lstat(marker).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (existing?.isDirectory() && !existing.isSymbolicLink()) return;
  if (existing) throw new Error('Marqueur du pilote PostgreSQL invalide.');
  if ((await readdir(dataDir)).length !== 0)
    throw new Error('Le dossier de données a changé pendant le démarrage PostgreSQL. Démarrage refusé.');
  let created = false;
  try {
    await mkdir(marker, { mode: 0o700 });
    created = true;
  } catch (error) {
    // A concurrent PostgreSQL startup may have committed the same marker.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const raced = await lstat(marker);
    if (!raced.isDirectory() || raced.isSymbolicLink())
      throw new Error('Marqueur du pilote PostgreSQL invalide.');
  }
  if (created) {
    const entries = await readdir(dataDir);
    if (entries.length !== 1 || entries[0] !== '.knowledge-postgres') {
      // Keep the marker: another writer touched the directory concurrently,
      // so silently allowing either driver on the next startup would be unsafe.
      throw new Error('Le dossier de données a changé pendant le démarrage PostgreSQL. Démarrage refusé.');
    }
  }
}

export async function makeKnowledgePersistence(dataDir: string, config: PersistenceConfig = {}): Promise<KnowledgePersistence> {
  await assertPersistenceDirectory(dataDir, config);
  if (config.driver === 'postgres') {
    const { makePostgresStores } = await import('./postgres.ts');
    const persistence = await makePostgresStores(config.connectionString);
    try {
      await markPostgresDirectory(dataDir);
      return persistence;
    } catch (error) {
      await persistence.close();
      throw error;
    }
  }
  const domains = await makeDomainStore(dataDir);
  const courses = await makeCourseStore(dataDir, domains.get);
  // Refuse a file startup that raced with a PostgreSQL startup after the
  // initial check. Existing file data is left untouched for manual recovery.
  await assertPersistenceDirectory(dataDir, config);
  return { domains, courses, close: async () => {} };
}
