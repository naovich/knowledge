import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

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
};

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const missing = () => new ApiError(404, 'DOMAIN_NOT_FOUND', 'Ce domaine n’existe pas.');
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
const nameKey = (name: string) => name.normalize('NFC').trim().toLocaleLowerCase('fr');

function field(value: unknown, key: 'name' | 'description' | 'goal') {
  if (typeof value !== 'string') throw invalid('Le nom, la description et l’objectif doivent être du texte.');
  const result = value.normalize('NFC').trim();
  if (key === 'name' && !result) throw required();
  if (result.length > (key === 'name' ? 160 : 4000) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result) ||
    (key === 'name' && /[\r\n\t]/u.test(result)))
    throw invalid('Le nom doit tenir sur une ligne (160 caractères). La description et l’objectif sont limités à 4 000 caractères chacun.');
  return result;
}

function readCourse(input: unknown) {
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

function isCourse(value: unknown, domainId: string): value is Course {
  return isRecord(value) && typeof value.id === 'string' && idPattern.test(value.id) &&
    value.domainId === domainId && typeof value.name === 'string' && Boolean(value.name.trim()) &&
    isLevel(value.level) && typeof value.description === 'string' && typeof value.goal === 'string' &&
    typeof value.createdAt === 'string' && typeof value.updatedAt === 'string';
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
          new Set(value.courses.map(course => nameKey(course.name))).size !== value.courses.length)
          throw new Error('Le fichier des cours Knowledge est invalide.');
        return value.courses;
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

  return {
    async list(domainId: string) {
      return await read(await requireScope(domainId), domainId);
    },
    async create(domainId: string, input: unknown) {
      const snapshot = await requireScope(domainId);
      const courseInput = readCourse(input);
      // The local pilot is a single API process. Stores in that process share a queue per domain.
      const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
        const courses = await read(snapshot, domainId);
        if (courses.some(course => nameKey(course.name) === nameKey(courseInput.name)))
          throw new ApiError(409, 'DUPLICATE_COURSE', 'Un cours porte déjà ce nom dans ce domaine.');
        const now = new Date().toISOString();
        const course: Course = { id: randomUUID(), domainId, ...courseInput, createdAt: now, updatedAt: now };
        await persist(snapshot, [course, ...courses]);
        return course;
      });
      const tail = pending.then(() => undefined, () => undefined);
      writes.set(snapshot, tail);
      try {
        return await pending;
      } finally {
        if (writes.get(snapshot) === tail) writes.delete(snapshot);
      }
    },
  };
}

export type CourseStore = Awaited<ReturnType<typeof makeCourseStore>>;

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
  const id = /^\/api\/domains\/([a-f0-9-]+)\/courses$/.exec(req.url ?? '')?.[1];
  if (!id) return false;
  if (req.method === 'GET') {
    reply(res, 200, { courses: await courses.list(id) });
    return true;
  }
  if (req.method === 'POST') {
    reply(res, 201, { course: await courses.create(id, await json(req)) });
    return true;
  }
  return false;
}
