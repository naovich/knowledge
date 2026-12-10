import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { syncDirectory } from './durable.ts';
import { ApiError } from './model.ts';

export const courseLevels = ['beginner', 'intermediate', 'advanced', 'expert'] as const;
export type CourseLevel = typeof courseLevels[number];
export type Course = {
  id: string;
  domainId: string;
  name: string;
  level: CourseLevel;
  description: string;
  goal: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
};

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const missing = () => new ApiError(404, 'DOMAIN_NOT_FOUND', 'Ce domaine n’existe pas.');
const courseMissing = () => new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
const stale = () => new ApiError(409, 'STALE_REVISION', 'Ce cours a changé. Recharge-le avant de reprendre la modification.');
const duplicate = () => new ApiError(409, 'DUPLICATE_COURSE', 'Un cours porte déjà ce nom dans ce domaine.');
const required = () => new ApiError(400, 'COURSE_NAME_REQUIRED', 'Renseigne un nom pour ce cours.');
const invalid = (message: string) => new ApiError(400, 'INVALID_COURSE_FIELDS', message);
const oversize = () => new ApiError(413, 'COURSE_BODY_TOO_LARGE', 'Les informations du cours dépassent la taille maximale.');
const limit = 64 * 1024;
const writes = new Map<string, Promise<void>>();
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isMissing = (error: unknown) => isRecord(error) && error.code === 'ENOENT';
const isLevel = (value: unknown): value is CourseLevel =>
  typeof value === 'string' && courseLevels.some(level => level === value);
export const courseNameKey = (name: string) => name.normalize('NFC').trim().toLocaleLowerCase('fr');

function field(value: unknown, key: 'name' | 'description' | 'goal') {
  if (typeof value !== 'string') throw invalid('Le nom, la description et l’objectif doivent être du texte.');
  const result = value.normalize('NFC').trim();
  if (key === 'name' && !result) throw required();
  if (result.length > (key === 'name' ? 160 : 4000) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result) ||
    (key === 'name' && /[\r\n\t]/u.test(result)))
    throw invalid('Le nom doit tenir sur une ligne (160 caractères). La description et l’objectif sont limités à 4 000 caractères chacun.');
  return result;
}

export function readCourseFields(input: unknown) {
  if (!isRecord(input) || Object.keys(input).some(key => !['name', 'level', 'description', 'goal'].includes(key)))
    throw invalid('Les informations du cours ne correspondent pas aux champs autorisés.');
  if (input.name === undefined) throw required();
  const name = field(input.name, 'name');
  if (!isLevel(input.level))
    throw new ApiError(400, 'COURSE_LEVEL_REQUIRED', 'Choisis un niveau cible : débutant, intermédiaire, avancé ou expert.');
  return {
    name, level: input.level,
    description: input.description === undefined ? '' : field(input.description, 'description'),
    goal: input.goal === undefined ? '' : field(input.goal, 'goal'),
  };
}

export function readCoursePatch(input: unknown) {
  if (!isRecord(input) || Object.keys(input).some(key => !['name', 'level', 'description', 'goal', 'expectedRevision'].includes(key)))
    throw invalid('Les informations du cours ne correspondent pas aux champs autorisés.');
  const fields: Partial<Pick<Course, 'name' | 'level' | 'description' | 'goal'>> = {};
  for (const key of ['name', 'description', 'goal'] as const) {
    if (Object.hasOwn(input, key)) fields[key] = field(input[key], key);
  }
  if (Object.hasOwn(input, 'level')) {
    if (!isLevel(input.level))
      throw new ApiError(400, 'COURSE_LEVEL_REQUIRED', 'Choisis un niveau cible : débutant, intermédiaire, avancé ou expert.');
    fields.level = input.level;
  }
  if (!Object.keys(fields).length || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1)
    throw invalid('Une révision connue et au moins un champ à enregistrer sont nécessaires.');
  return { fields, expectedRevision: input.expectedRevision };
}

function isCourse(value: unknown, domainId: string): value is Omit<Course, 'revision'> & { revision?: number } {
  return isRecord(value) && typeof value.id === 'string' && idPattern.test(value.id) &&
    value.domainId === domainId && typeof value.name === 'string' && Boolean(value.name.trim()) &&
    isLevel(value.level) && typeof value.description === 'string' && typeof value.goal === 'string' &&
    typeof value.createdAt === 'string' && typeof value.updatedAt === 'string' &&
    (value.revision === undefined || (Number.isSafeInteger(value.revision) && Number(value.revision) >= 1));
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

/** requireDomain resolves with the existing domain (e.g. domains.get) or throws DOMAIN_NOT_FOUND. */
export async function makeCourseStore(dataDir: string, requireDomain: (domainId: string) => Promise<unknown>) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'courses');
  await ensurePrivateDir(dir);

  async function requireScope(domainId: string) {
    if (!idPattern.test(domainId)) throw missing();
    await requireDomain(domainId);
    return join(dir, domainId + '.json');
  }

  async function read(snapshot: string, domainId: string): Promise<Course[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier des cours Knowledge doit être privé.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.courses) ||
          !value.courses.every(course => isCourse(course, domainId)) ||
          new Set(value.courses.map(course => course.id)).size !== value.courses.length ||
          new Set(value.courses.map(course => courseNameKey(course.name))).size !== value.courses.length)
          throw new Error('Le fichier des cours Knowledge est invalide.');
        return value.courses.map(course => ({ ...course, revision: course.revision ?? 1 }));
      } finally {
        await file.close();
      }
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }

  async function persist(snapshot: string, courses: Course[]) {
    const temp = join(dir, '.courses-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify({ schemaVersion: 1, courses }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, snapshot);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function write<T>(domainId: string, mutate: (courses: Course[]) => { value: T; changed: boolean }): Promise<T> {
    const snapshot = await requireScope(domainId);
    // Compare revisions and replace the snapshot in the same slot of this API process's queue.
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const courses = await read(snapshot, domainId);
      const { value, changed } = mutate(courses);
      if (changed) await persist(snapshot, courses);
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; }
    finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  function find(courses: Course[], id: string) {
    const index = idPattern.test(id) ? courses.findIndex(course => course.id === id) : -1;
    const course = courses[index];
    if (!course) throw courseMissing();
    return { course, index };
  }

  return {
    /**
     * E1-US07: moves a course to another domain, keeping its ID. The destination snapshot is written and synced before
     * the origin loses the course; with `recover`, a course already at the destination is only removed from the origin.
     */
    async relocate(fromDomainId: string, id: string, toDomainId: string, options: { expectedRevision?: number; name?: string; recover?: boolean }) {
      if (fromDomainId === toDomainId) throw invalid('Choisis un autre domaine comme destination.');
      const source = await requireScope(fromDomainId), target = await requireScope(toDomainId);
      const keys = [source, target].sort();
      const pending = Promise.all(keys.map(key => writes.get(key) ?? Promise.resolve())).then(async () => {
        const origin = await read(source, fromDomainId), destination = await read(target, toDomainId);
        const already = destination.find(course => course.id === id);
        const index = idPattern.test(id) ? origin.findIndex(course => course.id === id) : -1;
        if (already && options.recover) {
          if (index >= 0) { origin.splice(index, 1); await persist(source, origin); }
          return already;
        }
        const course = origin[index];
        if (!course || already) throw courseMissing();
        if (!options.recover && course.revision !== options.expectedRevision) throw stale();
        const name = options.name ?? course.name;
        if (destination.some(other => courseNameKey(other.name) === courseNameKey(name))) throw duplicate();
        const moved: Course = { ...course, domainId: toDomainId, name, revision: course.revision + 1, updatedAt: new Date().toISOString() };
        destination.unshift(moved);
        await persist(target, destination);
        await syncDirectory(dir);
        origin.splice(index, 1);
        await persist(source, origin);
        return moved;
      });
      const tail = pending.then(() => undefined, () => undefined);
      for (const key of keys) writes.set(key, tail);
      try { return await pending; }
      finally { for (const key of keys) if (writes.get(key) === tail) writes.delete(key); }
    },
    async list(domainId: string) {
      return await read(await requireScope(domainId), domainId);
    },
    async get(domainId: string, id: string) {
      return find(await read(await requireScope(domainId), domainId), id).course;
    },
    async create(domainId: string, input: unknown) {
      return await write(domainId, courses => {
        const courseInput = readCourseFields(input);
        if (courses.some(course => courseNameKey(course.name) === courseNameKey(courseInput.name))) throw duplicate();
        const now = new Date().toISOString();
        const value: Course = { id: randomUUID(), domainId, ...courseInput, createdAt: now, updatedAt: now, revision: 1 };
        courses.unshift(value);
        return { value, changed: true };
      });
    },
    async update(domainId: string, id: string, input: unknown) {
      const { fields, expectedRevision } = readCoursePatch(input);
      return await write(domainId, courses => {
        const { course, index } = find(courses, id);
        if (course.revision !== expectedRevision) throw stale();
        const name = fields.name;
        if (name !== undefined && courses.some(other => other.id !== id && courseNameKey(other.name) === courseNameKey(name)))
          throw duplicate();
        const next = { ...course, ...fields };
        if (course.name === next.name && course.level === next.level &&
          course.description === next.description && course.goal === next.goal)
          return { value: course, changed: false };
        const value = { ...next, revision: course.revision + 1, updatedAt: new Date().toISOString() };
        courses[index] = value;
        return { value, changed: true };
      });
    },
    /**
     * E1-US08: after its domain was deleted, drops the domain's courses snapshot so that no orphan snapshot remains
     * (the PostgreSQL migration preflight refuses those). The domain no longer exists, so its scope is not checked.
     */
    async forgetDomain(domainId: string) {
      if (!idPattern.test(domainId)) throw missing();
      const snapshot = join(dir, domainId + '.json');
      const pending = (writes.get(snapshot) ?? Promise.resolve()).then(() => rm(snapshot, { force: true }));
      const tail = pending.then(() => undefined, () => undefined);
      writes.set(snapshot, tail);
      try { await pending; }
      finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
    },
    /** E1-US08: removes the course from its domain; its structure and notions become unreachable. */
    async remove(domainId: string, id: string, expectedRevision: number) {
      return await write(domainId, courses => {
        const { course, index } = find(courses, id);
        if (course.revision !== expectedRevision) throw stale();
        courses.splice(index, 1);
        return { value: course, changed: true };
      });
    },
  };
}

export type CourseStore = {
  list(domainId: string): Promise<Course[]>;
  get(domainId: string, id: string): Promise<Course>;
  create(domainId: string, input: unknown): Promise<Course>;
  update(domainId: string, id: string, input: unknown): Promise<Course>;
  /** E1-US08: removes the course after a revision check; callers hold the move gate exclusively. */
  remove(domainId: string, id: string, expectedRevision: number): Promise<Course>;
  /** E1-US08: file store only, drops the courses snapshot of a deleted domain. */
  forgetDomain?(domainId: string): Promise<void>;
  /** E1-US07: moves a course to another domain (see the file store). */
  relocate?(fromDomainId: string, id: string, toDomainId: string,
    options: { expectedRevision?: number; name?: string; recover?: boolean }): Promise<Course>;
};

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations du cours au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw oversize();

  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => {
      req.off('data', add);
      req.off('end', finish);
      req.off('error', abort);
      req.off('aborted', abort);
    };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        req.pause();
        clean();
        reject(oversize());
      } else {
        chunks.push(chunk);
      }
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert du cours a été interrompu.')); };
    req.on('end', finish);
    req.on('error', abort);
    req.on('aborted', abort);
    req.on('data', add);
  });

  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
  } catch {
    throw invalid('Les informations du cours ne sont pas un JSON valide.');
  }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store' });
  res.end(buffer);
}

/** Mount after the shared loopback Origin/Host check and let the API's error handler serialize ApiError. */
export async function handleCourseRequest(req: IncomingMessage, res: ServerResponse, courses: CourseStore): Promise<boolean> {
  const [, domainId, courseId] = /^\/api\/domains\/([a-f0-9-]+)\/courses(?:\/([a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId) return false;
  if (!courseId && req.method === 'GET') {
    reply(res, 200, { courses: await courses.list(domainId) });
    return true;
  }
  if (!courseId && req.method === 'POST') {
    reply(res, 201, { course: await courses.create(domainId, await json(req)) });
    return true;
  }
  if (courseId && req.method === 'GET') {
    reply(res, 200, { course: await courses.get(domainId, courseId) });
    return true;
  }
  if (courseId && req.method === 'PATCH') {
    reply(res, 200, { course: await courses.update(domainId, courseId, await json(req)) });
    return true;
  }
  return false;
}
