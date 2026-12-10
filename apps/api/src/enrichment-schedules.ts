import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { readFraming, readTarget, type AdditionOrigin, type EnrichmentTarget, type Framing } from './enrichments.ts';
import { ApiError } from './model.ts';

/**
 * E8-US03: regular enrichment. A schedule repeats a framed search on a notion, a course or a domain every day, week
 * or month. The API runs due schedules itself while it is up; what they find lands as proposed additions, never
 * integrated without the learner.
 */
export const frequencies = ['daily', 'weekly', 'monthly'] as const;
export type Frequency = typeof frequencies[number];
export type Schedule = {
  id: string; revision: number; target: EnrichmentTarget; framing: Framing; frequency: Frequency; active: boolean;
  nextRunAt: string; lastRun?: { at: string; added: number; error?: string };
  createdAt: string; updatedAt: string;
};
export const maxSchedules = 50;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const unreadable = () => new ApiError(422, 'SCHEDULES_UNREADABLE', 'Les enrichissements programmés sont illisibles. Rien n’a été modifié.');
const notFound = () => new ApiError(404, 'SCHEDULE_NOT_FOUND', 'Cet enrichissement programmé n’existe plus.');
const stale = () => new ApiError(409, 'STALE_SCHEDULE', 'Cet enrichissement programmé a changé. Recharge-le avant de reprendre.');
const date = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const writes = new Map<string, Promise<void>>();

/** The next run after `from`: a day, a week, or a calendar month later. */
export function nextRun(from: Date, frequency: Frequency) {
  const next = new Date(from);
  if (frequency === 'daily') next.setUTCDate(next.getUTCDate() + 1);
  else if (frequency === 'weekly') next.setUTCDate(next.getUTCDate() + 7);
  else {
    // A calendar month later, on the last day when the month is shorter (31 January, then 28 February).
    const day = next.getUTCDate();
    next.setUTCDate(1); next.setUTCMonth(next.getUTCMonth() + 1);
    next.setUTCDate(Math.min(day, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
  }
  return next;
}

export function readSchedule(value: unknown): Schedule {
  if (!record(value)) throw unreadable();
  const target = readTarget(value.target);
  if (typeof value.id !== 'string' || !uuid.test(value.id) || !Number.isSafeInteger(value.revision) || (value.revision as number) < 1 || !target ||
    !frequencies.includes(value.frequency as Frequency) || typeof value.active !== 'boolean' || !date(value.nextRunAt) || !date(value.createdAt) || !date(value.updatedAt))
    throw unreadable();
  let framing: Framing;
  try { framing = readFraming(value.framing); } catch { throw unreadable(); }
  let lastRun: Schedule['lastRun'];
  if (value.lastRun !== undefined) {
    const l = value.lastRun;
    if (!record(l) || !date(l.at) || !Number.isSafeInteger(l.added) || (l.added as number) < 0 || (l.error !== undefined && (typeof l.error !== 'string' || l.error.length > 300))) throw unreadable();
    lastRun = { at: l.at as string, added: l.added as number, ...(l.error !== undefined ? { error: l.error as string } : {}) };
  }
  return { id: value.id, revision: value.revision as number, target, framing, frequency: value.frequency as Frequency, active: value.active,
    nextRunAt: value.nextRunAt as string, ...(lastRun ? { lastRun } : {}), createdAt: value.createdAt as string, updatedAt: value.updatedAt as string };
}

export async function makeScheduleStore(dataDir: string) {
  const dir = join(await realpath(dataDir), 'enrichments');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) throw unreadable();
  const path = join(dir, 'schedules.json');
  async function list(): Promise<Schedule[]> {
    try {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 1024 * 1024 || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) throw unreadable();
        const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile()));
        if (!Array.isArray(value) || value.length > maxSchedules) throw unreadable();
        return value.map(readSchedule);
      } finally { await handle.close(); }
    } catch (error) { if (record(error) && error.code === 'ENOENT') return []; throw unreadable(); }
  }
  async function write(next: Schedule[]) {
    const temp = join(dir, '.schedules-' + randomUUID());
    try {
      const handle = await open(temp, 'wx', 0o600);
      try { await handle.writeFile(JSON.stringify(next)); await handle.sync(); } finally { await handle.close(); }
      await rename(temp, path);
    } finally { await rm(temp, { force: true }); }
  }
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const pending = (writes.get(path) ?? Promise.resolve()).then(task);
    const tail = pending.then(() => {}, () => {}); writes.set(path, tail);
    return pending.finally(() => { if (writes.get(path) === tail) writes.delete(path); });
  }
  return {
    list,
    add: (schedule: Schedule) => serial(async () => {
      const current = await list();
      if (current.length >= maxSchedules) throw new ApiError(409, 'SCHEDULES_FULL', 'Tu as déjà ' + maxSchedules + ' enrichissements programmés. Supprimes-en un d’abord.');
      await write([...current, readSchedule(schedule)]);
      return schedule;
    }),
    /** Applies a change checked against the stored revision; `null` removes the schedule. */
    change: (id: string, expectedRevision: number | null, change: (item: Schedule) => Partial<Schedule> | null) => serial(async () => {
      const current = await list();
      const index = current.findIndex(item => item.id === id);
      if (index < 0) throw notFound();
      const item = current[index]!;
      if (expectedRevision !== null && item.revision !== expectedRevision) throw stale();
      const patch = change(item);
      if (patch === null) { await write(current.filter((_, at) => at !== index)); return null; }
      const next = readSchedule({ ...item, ...patch, revision: item.revision + 1, updatedAt: new Date().toISOString() });
      await write(current.map((entry, at) => at === index ? next : entry));
      return next;
    }),
  };
}
export type ScheduleStore = Awaited<ReturnType<typeof makeScheduleStore>>;

type Run = (target: EnrichmentTarget, framing: Framing, origin: AdditionOrigin, signal: AbortSignal) => Promise<{ added: unknown[] }>;
const route = '/api/enrichments/schedules';
const itemRoute = /^\/api\/enrichments\/schedules\/([a-f0-9-]{36})$/u;
const runRoute = /^\/api\/enrichments\/schedules\/([a-f0-9-]{36})\/run$/u;

export function makeEnrichmentSchedules(store: ScheduleStore, options: {
  run?: Run; readBody: (req: IncomingMessage) => Promise<Buffer>; now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());
  let ticking = false;

  async function json(req: IncomingMessage) {
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande au format JSON.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await options.readBody(req))); }
    catch (error) { if (error instanceof ApiError) throw error; body = null; }
    if (!record(body)) throw new ApiError(400, 'INVALID_SCHEDULE', 'La demande d’enrichissement programmé est invalide.');
    return body;
  }

  /** Runs one schedule now and records the outcome; the next run is counted from now. */
  async function execute(schedule: Schedule, signal: AbortSignal) {
    if (!options.run) throw new ApiError(503, 'RESEARCH_UNAVAILABLE', 'La recherche externe (S4) n’est pas activée sur ce serveur.');
    const at = now();
    let added = 0, error: string | undefined, retrySoon = false;
    try { added = (await options.run(schedule.target, schedule.framing, 'scheduled', signal)).added.length; }
    catch (cause) {
      error = (cause instanceof ApiError ? cause.message : 'La recherche n’a pas abouti.').slice(0, 300);
      // A busy, unavailable or timed-out search, or a server shutting down, is tried again within the hour.
      retrySoon = signal.aborted || (cause instanceof ApiError && [429, 502, 503, 504].includes(cause.status));
    }
    if (signal.aborted) return null;
    // The stored schedule decides the next run: its frequency may have changed during the search.
    return await store.change(schedule.id, null, item => ({
      nextRunAt: (retrySoon ? new Date(at.getTime() + 60 * 60_000) : nextRun(at, item.frequency)).toISOString(),
      lastRun: { at: at.toISOString(), added, ...(error ? { error } : {}) },
    }));
  }

  /** Runs every active schedule that is due, one after the other. Overlapping ticks are skipped. */
  async function tick(signal: AbortSignal = new AbortController().signal) {
    if (ticking || !options.run) return 0;
    ticking = true;
    let ran = 0;
    try {
      for (const { id } of await store.list()) {
        if (signal.aborted) break;
        // Read again: a previous run may have taken long enough for this one to be paused, changed or removed.
        const schedule = (await store.list()).find(item => item.id === id);
        if (!schedule || !schedule.active || Date.parse(schedule.nextRunAt) > now().getTime()) continue;
        try { await execute(schedule, signal); ran++; } catch { /* removed meanwhile: the next tick reads the list again */ }
      }
    } finally { ticking = false; }
    return ran;
  }

  function scope(url: URL, all: Schedule[]) {
    const p = url.searchParams, keys = [...p.keys()].sort().join(',');
    const id = (name: string) => { const value = p.get(name); if (!value || !uuid.test(value)) throw new ApiError(400, 'INVALID_SCHEDULE_SCOPE', 'Choisis une notion, un cours ou un domaine.'); return value; };
    if (keys === 'courseId,domainId,notionId,sectionId') { const notionId = id('notionId'); return all.filter(item => item.target.kind === 'notion' && item.target.notionId === notionId); }
    if (keys === 'courseId,domainId') { const courseId = id('courseId'); id('domainId'); return all.filter(item => item.target.kind !== 'domain' && item.target.courseId === courseId); }
    if (keys === 'domainId') { const domainId = id('domainId'); return all.filter(item => item.target.domainId === domainId); }
    throw new ApiError(400, 'INVALID_SCHEDULE_SCOPE', 'Choisis une notion, un cours ou un domaine.');
  }

  const handler = async (req: IncomingMessage, res?: ServerResponse): Promise<unknown> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!url.pathname.startsWith(route)) return null;
    if (url.pathname === route && req.method === 'GET') return { schedules: scope(url, await store.list()) };
    if (url.pathname === route && req.method === 'POST') {
      const body = await json(req);
      const target = readTarget(body.target), frequency = frequencies.find(item => item === body.frequency);
      if (!target || !frequency || Object.keys(body).length !== 3) throw new ApiError(400, 'INVALID_SCHEDULE', 'Choisis un contenu, un cadrage et une fréquence (quotidienne, hebdomadaire ou mensuelle).');
      const framing = readFraming(body.framing, true);
      const at = now(), stamp = at.toISOString();
      return { schedule: await store.add({ id: randomUUID(), revision: 1, target, framing, frequency, active: true,
        nextRunAt: nextRun(at, frequency).toISOString(), createdAt: stamp, updatedAt: stamp }) };
    }
    const item = itemRoute.exec(url.pathname);
    if (item && req.method === 'PATCH') {
      const body = await json(req);
      const frequency = body.frequency === undefined ? undefined : frequencies.find(value => value === body.frequency);
      if (!Number.isSafeInteger(body.expectedRevision) || (body.active !== undefined && typeof body.active !== 'boolean') || (body.frequency !== undefined && !frequency) ||
        Object.keys(body).some(key => !['expectedRevision', 'active', 'frequency'].includes(key)) || Object.keys(body).length < 2)
        throw new ApiError(400, 'INVALID_SCHEDULE', 'Choisis une fréquence ou active, mets en pause le programme.');
      return { schedule: await store.change(item[1]!, body.expectedRevision as number, current => ({
        ...(body.active !== undefined ? { active: body.active as boolean } : {}),
        ...(frequency ? { frequency, nextRunAt: nextRun(now(), frequency).toISOString() } : {}),
        // Resuming a paused schedule waits a full period rather than running at once.
        ...(body.active === true && !current.active && !frequency ? { nextRunAt: nextRun(now(), current.frequency).toISOString() } : {}),
      })) };
    }
    if (item && req.method === 'DELETE') {
      const raw = url.searchParams.get('expectedRevision') ?? '', revision = Number(raw);
      if (!/^\d{1,15}$/u.test(raw) || [...url.searchParams.keys()].join() !== 'expectedRevision') throw new ApiError(400, 'INVALID_SCHEDULE', 'La suppression doit indiquer la révision vue.');
      await store.change(item[1]!, revision, () => null);
      return { deleted: item[1] };
    }
    const run = runRoute.exec(url.pathname);
    if (run && req.method === 'POST') {
      const body = await json(req);
      if (!Number.isSafeInteger(body.expectedRevision) || Object.keys(body).length !== 1) throw new ApiError(400, 'INVALID_SCHEDULE', 'La demande est invalide.');
      const schedule = (await store.list()).find(entry => entry.id === run[1]);
      if (!schedule) throw notFound();
      if (schedule.revision !== body.expectedRevision) throw stale();
      const controller = new AbortController(), abort = () => controller.abort();
      res?.once('close', abort);
      try { return { schedule: await execute(schedule, controller.signal) }; }
      finally { res?.removeListener('close', abort); }
    }
    return null;
  };
  return Object.assign(handler, { tick, enabled: !!options.run });
}
