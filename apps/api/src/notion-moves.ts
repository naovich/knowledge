import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { StructureNode } from './course-structure.ts';
import { syncDirectory } from './durable.ts';
import { ApiError } from './model.ts';
import { readNotionName, type Notion } from './notions.ts';

/**
 * E1-US07 — move a notion to another section of its course, or to a section of another course or domain.
 *
 * A notion's own file and three other stores key it by its place (links, source attachments, personal notes); the
 * reading mark is keyed by course. They live in separate snapshot files, so there is no single atomic rename. Instead
 * the move is journaled: the intent is fsynced first, then each step runs idempotently, and the journal is removed
 * last. A pending journal is replayed on startup, before any other move, and before any request it affects. Until the
 * replay succeeds, those requests (reads and writes) fail with a retryable 503, so nothing can land on, or be read
 * from, a half-rebound key; unrelated routes stay usable. Tags associate the notion ID only and follow it, but a move
 * is refused while one of its tags is scoped to a course or domain that the destination is outside of. Revision
 * history and recall evidence are matched by notion ID, so they follow the notion too. A manual postponement is
 * specific to the course plan it was set in and is not carried over.
 *
 * Scope: one API process per data directory, as for every file-backed store (see apps/api/README.md). The gate and
 * the journal are local to that process and directory. With KNOWLEDGE_STORAGE_DRIVER=postgres only domains, courses
 * and a few learner settings move to PostgreSQL; structures, notions, links, attachments, notes and this journal stay
 * in the data directory, so the same single-process rule applies and several API processes sharing a database are not
 * supported. No HTTP route deletes a section, chapter, module, course or domain, and structure moves keep section IDs,
 * so no other write can invalidate a pending journal. A future delete route must pass `admit`/`gate.exclusive` first.
 */
export type Place = { domainId: string; courseId: string; sectionId: string };
export type NotionMoveJournal = {
  schemaVersion: 2; notionId: string; from: Place; to: Place; name?: string; expectedRevision: number;
};
type Ref = Place & { notionId: string };
export type NotionMoveDeps = {
  sections(domainId: string, courseId: string): Promise<StructureNode[]>;
  notions: {
    get(domainId: string, courseId: string, sectionId: string, id: string): Promise<Notion>;
    list(domainId: string, courseId: string, sectionId: string): Promise<Notion[]>;
    relocate(from: Place, id: string, to: Place,
      options: { expectedRevision?: number; name?: string; recover?: boolean }): Promise<Notion>;
  };
  links: { rebindNotion(from: Ref, to: Place): Promise<number> };
  attachments: { rebindNotion(from: { kind: 'notion'; id: string; domainId: string; courseId: string; sectionId: string },
    to: Place): Promise<number> };
  notes: { rebindNotion(from: Ref, to: Place): Promise<number> };
  /** Optional so that unit fixtures without these stores keep working; the API always provides them. */
  reading?: { rebindCourse(from: { courseId: string; notionId: string }, toCourseId: string): Promise<number> };
  tags?: { notionTagsOutside(notionId: string, to: Place): Promise<{ label: string }[]> };
};

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nameKey = (name: string) => name.normalize('NFC').trim().toLocaleLowerCase('fr');
const samePlace = (a: Place, b: Place) => a.domainId === b.domainId && a.courseId === b.courseId && a.sectionId === b.sectionId;
const invalid = () => new ApiError(400, 'INVALID_NOTION_MOVE',
  'Choisis une section de destination, renseigne la révision connue et confirme le déplacement après prévisualisation.');
const badDestination = () => new ApiError(400, 'INVALID_NOTION_DESTINATION', 'Choisis une autre section comme destination.');
const unfinished = () => new ApiError(503, 'NOTION_MOVE_UNFINISHED',
  'Un déplacement précédent n’a pas pu être finalisé. Rien n’est perdu : réessaie dans un instant.');

const moveKeys = ['destinationId', 'destinationCourseId', 'destinationDomainId', 'expectedRevision', 'name', 'confirm'];
export function readNotionMove(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => !moveKeys.includes(key)) ||
    !uuid(input.destinationId) || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 ||
    input.confirm !== true || (input.destinationCourseId !== undefined && !uuid(input.destinationCourseId)) ||
    (input.destinationDomainId !== undefined && (!uuid(input.destinationDomainId) || input.destinationCourseId === undefined)))
    throw invalid();
  return { destinationId: input.destinationId, expectedRevision: Number(input.expectedRevision),
    ...(input.destinationCourseId === undefined ? {} : { destinationCourseId: input.destinationCourseId as string }),
    ...(input.destinationDomainId === undefined ? {} : { destinationDomainId: input.destinationDomainId as string }),
    ...(input.name === undefined ? {} : { name: readNotionName(input.name) }) };
}

const isPlace = (value: unknown): value is Place =>
  record(value) && uuid(value.domainId) && uuid(value.courseId) && uuid(value.sectionId) && Object.keys(value).length === 3;
/** Accepts the current journal and the same-course journal written before cross-course moves (schema 1). */
function readJournalValue(value: unknown): NotionMoveJournal | null {
  if (!record(value) || !uuid(value.notionId) || !Number.isSafeInteger(value.expectedRevision) ||
    (value.name !== undefined && typeof value.name !== 'string')) return null;
  const name = value.name === undefined ? {} : { name: value.name as string };
  if (value.schemaVersion === 1 && uuid(value.domainId) && uuid(value.courseId) && uuid(value.fromSectionId) &&
    uuid(value.toSectionId) && value.fromSectionId !== value.toSectionId) {
    const course = { domainId: value.domainId, courseId: value.courseId };
    return { schemaVersion: 2, notionId: value.notionId, expectedRevision: Number(value.expectedRevision), ...name,
      from: { ...course, sectionId: value.fromSectionId }, to: { ...course, sectionId: value.toSectionId } };
  }
  if (value.schemaVersion === 2 && isPlace(value.from) && isPlace(value.to) && !samePlace(value.from, value.to))
    return { schemaVersion: 2, notionId: value.notionId, expectedRevision: Number(value.expectedRevision), ...name,
      from: value.from, to: value.to };
  return null;
}

/**
 * Shared/exclusive gate: notion-scoped writes share it, a move holds it alone so no write can land on the old
 * section key between the notion relocation and the rebinding of its links, attachments and notes.
 */
export function makeWriteGate() {
  let shared = 0, closed: Promise<void> | null = null;
  const drained: (() => void)[] = [];
  return {
    /** Resolves once no move runs; call the returned release exactly once. */
    async enterShared(): Promise<() => void> {
      while (closed) await closed;
      shared++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--shared === 0) for (const resolve of drained.splice(0)) resolve();
      };
    },
    async exclusive<T>(run: () => Promise<T>): Promise<T> {
      while (closed) await closed;
      let release = () => {};
      closed = new Promise(resolve => { release = resolve; });
      try {
        if (shared) await new Promise<void>(resolve => drained.push(resolve));
        return await run();
      } finally { closed = null; release(); }
    },
  };
}

/** Notion-scoped API path: `/api/domains/:d/courses/:c/sections/:s/notions[/…]`. */
const notionPath = /^\/api\/domains\/([^/?]+)\/courses\/([^/?]+)\/sections\/[^/?]+\/notions(?:\/|$)/u;
const linkPath = /\/notions\/[^/?]+\/(?:links|link-candidates)(?:\/|$)/u;
const attachmentPath = /^\/api\/source-attachments(?:[/?]|$)/u;

function activityScope(url:string){
  const [path,query]=url.split('?',2);
  if(path!=='/api/local-activity'||!query)return null;
  const params=new URLSearchParams(query),domainId=params.get('domainId'),courseId=params.get('courseId');
  return domainId&&courseId?{domainId,courseId}:null;
}

/** Requests that read or write data keyed by a notion's section: they pass the move gate, reads included. */
export function isSectionKeyedRequest(url: string) {
  const path = url.split('?', 1)[0]!;
  return notionPath.test(path) || attachmentPath.test(path) || activityScope(url)!==null;
}

/**
 * Whether a request touches data that an unfinished move may still hold under a stale key. Links and attachments can
 * point across courses, so all their requests are affected; other notion requests only within the move's origin and
 * destination courses. When the journal cannot be read, every section-keyed request is affected. Other routes never are.
 */
export function isAffectedByPendingMove(pending: NotionMoveJournal | 'unknown' | null, url: string) {
  if (!pending) return false;
  const path = url.split('?', 1)[0]!;
  if (attachmentPath.test(path) || (notionPath.test(path) && linkPath.test(path))) return true;
  const touches = (domainId: string, courseId: string) => pending === 'unknown' ||
    [pending.from, pending.to].some(place => place.domainId === domainId && place.courseId === courseId);
  const activity=activityScope(url);
  if(activity)return touches(activity.domainId,activity.courseId);
  const match = notionPath.exec(path);
  if (!match) return false;
  return touches(match[1]!, match[2]!);
}

const unreadableJournal = () => new ApiError(503, 'NOTION_MOVE_UNFINISHED',
  'Un déplacement de notion interrompu ne peut pas être vérifié : son journal est illisible et reste conservé tel quel. ' +
  'Les notions, liens et rattachements restent indisponibles jusqu’à sa vérification ; le reste de l’application fonctionne.');

export async function makeNotionMoves(dataDir: string, deps: NotionMoveDeps) {
  const root = await realpath(dataDir);
  const directory = join(root, 'notion-moves');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier privé pour le journal des déplacements de notions.');
  const journalPath = join(directory, 'pending.json');
  // Directories rewritten by the steps: recorded before the journal that would replay them is removed.
  const stepDirectories = ['notions', 'notion-links', 'source-attachments', 'learning-notes', 'reading-marks'].map(name => join(root, name));
  const gate = makeWriteGate();

  /** Reads the journal. An unexpected file is never removed or rewritten: it is reported as unreadable instead. */
  async function readJournal(): Promise<NotionMoveJournal | null> {
    try {
      const file = await open(journalPath, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = await file.stat();
        if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 16 * 1024) throw unreadableJournal();
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        const journal = readJournalValue(value);
        if (!journal) throw unreadableJournal();
        return journal;
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return null;
      throw unreadableJournal();
    }
  }
  const onDisk = async (): Promise<NotionMoveJournal | 'unknown' | null> => await readJournal().catch(() => 'unknown' as const);
  /** What the journal on disk blocks; reloaded after each exclusive section of the gate. */
  let pending = await onDisk();

  async function writeJournal(journal: NotionMoveJournal) {
    const temp = join(directory, '.pending-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(journal)); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, journalPath);
      await syncDirectory(directory);
    } finally { await rm(temp, { force: true }); }
  }

  async function removeJournal() {
    for (const path of stepDirectories) {
      try { await syncDirectory(path); }
      catch (error) { if (!(record(error) && error.code === 'ENOENT')) throw error; }
    }
    await rm(journalPath, { force: true });
    await syncDirectory(directory);
  }

  /** True only if the stores prove the notion never left its origin, so neither relocation nor rebinding ran. */
  async function untouched(journal: NotionMoveJournal) {
    try {
      const [origin, destination] = await Promise.all([journal.from, journal.to]
        .map(place => deps.notions.list(place.domainId, place.courseId, place.sectionId)));
      return origin!.some(notion => notion.id === journal.notionId) && !destination!.some(notion => notion.id === journal.notionId);
    } catch { return false; }
  }

  async function rebind(journal: NotionMoveJournal) {
    const from = { ...journal.from, notionId: journal.notionId };
    const links = await deps.links.rebindNotion(from, journal.to);
    const attachments = await deps.attachments.rebindNotion({ kind: 'notion', id: journal.notionId, ...journal.from }, journal.to);
    const notes = await deps.notes.rebindNotion(from, journal.to);
    if (journal.from.courseId === journal.to.courseId || !deps.reading) return { links, attachments, notes };
    const reading = await deps.reading.rebindCourse({ courseId: journal.from.courseId, notionId: journal.notionId }, journal.to.courseId);
    return { links, attachments, notes, reading };
  }

  /**
   * Replays a pending journal. It is dropped only once the move completes, or when the notion store refuses the
   * replay (4xx) and the stores prove nothing moved. Otherwise it is kept and a retryable 503 is thrown.
   */
  async function recoverLocked() {
    const journal = await readJournal();
    if (!journal) return null;
    try {
      await deps.notions.relocate(journal.from, journal.notionId, journal.to,
        { recover: true, ...(journal.name === undefined ? {} : { name: journal.name }) });
    } catch (error) {
      if (error instanceof ApiError && error.status < 500 && await untouched(journal)) {
        console.error('Knowledge : un déplacement de notion jamais commencé a été abandonné ; la notion reste à sa place.');
        await removeJournal();
        return null;
      }
      throw unfinished();
    }
    let rebound;
    try { rebound = await rebind(journal); }
    catch { throw unfinished(); }
    await removeJournal();
    return rebound;
  }

  /** Runs under the exclusive gate, then reloads what is still pending from disk (the only source of truth). */
  async function locked<T>(run: () => Promise<T>) {
    return await gate.exclusive(async () => {
      try { return await run(); }
      finally { pending = await onDisk(); }
    });
  }

  return {
    gate,
    recover: () => locked(recoverLocked),
    /**
     * Admits a section-keyed request. Waits only for a move that is already running, then, if an unfinished move
     * affects the request, replays the journal once. Returns the shared release, or throws a retryable 503.
     */
    async admit(url: string): Promise<() => void> {
      for (let attempt = 0; ; attempt++) {
        const release = await gate.enterShared();
        if (!isAffectedByPendingMove(pending, url)) return release;
        release();
        if (pending === 'unknown') throw unreadableJournal();
        if (attempt > 0) throw unfinished();
        await locked(recoverLocked);
      }
    },
    async move(domainId: string, courseId: string, fromSectionId: string, notionId: string, input: unknown) {
      const command = readNotionMove(input);
      const from: Place = { domainId, courseId, sectionId: fromSectionId };
      const toDomainId = command.destinationDomainId ?? domainId, toCourseId = command.destinationCourseId ?? courseId;
      return await locked(async () => {
        await recoverLocked();
        const nodes = await deps.sections(domainId, courseId);
        if (!nodes.some(node => node.kind === 'section' && node.id === fromSectionId))
          throw new ApiError(404, 'SECTION_NOT_FOUND', 'Cette section n’existe pas dans ce cours.');
        let targetNodes = nodes;
        if (toDomainId !== domainId || toCourseId !== courseId) {
          try { targetNodes = await deps.sections(toDomainId, toCourseId); }
          catch (error) {
            if (error instanceof ApiError && error.status === 404) throw badDestination();
            throw error;
          }
        }
        const destination = targetNodes.find(node => node.id === command.destinationId);
        const to: Place = { domainId: toDomainId, courseId: toCourseId, sectionId: command.destinationId };
        if (!destination || destination.kind !== 'section' || samePlace(from, to)) throw badDestination();
        const notion = await deps.notions.get(domainId, courseId, fromSectionId, notionId);
        if (notion.revision !== command.expectedRevision)
          throw new ApiError(409, 'NOTION_MOVE_CHANGED', 'Cette notion a changé. Vérifie de nouveau le déplacement avant de confirmer.');
        const name = command.name ?? notion.name;
        if ((await deps.notions.list(toDomainId, toCourseId, destination.id)).some(other => nameKey(other.name) === nameKey(name)))
          throw new ApiError(409, 'NOTION_MOVE_DUPLICATE', 'Une notion porte déjà ce nom dans la section de destination. Choisis un nom distinct.');
        const stranded = to.courseId === courseId && to.domainId === domainId ? [] : await deps.tags?.notionTagsOutside(notionId, to) ?? [];
        if (stranded.length)
          throw new ApiError(409, 'NOTION_MOVE_TAG_SCOPE', 'Ces tags sont propres à l’ancien emplacement et ne peuvent pas suivre la notion : ' +
            stranded.map(tag => '« ' + tag.label + ' »').join(', ') + '. Retire-les de la notion avant de la déplacer.');
        const journal: NotionMoveJournal = { schemaVersion: 2, notionId, from, to,
          expectedRevision: command.expectedRevision, ...(command.name === undefined ? {} : { name: command.name }) };
        await writeJournal(journal);
        let moved: Notion;
        try {
          moved = await deps.notions.relocate(from, notionId, to,
            { expectedRevision: command.expectedRevision, ...(command.name === undefined ? {} : { name: command.name }) });
        } catch (error) {
          // A refusal is returned as is only if the stores prove nothing moved; otherwise the journal stays.
          if (error instanceof ApiError && error.status < 500 && await untouched(journal)) {
            await removeJournal();
            throw error;
          }
          throw unfinished();
        }
        let rebound;
        try { rebound = await rebind(journal); }
        catch { throw unfinished(); }
        await removeJournal();
        return { notion: moved, fromSectionId, from, to, rebound };
      });
    },
  };
}

export type NotionMoves = Awaited<ReturnType<typeof makeNotionMoves>>;
