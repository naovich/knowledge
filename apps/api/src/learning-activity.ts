import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { historyWindow } from './history-window.ts';
import { ApiError } from './model.ts';

export type ReadingTarget =
  | { kind: 'course'; domainId: string; courseId: string }
  | { kind: 'notion'; domainId: string; courseId: string; sectionId: string; notionId: string };
export type ReadingEvent = { id: string; kind: 'reading'; target: ReadingTarget; title: string; occurredAt: string };
type ResolveTarget = (target: ReadingTarget) => Promise<{ name: string }>;

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message: string) => new ApiError(400, 'INVALID_READING_ACTIVITY', message);
const oversize = () => new ApiError(413, 'ACTIVITY_BODY_TOO_LARGE', 'Les informations de lecture dépassent la taille maximale.');
const limit = 4096;
const writes = new Map<string, Promise<void>>();

function readTarget(input: unknown): ReadingTarget {
  if (record(input) && uuid(input.domainId) && uuid(input.courseId)) {
    const { domainId, courseId } = input;
    if (input.kind === 'course' && Object.keys(input).every(k => ['kind', 'domainId', 'courseId'].includes(k)))
      return { kind: 'course', domainId, courseId };
    if (input.kind === 'notion' && uuid(input.sectionId) && uuid(input.notionId) &&
      Object.keys(input).every(k => ['kind', 'domainId', 'courseId', 'sectionId', 'notionId'].includes(k)))
      return { kind: 'notion', domainId, courseId, sectionId: input.sectionId, notionId: input.notionId };
  }
  throw invalid('Choisis le cours ou la notion effectivement marqué comme lu.');
}

const stableId = (target: ReadingTarget) => target.kind + ':' + (target.kind === 'course' ? target.courseId : target.notionId);

function decodeEvent(value: unknown): value is ReadingEvent {
  if (!record(value) || value.kind !== 'reading' || typeof value.title !== 'string' || value.title.length === 0 ||
    typeof value.occurredAt !== 'string' || !Number.isFinite(Date.parse(value.occurredAt)))
    return false;
  try { return value.id === stableId(readTarget(value.target)); }
  catch { return false; }
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

/** The local API records activity only as the result of an explicit POST. Reads never write events. */
export async function makeLearningActivityStore(dataDir: string, resolveTarget: ResolveTarget) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'learning-activity');
  await ensurePrivateDir(dir);
  const snapshot = join(dir, 'reading.json');

  async function load(snapshotLimit?:number): Promise<ReadingEvent[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier d’activité de lecture doit être privé.');
        if(snapshotLimit!==undefined&&stat.size>snapshotLimit)throw new Error('L’historique de lecture dépasse la limite de lecture.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.events) || !value.events.every(decodeEvent) ||
          new Set(value.events.map(event => event.id)).size !== value.events.length)
          throw new Error('L’historique de lecture Knowledge est invalide.');
        return value.events;
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function save(events: ReadingEvent[]) {
    const temp = join(dir, '.activity-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ schemaVersion: 1, events })); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, snapshot);
    } finally { await rm(temp, { force: true }); }
  }

  return {
    resolveTarget,
    async history(count:number) {
      const recent=historyWindow<ReadingEvent>(count);
      // The old read/write API is unchanged; this overview has its own IO bound.
      for(const event of await load(16*1024*1024))recent.add(event);
      return {events:recent.values,partial:false};
    },
    async list(count = 50) {
      if (!Number.isInteger(count) || count < 1 || count > 100)
        throw invalid('Demande de 1 à 100 événements de lecture.');
      return (await load()).slice(0, count);
    },
    // Use this only after checking the live scope. Unlike the public recent list,
    // a known item's explicit mark may predate the newest 100 events.
    async findExact(target: ReadingTarget) {
      return (await load()).find(({target: previous}) =>
        previous.domainId === target.domainId && previous.courseId === target.courseId &&
        (target.kind === 'course' ? previous.kind === 'course' :
          previous.kind === 'notion' && previous.sectionId === target.sectionId && previous.notionId === target.notionId)
      );
    },
    async record(input: unknown) {
      if (!record(input) || Object.keys(input).some(k => k !== 'target'))
        throw invalid('Seul le contenu explicitement marqué comme lu peut être envoyé.');
      const target = readTarget(input.target);
      const id = stableId(target);
      // The private pilot serves one process per data directory. Validate the full context
      // before considering idempotency, so an unrelated path cannot retrieve an existing event.
      const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
        const { name: title } = await resolveTarget(target);
        const events = await load();
        const previous = events.find(event => event.id === id);
        if (previous) return { event: previous, created: false };
        const event: ReadingEvent = { id, kind: 'reading', target, title, occurredAt: new Date().toISOString() };
        await save([event, ...events]);
        return { event, created: true };
      });
      const tail = pending.then(() => undefined, () => undefined);
      writes.set(snapshot, tail);
      try { return await pending; }
      finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
    },
  };
}

export type LearningActivityStore = Awaited<ReturnType<typeof makeLearningActivityStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le contexte de lecture au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw oversize();
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => { req.off('data', add); req.off('end', finish); req.off('error', abort); req.off('aborted', abort); };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) { req.pause(); clean(); reject(oversize()); }
      else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert du contexte de lecture a été interrompu.')); };
    req.on('end', finish); req.on('error', abort); req.on('aborted', abort); req.on('data', add);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw invalid('Le contexte de lecture n’est pas un JSON valide.'); }
}

function reply(res: ServerResponse, status: number, data: unknown) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store' });
  res.end(body);
}

/** Mount after the shared loopback Origin/Host check. */
export async function handleLearningActivityRequest(
  req: IncomingMessage, res: ServerResponse, store: LearningActivityStore,
): Promise<boolean> {
  const target = req.url ?? '';
  const separator = target.indexOf('?');
  const path = separator < 0 ? target : target.slice(0, separator);
  const query = separator < 0 ? undefined : target.slice(separator + 1);
  if (path !== '/api/learning-activity') return false;
  if (req.method === 'GET') {
    const params = new URLSearchParams(query);
    const limits = params.getAll('limit');
    if ([...params.keys()].some(k => k !== 'limit') || limits.length > 1 ||
      (limits[0] !== undefined && !/^[1-9]\d{0,2}$/.test(limits[0])))
      throw invalid('Demande de 1 à 100 événements de lecture avec le paramètre limit.');
    reply(res, 200, { events: await store.list(limits[0] === undefined ? 50 : Number(limits[0])) });
    return true;
  }
  if (req.method === 'POST' && query === undefined) {
    const { event, created } = await store.record(await json(req));
    reply(res, created ? 201 : 200, { event });
    return true;
  }
  return false;
}
