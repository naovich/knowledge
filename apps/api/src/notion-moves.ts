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
 * supported. Structure moves keep section IDs, and every delete route (E1-US08) runs under `gate.exclusive` after
 * replaying the journal, so no other write can invalidate a pending journal.
 */
export type Place = { domainId: string; courseId: string; sectionId: string };
export type NotionMoveJournal = {
  schemaVersion: 2; kind?: 'notion'; notionId: string; from: Place; to: Place; name?: string; expectedRevision: number;
};
type CoursePlace = { domainId: string; courseId: string };
/**
 * A module, chapter or section moved to another course with its descendants. The IDs of the moved structure nodes,
 * sections and notions are recorded when the move is confirmed, so a replay rebinds exactly what was moved.
 */
export type StructureMoveJournal = {
  schemaVersion: 2; kind: 'structure'; nodeId: string; from: CoursePlace; to: CoursePlace & { parentId: string };
  name?: string; expectedRevision: number; nodes: string[]; sections: string[]; notions: { sectionId: string; notionId: string }[];
};
/** A course moved to another domain, with everything it holds (IDs recorded when the move is confirmed). */
export type CourseMoveJournal = {
  schemaVersion: 2; kind: 'course'; courseId: string; from: CoursePlace; to: CoursePlace; name?: string; expectedRevision: number;
  nodes: string[]; sections: string[]; notions: { sectionId: string; notionId: string }[];
};
export type MoveJournal = NotionMoveJournal | StructureMoveJournal | CourseMoveJournal;
type Ref = Place & { notionId: string };
export type NotionMoveDeps = {
  sections(domainId: string, courseId: string): Promise<StructureNode[]>;
  notions: {
    get(domainId: string, courseId: string, sectionId: string, id: string): Promise<Notion>;
    list(domainId: string, courseId: string, sectionId: string): Promise<Notion[]>;
    relocate(from: Place, id: string, to: Place,
      options: { expectedRevision?: number; name?: string; recover?: boolean }): Promise<Notion>;
    /** E1-US08: optional so that move-only fixtures keep working; the API always provides it. */
    remove?(domainId: string, courseId: string, sectionId: string, id: string, expectedRevision: number): Promise<Notion>;
  };
  links: { rebindNotion(from: Ref, to: Place): Promise<number> };
  attachments: { rebindNotion(from: { kind: 'notion'; id: string; domainId: string; courseId: string; sectionId: string },
    to: Place): Promise<number> };
  notes: {
    rebindNotion(from: Ref, to: Place): Promise<number>;
    rebindScope?(from: CoursePlace & { sectionId?: string }, to: CoursePlace & { sectionId?: string }): Promise<number>;
  };
  /** E1-US08: cleanup of records keyed by deleted elements; optional for move-only fixtures. */
  cleanup?: {
    links?: { dropNotions(notionIds: readonly string[]): Promise<number> };
    attachments?: { dropTargets(ids: readonly string[]): Promise<number> };
    tags?: { dropRemoved(removed: { targetIds: readonly string[]; courseIds?: readonly string[]; domainIds?: readonly string[] }): Promise<unknown> };
  };
  /** E1-US08: parent deletions (structure item, course, domain); optional for move-only fixtures. */
  library?: {
    domains: { get(id: string): Promise<{ id: string; name: string; revision: number }>;
      remove(id: string, expectedRevision: number): Promise<{ id: string; name: string }> };
    courses: { list(domainId: string): Promise<{ id: string; name: string; revision: number }[]>;
      remove(domainId: string, id: string, expectedRevision: number): Promise<{ id: string; name: string }>;
      forgetDomain?(domainId: string): Promise<void> };
    structure: { list(domainId: string, courseId: string): Promise<StructureNode[]>;
      snapshot(domainId: string, courseId: string): Promise<{ nodes: StructureNode[]; structureRevision: number }>;
      removeSubtree(domainId: string, courseId: string, nodeId: string, expectedStructureRevision: number):
        Promise<{ node: StructureNode; removed: StructureNode[]; structureRevision: number }> };
  };
  /** Structure moves to another course; optional so that notion-only fixtures keep working. */
  structure?: {
    relocateSubtree(from: CoursePlace, nodeId: string, to: CoursePlace & { parentId: string },
      options: { expectedStructureRevision?: number; name?: string; recover?: boolean }): Promise<unknown>;
    snapshot(domainId: string, courseId: string): Promise<{ nodes: StructureNode[]; structureRevision: number }>;
  };
  courses?: {
    get(domainId: string, id: string): Promise<{ id: string; name: string; revision: number }>;
    relocate?(fromDomainId: string, id: string, toDomainId: string,
      options: { expectedRevision?: number; name?: string; recover?: boolean }): Promise<unknown>;
  };
  courseFiles?: { relocateCourse(fromDomainId: string, courseId: string, toDomainId: string): Promise<number> };
  courseTags?: { relocateCourseScope(courseId: string, fromDomainId: string, toDomainId: string): Promise<number> };
  sectionFiles?: { relocateSection(from: CoursePlace, sectionId: string, to: CoursePlace): Promise<number> };
  structureAttachments?: { relocateTargets(ids: readonly string[], from: CoursePlace, to: CoursePlace): Promise<number> };
  /** Optional so that unit fixtures without these stores keep working; the API always provides them. */
  reading?: { rebindCourse(from: { courseId: string; notionId: string }, toCourseId: string): Promise<number> };
  tags?: {
    notionTagsOutside(notionId: string, to: Place): Promise<{ label: string }[]>;
    tagsOutside?(targets: readonly ({ kind: 'course'; id: string; domainId: string } |
      { kind: 'module' | 'chapter' | 'section'; id: string } & CoursePlace |
      { kind: 'notion'; id: string } & Place)[]): Promise<{ label: string; scope: { kind: string; courseId?: string } }[]>;
  };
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

const deleteInvalid = () => new ApiError(400, 'INVALID_DELETE', 'Renseigne la révision connue et confirme la suppression.');
const deleteChanged = () => new ApiError(409, 'DELETE_SCOPE_CHANGED',
  'Le contenu à supprimer a changé depuis la vérification. Vérifie-le de nouveau avant de confirmer.');
const revisionOf = (value: unknown, min: number) => Number.isSafeInteger(value) && Number(value) >= min ? Number(value) : null;
/**
 * E1-US08: every deletion carries what the confirmation showed: the element's revision, plus the structure revision
 * of a course and the course IDs of a domain, so that content added meanwhile is never removed unseen.
 */
export function readDelete(input: unknown, kind: 'structure' | 'course' | 'domain') {
  const keys = kind === 'structure' ? ['nodeId', 'expectedStructureRevision', 'confirm']
    : kind === 'course' ? ['expectedRevision', 'expectedStructureRevision', 'confirm'] : ['expectedRevision', 'expectedCourseIds', 'confirm'];
  if (!record(input) || Object.keys(input).some(name => !keys.includes(name)) || keys.some(name => !(name in input)) ||
    input.confirm !== true) throw deleteInvalid();
  const structureRevision = kind === 'domain' ? 0 : revisionOf(input.expectedStructureRevision, 0);
  const revision = kind === 'structure' ? 0 : revisionOf(input.expectedRevision, 1);
  const courseIds = kind === 'domain' ? input.expectedCourseIds : [];
  if (structureRevision === null || revision === null || (kind === 'structure' && !uuid(input.nodeId)) ||
    !Array.isArray(courseIds) || courseIds.length > 5000 || !courseIds.every(uuid)) throw deleteInvalid();
  return { revision, structureRevision, nodeId: kind === 'structure' ? input.nodeId as string : '', courseIds: courseIds as string[] };
}

/** E1-US08: a deletion is sent only after the user confirmed it, with the revision they saw. */
export function readNotionDelete(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => key !== 'expectedRevision' && key !== 'confirm') ||
    !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 || input.confirm !== true)
    throw new ApiError(400, 'INVALID_NOTION_DELETE', 'Renseigne la révision connue de la notion et confirme la suppression.');
  return { expectedRevision: Number(input.expectedRevision) };
}

const isPlace = (value: unknown): value is Place =>
  record(value) && uuid(value.domainId) && uuid(value.courseId) && uuid(value.sectionId) && Object.keys(value).length === 3;
const isCourse = (value: unknown): value is CoursePlace => record(value) && uuid(value.domainId) && uuid(value.courseId);
const idList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 5000 && value.every(uuid);
function readStructureJournal(value: Record<string, unknown>): StructureMoveJournal | null {
  if (!uuid(value.nodeId) || !Number.isSafeInteger(value.expectedRevision) || (value.name !== undefined && typeof value.name !== 'string') ||
    !isCourse(value.from) || Object.keys(value.from).length !== 2 || !isCourse(value.to) || !record(value.to) || !uuid((value.to as Record<string, unknown>).parentId) ||
    Object.keys(value.to).length !== 3 || (value.from.domainId === value.to.domainId && value.from.courseId === value.to.courseId) ||
    !idList(value.nodes) || !idList(value.sections) || !Array.isArray(value.notions) || value.notions.length > 20000 ||
    !value.notions.every(item => record(item) && uuid(item.sectionId) && uuid(item.notionId) && Object.keys(item).length === 2))
    return null;
  return { schemaVersion: 2, kind: 'structure', nodeId: value.nodeId, expectedRevision: Number(value.expectedRevision),
    from: { domainId: value.from.domainId, courseId: value.from.courseId },
    to: { domainId: value.to.domainId, courseId: value.to.courseId, parentId: (value.to as Record<string, unknown>).parentId as string },
    ...(value.name === undefined ? {} : { name: value.name as string }), nodes: value.nodes, sections: value.sections,
    notions: (value.notions as { sectionId: string; notionId: string }[]).map(({ sectionId, notionId }) => ({ sectionId, notionId })) };
}
/** Accepts the current journals and the same-course journal written before cross-course moves (schema 1). */
function readCourseJournal(value: Record<string, unknown>): CourseMoveJournal | null {
  if (!uuid(value.courseId) || !Number.isSafeInteger(value.expectedRevision) || (value.name !== undefined && typeof value.name !== 'string') ||
    !isCourse(value.from) || !isCourse(value.to) || Object.keys(value.from).length !== 2 || Object.keys(value.to).length !== 2 ||
    value.from.courseId !== value.courseId || value.to.courseId !== value.courseId || value.from.domainId === value.to.domainId ||
    !idList(value.nodes) || !idList(value.sections) || !Array.isArray(value.notions) || value.notions.length > 20000 ||
    !value.notions.every(item => record(item) && uuid(item.sectionId) && uuid(item.notionId) && Object.keys(item).length === 2))
    return null;
  return { schemaVersion: 2, kind: 'course', courseId: value.courseId, expectedRevision: Number(value.expectedRevision),
    from: { domainId: value.from.domainId, courseId: value.courseId }, to: { domainId: value.to.domainId, courseId: value.courseId },
    ...(value.name === undefined ? {} : { name: value.name as string }), nodes: value.nodes, sections: value.sections,
    notions: (value.notions as { sectionId: string; notionId: string }[]).map(({ sectionId, notionId }) => ({ sectionId, notionId })) };
}
function readJournalValue(value: unknown): MoveJournal | null {
  if (record(value) && value.schemaVersion === 2 && value.kind === 'structure') return readStructureJournal(value);
  if (record(value) && value.schemaVersion === 2 && value.kind === 'course') return readCourseJournal(value);
  if (!record(value) || !uuid(value.notionId) || !Number.isSafeInteger(value.expectedRevision) ||
    (value.name !== undefined && typeof value.name !== 'string')) return null;
  const name = value.name === undefined ? {} : { name: value.name as string };
  if (value.schemaVersion === 1 && uuid(value.domainId) && uuid(value.courseId) && uuid(value.fromSectionId) &&
    uuid(value.toSectionId) && value.fromSectionId !== value.toSectionId) {
    const course = { domainId: value.domainId, courseId: value.courseId };
    return { schemaVersion: 2, notionId: value.notionId, expectedRevision: Number(value.expectedRevision), ...name,
      from: { ...course, sectionId: value.fromSectionId }, to: { ...course, sectionId: value.toSectionId } };
  }
  if (value.schemaVersion === 2 && (value.kind === undefined || value.kind === 'notion') && isPlace(value.from) && isPlace(value.to) &&
    !samePlace(value.from, value.to))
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

/** Mastery progress of a course (`/api/domains/:d/courses/:c/progress`) or of a whole domain (`/api/domains/:d/progress`). */
const progressPath = /^\/api\/domains\/([^/?]+)(?:\/courses\/([^/?]+))?\/progress$/u;

/** Fragile notions of the library, optionally scoped by `domainId` and `courseId` (`/api/progress/fragile`). */
function fragileScope(url: string) {
  const [path, query] = url.split('?', 2);
  // E14-US01 and E14-US10: experience points and the progress map read the whole library, like library-wide fragile notions.
  // E14-US11: the shop's coins come from the XP counts.
  // E11-US12/13: a book chapter's notions are set against the whole library's mastery.
  if (path === '/api/progress/xp' || path === '/api/progress/map' || path === '/api/shop' || path?.startsWith('/api/shop/') ||
    /^\/api\/sources\/[a-f0-9-]+\/(?:book-parts\/[a-z]+-\d{1,6}\/known-notions|book-targets)$/u.test(path ?? '')) return { domainId: null, courseId: null };
  if (path !== '/api/progress/fragile') return null;
  const params = new URLSearchParams(query ?? '');
  return { domainId: params.get('domainId'), courseId: params.get('courseId') };
}

/** Requests that read or write data keyed by a notion's section: they pass the move gate, reads included. */
export function isSectionKeyedRequest(url: string) {
  const path = url.split('?', 1)[0]!;
  return notionPath.test(path) || attachmentPath.test(path) || activityScope(url)!==null || progressPath.test(path) || fragileScope(url) !== null;
}

/**
 * Whether a request touches data that an unfinished move may still hold under a stale key. Links and attachments can
 * point across courses, so all their requests are affected; other notion requests only within the move's origin and
 * destination courses. When the journal cannot be read, every section-keyed request is affected. Other routes never are.
 */
export function isAffectedByPendingMove(pending: MoveJournal | 'unknown' | null, url: string) {
  if (!pending) return false;
  const path = url.split('?', 1)[0]!;
  if (attachmentPath.test(path) || (notionPath.test(path) && linkPath.test(path))) return true;
  const touches = (domainId: string, courseId: string) => pending === 'unknown' ||
    [pending.from, pending.to].some(place => place.domainId === domainId && place.courseId === courseId);
  const activity=activityScope(url);
  if(activity)return touches(activity.domainId,activity.courseId);
  const fragile = fragileScope(url);
  if (fragile) {
    if (pending === 'unknown' || !fragile.domainId) return true;
    return fragile.courseId ? touches(fragile.domainId, fragile.courseId)
      : [pending.from, pending.to].some(place => place.domainId === fragile.domainId);
  }
  const progress=progressPath.exec(path);
  if(progress)return progress[2]!==undefined?touches(progress[1]!,progress[2]):
    pending==='unknown'||[pending.from,pending.to].some(place=>place.domainId===progress[1]);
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
  const stepDirectories = ['notions', 'notion-links', 'source-attachments', 'learning-notes', 'reading-marks', 'course-structure', 'courses', 'tags'].map(name => join(root, name));
  const gate = makeWriteGate();

  /** Reads the journal. An unexpected file is never removed or rewritten: it is reported as unreadable instead. */
  async function readJournal(): Promise<MoveJournal | null> {
    try {
      const file = await open(journalPath, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = await file.stat();
        if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > 2 * 1024 * 1024) throw unreadableJournal();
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
  const onDisk = async (): Promise<MoveJournal | 'unknown' | null> => await readJournal().catch(() => 'unknown' as const);
  /** What the journal on disk blocks; reloaded after each exclusive section of the gate. */
  let pending = await onDisk();

  async function writeJournal(journal: MoveJournal) {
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

  function structureDeps() {
    const { structure, sectionFiles, structureAttachments } = deps;
    if (!structure || !sectionFiles || !structureAttachments || !deps.notes.rebindScope)
      throw new ApiError(501, 'STRUCTURE_MOVE_UNAVAILABLE', 'Le déplacement vers un autre cours n’est pas disponible.');
    return { structure, sectionFiles, structureAttachments, rebindScope: deps.notes.rebindScope.bind(deps.notes) };
  }

  /** True only if the origin structure still holds the node and the destination does not. */
  async function structureUntouched(journal: StructureMoveJournal) {
    try {
      const { structure } = structureDeps();
      const [origin, destination] = await Promise.all([structure.snapshot(journal.from.domainId, journal.from.courseId),
        structure.snapshot(journal.to.domainId, journal.to.courseId)]);
      return origin.nodes.some(node => node.id === journal.nodeId) && !destination.nodes.some(node => node.id === journal.nodeId);
    } catch { return false; }
  }

  /** Carries every record keyed by the old course of the moved items; each step is idempotent. */
  async function rebindStructure(journal: StructureMoveJournal) {
    const { sectionFiles, structureAttachments, rebindScope } = structureDeps();
    const to = { domainId: journal.to.domainId, courseId: journal.to.courseId };
    let notions = 0, links = 0, notes = 0, reading = 0;
    for (const sectionId of journal.sections) {
      notions += await sectionFiles.relocateSection(journal.from, sectionId, to);
      notes += await rebindScope({ ...journal.from, sectionId }, { ...to, sectionId });
    }
    for (const { sectionId, notionId } of journal.notions) {
      const ref = { ...journal.from, sectionId, notionId }, place = { ...to, sectionId };
      links += await deps.links.rebindNotion(ref, place);
      notes += await deps.notes.rebindNotion(ref, place);
      if (deps.reading) reading += await deps.reading.rebindCourse({ courseId: journal.from.courseId, notionId }, to.courseId);
    }
    const attachments = await structureAttachments.relocateTargets(
      [...journal.nodes, ...journal.notions.map(item => item.notionId)], journal.from, to);
    return { notions, links, attachments, notes, reading };
  }

  async function recoverStructure(journal: StructureMoveJournal) {
    try {
      await structureDeps().structure.relocateSubtree(journal.from, journal.nodeId, journal.to,
        { recover: true, ...(journal.name === undefined ? {} : { name: journal.name }) });
    } catch (error) {
      if (error instanceof ApiError && error.status < 500 && await structureUntouched(journal)) {
        console.error('Knowledge : un déplacement de structure jamais commencé a été abandonné ; rien n’a bougé.');
        await removeJournal();
        return null;
      }
      throw unfinished();
    }
    let rebound;
    try { rebound = await rebindStructure(journal); }
    catch { throw unfinished(); }
    await removeJournal();
    return rebound;
  }

  function courseDeps() {
    const { courses, courseFiles, courseTags, sectionFiles, structureAttachments } = deps;
    if (!courses?.relocate || !courseFiles || !courseTags || !sectionFiles || !structureAttachments || !deps.notes.rebindScope)
      throw new ApiError(501, 'COURSE_MOVE_UNAVAILABLE', 'Le déplacement d’un cours vers un autre domaine n’est pas disponible.');
    return { relocate: courses.relocate.bind(courses), courseFiles, courseTags, sectionFiles, structureAttachments,
      rebindScope: deps.notes.rebindScope.bind(deps.notes) };
  }

  async function courseUntouched(journal: CourseMoveJournal) {
    try {
      await deps.courses!.get(journal.from.domainId, journal.courseId);
      try { await deps.courses!.get(journal.to.domainId, journal.courseId); return false; }
      catch (error) { return error instanceof ApiError && error.status === 404; }
    } catch { return false; }
  }

  async function rebindCourse(journal: CourseMoveJournal) {
    const { courseFiles, courseTags, sectionFiles, structureAttachments, rebindScope } = courseDeps();
    const { from, to } = journal;
    const structure = await courseFiles.relocateCourse(from.domainId, journal.courseId, to.domainId);
    let notions = 0, links = 0, notes = await rebindScope(from, to);
    for (const sectionId of journal.sections) {
      notions += await sectionFiles.relocateSection(from, sectionId, to);
      notes += await rebindScope({ ...from, sectionId }, { ...to, sectionId });
    }
    for (const { sectionId, notionId } of journal.notions) {
      const ref = { ...from, sectionId, notionId }, place = { ...to, sectionId };
      links += await deps.links.rebindNotion(ref, place);
      notes += await deps.notes.rebindNotion(ref, place);
    }
    const attachments = await structureAttachments.relocateTargets(
      [journal.courseId, ...journal.nodes, ...journal.notions.map(item => item.notionId)], from, to);
    const tags = await courseTags.relocateCourseScope(journal.courseId, from.domainId, to.domainId);
    return { structure, notions, links, attachments, notes, tags };
  }

  async function recoverCourse(journal: CourseMoveJournal) {
    try {
      await courseDeps().relocate(journal.from.domainId, journal.courseId, journal.to.domainId,
        { recover: true, ...(journal.name === undefined ? {} : { name: journal.name }) });
    } catch (error) {
      if (error instanceof ApiError && error.status < 500 && await courseUntouched(journal)) {
        console.error('Knowledge : un déplacement de cours jamais commencé a été abandonné ; rien n’a bougé.');
        await removeJournal();
        return null;
      }
      throw unfinished();
    }
    let rebound;
    try { rebound = await rebindCourse(journal); }
    catch { throw unfinished(); }
    await removeJournal();
    return rebound;
  }

  /**
   * Replays a pending journal. It is dropped only once the move completes, or when the store refuses the
   * replay (4xx) and the stores prove nothing moved. Otherwise it is kept and a retryable 503 is thrown.
   */
  async function recoverLocked() {
    const journal = await readJournal();
    if (!journal) return null;
    if (journal.kind === 'structure') return await recoverStructure(journal);
    if (journal.kind === 'course') return await recoverCourse(journal);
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

  function requireLibrary() {
    if (!deps.library) throw new Error('La suppression d’éléments n’est pas disponible.');
    return deps.library;
  }
  /** Notion IDs of the given sections; a section whose notions cannot be read contributes none (housekeeping only). */
  async function notionsOf(domainId: string, courseId: string, nodes: StructureNode[]) {
    const ids: string[] = [];
    for (const node of nodes) if (node.kind === 'section') {
      try { ids.push(...(await deps.notions.list(domainId, courseId, node.id)).map(notion => notion.id)); }
      catch { /* unreachable notions are already out of every view */ }
    }
    return ids;
  }
  /**
   * Housekeeping after an element left the active library: links, attachments and tag associations keyed by the
   * removed IDs. Views already ignore unreachable ends, so a failure here never turns a completed deletion into an error.
   */
  async function clean(targetIds: string[], notionIds: string[], scopes: { courseIds?: string[]; domainIds?: string[] }) {
    const steps: [string, (() => Promise<unknown>) | undefined][] = [
      ['liens', notionIds.length && deps.cleanup?.links ? () => deps.cleanup!.links!.dropNotions(notionIds) : undefined],
      ['rattachements', deps.cleanup?.attachments ? () => deps.cleanup!.attachments!.dropTargets(targetIds) : undefined],
      ['tags', deps.cleanup?.tags ? () => deps.cleanup!.tags!.dropRemoved({ targetIds, ...scopes }) : undefined],
    ];
    for (const [name, step] of steps) if (step) await step().catch(() =>
      console.error('Knowledge : les ' + name + ' d’un élément supprimé n’ont pas pu être nettoyés ; ils restent invisibles.'));
  }
  const count = (nodes: StructureNode[], notionIds: string[]) => ({
    modules: nodes.filter(node => node.kind === 'module').length, chapters: nodes.filter(node => node.kind === 'chapter').length,
    sections: nodes.filter(node => node.kind === 'section').length, notions: notionIds.length });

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
    /**
     * E1-US08: removes a notion from the active library. Runs under the exclusive gate after replaying any pending
     * move, so a journal can never point at a deleted notion and no section-keyed write lands on it meanwhile.
     */
    async deleteNotion(domainId: string, courseId: string, sectionId: string, notionId: string, input: unknown) {
      const { expectedRevision } = readNotionDelete(input);
      const remove = deps.notions.remove;
      if (!remove) throw new Error('La suppression de notion n’est pas disponible.');
      return await locked(async () => {
        await recoverLocked();
        const notion = await remove(domainId, courseId, sectionId, notionId, expectedRevision);
        await clean([notion.id], [notion.id], {});
        return { deleted: { kind: 'notion' as const, id: notion.id, name: notion.name, domainId, courseId, sectionId } };
      });
    },
    /** E1-US08: removes a module, chapter or section with its descendants and their notions from the active library. */
    async deleteStructure(domainId: string, courseId: string, input: unknown) {
      const { structureRevision: revision, nodeId } = readDelete(input, 'structure');
      const library = requireLibrary();
      return await locked(async () => {
        await recoverLocked();
        const nodes = await library.structure.list(domainId, courseId);
        const root = nodes.find(node => node.id === nodeId);
        if (!root) throw new ApiError(404, 'STRUCTURE_NODE_NOT_FOUND', 'Cet élément n’existe pas dans la structure de ce cours.');
        // Read before removal: notions of a section are only reachable while the section is in the structure.
        const subtree = new Set([root.id]);
        for (let grew = true; grew;) {
          grew = false;
          for (const node of nodes) if (!subtree.has(node.id) && subtree.has(node.parentId)) { subtree.add(node.id); grew = true; }
        }
        const notionIds = await notionsOf(domainId, courseId, nodes.filter(node => subtree.has(node.id)));
        const { node, removed } = await library.structure.removeSubtree(domainId, courseId, nodeId, revision);
        await clean([...removed.map(item => item.id), ...notionIds], notionIds, {});
        return { deleted: { kind: node.kind, id: node.id, name: node.name, domainId, courseId }, removed: count(removed, notionIds) };
      });
    },
    /** E1-US08: removes a course and its whole structure from its domain. */
    async deleteCourse(domainId: string, courseId: string, input: unknown) {
      const { revision, structureRevision } = readDelete(input, 'course');
      const library = requireLibrary();
      return await locked(async () => {
        await recoverLocked();
        const { nodes, structureRevision: current } = await library.structure.snapshot(domainId, courseId);
        if (current !== structureRevision) throw deleteChanged();
        const notionIds = await notionsOf(domainId, courseId, nodes);
        const course = await library.courses.remove(domainId, courseId, revision);
        await clean([course.id, ...nodes.map(item => item.id), ...notionIds], notionIds, { courseIds: [course.id] });
        return { deleted: { kind: 'course' as const, id: course.id, name: course.name, domainId }, removed: { courses: 1, ...count(nodes, notionIds) } };
      });
    },
    /** E1-US08: removes a domain with all its courses from the library. */
    async deleteDomain(domainId: string, input: unknown) {
      const { revision, courseIds } = readDelete(input, 'domain');
      const library = requireLibrary();
      return await locked(async () => {
        await recoverLocked();
        const domain = await library.domains.get(domainId);
        if (domain.revision !== revision) throw new ApiError(409, 'STALE_REVISION', 'Ce domaine a changé depuis son dernier chargement.');
        const courses = await library.courses.list(domainId);
        const expected = new Set(courseIds);
        if (expected.size !== courseIds.length || courses.length !== expected.size || courses.some(course => !expected.has(course.id)))
          throw deleteChanged();
        const ids: string[] = [], notionIds: string[] = [], nodes: StructureNode[] = [];
        for (const course of courses) {
          const courseNodes = await library.structure.list(domainId, course.id).catch(() => [] as StructureNode[]);
          nodes.push(...courseNodes);
          notionIds.push(...await notionsOf(domainId, course.id, courseNodes));
          ids.push(course.id, ...courseNodes.map(item => item.id));
        }
        const removedDomain = await library.domains.remove(domainId, revision);
        await library.courses.forgetDomain?.(domainId).catch(() =>
          console.error('Knowledge : la liste des cours d’un domaine supprimé n’a pas pu être effacée ; elle reste inaccessible.'));
        await clean([removedDomain.id, ...ids, ...notionIds], notionIds, { domainIds: [domainId], courseIds: courses.map(course => course.id) });
        return { deleted: { kind: 'domain' as const, id: removedDomain.id, name: removedDomain.name },
          removed: { courses: courses.length, ...count(nodes, notionIds) } };
      });
    },
    /**
     * E1-US07: moves a module, chapter or section, with its descendants and their notions, to a parent of another
     * course (possibly of another domain). Same journal, gate and guarantees as a notion move.
     */
    async moveStructure(domainId: string, courseId: string, input: unknown) {
      const command = readStructureMove(input);
      const { structure } = structureDeps();
      const from = { domainId, courseId };
      const to = { domainId: command.destinationDomainId ?? domainId, courseId: command.destinationCourseId, parentId: command.destinationId };
      if (to.domainId === domainId && to.courseId === courseId)
        throw new ApiError(400, 'INVALID_STRUCTURE_DESTINATION', 'Pour rester dans ce cours, utilise le déplacement dans le cours.');
      return await locked(async () => {
        await recoverLocked();
        const origin = await structure.snapshot(domainId, courseId);
        const root = origin.nodes.find(node => node.id === command.nodeId);
        if (!root) throw new ApiError(404, 'STRUCTURE_NODE_NOT_FOUND', 'Cet élément n’existe pas dans la structure de ce cours.');
        if (origin.structureRevision !== command.expectedStructureRevision)
          throw new ApiError(409, 'STRUCTURE_MOVE_CHANGED', 'La structure a changé. Vérifie de nouveau le nouvel emplacement avant de confirmer.');
        let destination;
        try { destination = await structure.snapshot(to.domainId, to.courseId); }
        catch (error) {
          if (error instanceof ApiError && error.status === 404)
            throw new ApiError(400, 'INVALID_STRUCTURE_DESTINATION', 'Choisis un cours existant comme destination.');
          throw error;
        }
        const parentKind = to.parentId === to.courseId ? 'course' : destination.nodes.find(node => node.id === to.parentId)?.kind;
        const expected = root.kind === 'module' ? 'course' : root.kind === 'chapter' ? 'module' : 'chapter';
        if (parentKind !== expected)
          throw new ApiError(400, 'INVALID_STRUCTURE_DESTINATION', 'Cet emplacement ne peut pas recevoir ce type d’élément.');
        const name = command.name ?? root.name;
        if (destination.nodes.some(node => node.parentId === to.parentId && nameKey(node.name) === nameKey(name)))
          throw new ApiError(409, 'STRUCTURE_MOVE_DUPLICATE', 'Un élément porte déjà ce nom dans cette destination. Choisis un nom distinct.');
        const ids = new Set([root.id]);
        for (let grew = true; grew;) {
          grew = false;
          for (const node of origin.nodes) if (!ids.has(node.id) && ids.has(node.parentId)) { ids.add(node.id); grew = true; }
        }
        const moved = origin.nodes.filter(node => ids.has(node.id));
        const sections = moved.filter(node => node.kind === 'section').map(node => node.id);
        const notions = (await Promise.all(sections.map(async sectionId =>
          (await deps.notions.list(domainId, courseId, sectionId)).map(notion => ({ sectionId, notionId: notion.id }))))).flat();
        const place = { domainId: to.domainId, courseId: to.courseId };
        const stranded = await deps.tags?.tagsOutside?.([
          ...moved.map(node => ({ kind: node.kind, id: node.id, ...place })),
          ...notions.map(item => ({ kind: 'notion' as const, id: item.notionId, ...place, sectionId: item.sectionId })),
        ]) ?? [];
        if (stranded.length)
          throw new ApiError(409, 'STRUCTURE_MOVE_TAG_SCOPE', 'Ces tags sont propres à l’ancien emplacement et ne peuvent pas suivre le déplacement : ' +
            stranded.map(tag => '« ' + tag.label + ' »').join(', ') + '. Retire-les des éléments concernés avant de déplacer.');
        const journal: StructureMoveJournal = { schemaVersion: 2, kind: 'structure', nodeId: root.id, from, to,
          expectedRevision: command.expectedStructureRevision, ...(command.name === undefined ? {} : { name: command.name }),
          nodes: moved.map(node => node.id), sections, notions };
        await writeJournal(journal);
        let result;
        try {
          result = await structure.relocateSubtree(from, root.id, to,
            { expectedStructureRevision: command.expectedStructureRevision, ...(command.name === undefined ? {} : { name: command.name }) });
        } catch (error) {
          if (error instanceof ApiError && error.status < 500 && await structureUntouched(journal)) {
            await removeJournal();
            throw error;
          }
          throw unfinished();
        }
        let rebound;
        try { rebound = await rebindStructure(journal); }
        catch { throw unfinished(); }
        await removeJournal();
        return { ...(result as object), from, to, rebound };
      });
    },
    /**
     * E1-US07: moves a course to another domain with all it holds. Same journal, gate and guarantees as the other
     * moves. Refused while a tag of the course or its content is scoped to the old domain.
     */
    async moveCourse(domainId: string, courseId: string, input: unknown) {
      const command = readCourseMove(input);
      const { relocate } = courseDeps();
      const { structure } = structureDeps();
      if (command.destinationDomainId === domainId)
        throw new ApiError(400, 'INVALID_COURSE_DESTINATION', 'Choisis un autre domaine comme destination.');
      const from = { domainId, courseId }, to = { domainId: command.destinationDomainId, courseId };
      return await locked(async () => {
        await recoverLocked();
        const course = await deps.courses!.get(domainId, courseId);
        if (course.revision !== command.expectedRevision)
          throw new ApiError(409, 'COURSE_MOVE_CHANGED', 'Ce cours a changé. Vérifie de nouveau le déplacement avant de confirmer.');
        const nodes = (await structure.snapshot(domainId, courseId)).nodes;
        const sections = nodes.filter(node => node.kind === 'section').map(node => node.id);
        const notions = (await Promise.all(sections.map(async sectionId =>
          (await deps.notions.list(domainId, courseId, sectionId)).map(notion => ({ sectionId, notionId: notion.id }))))).flat();
        const stranded = (await deps.tags?.tagsOutside?.([
          { kind: 'course', id: courseId, domainId: to.domainId },
          ...nodes.map(node => ({ kind: node.kind, id: node.id, ...to })),
          ...notions.map(item => ({ kind: 'notion' as const, id: item.notionId, ...to, sectionId: item.sectionId })),
        ]) ?? []).filter(tag => !(tag.scope.kind === 'course' && tag.scope.courseId === courseId));
        if (stranded.length)
          throw new ApiError(409, 'COURSE_MOVE_TAG_SCOPE', 'Ces tags sont propres à l’ancien domaine et ne peuvent pas suivre le cours : ' +
            stranded.map(tag => '« ' + tag.label + ' »').join(', ') + '. Retire-les avant de déplacer le cours.');
        const journal: CourseMoveJournal = { schemaVersion: 2, kind: 'course', courseId, from, to, expectedRevision: command.expectedRevision,
          ...(command.name === undefined ? {} : { name: command.name }), nodes: nodes.map(node => node.id), sections, notions };
        await writeJournal(journal);
        let moved;
        try {
          moved = await relocate(domainId, courseId, to.domainId,
            { expectedRevision: command.expectedRevision, ...(command.name === undefined ? {} : { name: command.name }) });
        } catch (error) {
          if (error instanceof ApiError && error.status < 500 && await courseUntouched(journal)) {
            await removeJournal();
            throw error;
          }
          throw unfinished();
        }
        let rebound;
        try { rebound = await rebindCourse(journal); }
        catch { throw unfinished(); }
        await removeJournal();
        return { course: moved, from, to, rebound };
      });
    },
  };
}

export function readCourseMove(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => !['destinationDomainId', 'expectedRevision', 'name', 'confirm'].includes(key)) ||
    !uuid(input.destinationDomainId) || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 ||
    input.confirm !== true || (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 160 ||
      /[\u0000-\u001f\u007f]/u.test(input.name))))
    throw new ApiError(400, 'INVALID_COURSE_MOVE', 'Choisis un domaine de destination, renseigne la révision connue et confirme le déplacement.');
  return { destinationDomainId: input.destinationDomainId, expectedRevision: Number(input.expectedRevision),
    ...(input.name === undefined ? {} : { name: (input.name as string).normalize('NFC').trim() }) };
}

const structureMoveKeys = ['nodeId', 'destinationId', 'destinationCourseId', 'destinationDomainId', 'expectedStructureRevision', 'name', 'confirm'];
export function readStructureMove(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => !structureMoveKeys.includes(key)) || !uuid(input.nodeId) ||
    !uuid(input.destinationId) || !uuid(input.destinationCourseId) ||
    (input.destinationDomainId !== undefined && !uuid(input.destinationDomainId)) ||
    !Number.isSafeInteger(input.expectedStructureRevision) || Number(input.expectedStructureRevision) < 0 || input.confirm !== true)
    throw new ApiError(400, 'INVALID_STRUCTURE_MOVE',
      'Choisis un élément, un cours et un emplacement de destination, puis confirme le déplacement après prévisualisation.');
  return { nodeId: input.nodeId, destinationId: input.destinationId, destinationCourseId: input.destinationCourseId,
    ...(input.destinationDomainId === undefined ? {} : { destinationDomainId: input.destinationDomainId as string }),
    expectedStructureRevision: Number(input.expectedStructureRevision),
    ...(input.name === undefined ? {} : { name: readNotionName(input.name) }) };
}

export type NotionMoves = Awaited<ReturnType<typeof makeNotionMoves>>;
