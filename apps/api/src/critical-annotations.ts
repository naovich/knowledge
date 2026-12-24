import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import { cleanText, readS4Source, S4Error, safeUrl, type S4Client, type S4Comparison, type S4CritiqueKind, type S4Source } from './s4.ts';

/**
 * E9 and E11-US08: critical annotations. S4 compares a notion (or a book chapter) with external sources and reports
 * outdated practices, potentially obsolete information, contradictions or nuances. Each finding becomes a proposed
 * annotation on the exact passage; the learner validates, ignores, archives or turns it into a revision question.
 * Nothing in the notion or the book changes: an annotation sits next to the passage.
 */
export type AnnotationStatus = 'proposed' | 'validated' | 'ignored' | 'archived' | 'transformed';
export const annotationStatuses: readonly AnnotationStatus[] = ['proposed', 'validated', 'ignored', 'archived', 'transformed'];
export type NotionTarget = { kind: 'notion'; domainId: string; courseId: string; sectionId: string; notionId: string };
export type BookTarget = { kind: 'book'; sourceId: string; partId: string; preparedVersion: string };
export type AnnotationTarget = NotionTarget | BookTarget;
export type AnnotationSource = Pick<S4Source, 'url' | 'domain' | 'title' | 'publishedAt' | 'dateKnown' | 'sourceType' | 'reliabilityHint' | 'freshnessHint'>;
export type CriticalAnnotation = {
  id: string; revision: number; target: AnnotationTarget; type: S4CritiqueKind; decision: 'annotate' | 'replace' | 'ignore';
  title: string; passage: string; explanation: string; reason: string; alternative?: string; comparison?: S4Comparison;
  confidence: number; lowConfidence: boolean; evidence: Array<{ url: string; quote: string }>; sources: AnnotationSource[];
  /** Book only: the prepared block that holds the passage, with its page when known. */
  location?: { blockId: string; page?: number };
  status: AnnotationStatus; mode: 'mock' | 'llm'; createdAt: string; updatedAt: string;
  /** Set once the annotation became a revision question (E9-US07). */
  question?: { prompt: string; answer: string };
};

export const maxAnnotations = 2_000;
export const maxAnnotationsPerTarget = 60;
const maxCheckedText = 8_000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const partId = /^[a-z]+-\d{1,6}$/u;
const sha = /^[a-f0-9]{64}$/u;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const unreadable = () => new ApiError(422, 'ANNOTATIONS_UNREADABLE', 'Les annotations critiques enregistrées sont illisibles. Rien n’a été modifié.');
const writes = new Map<string, Promise<void>>();

function readTarget(value: unknown): AnnotationTarget | undefined {
  if (!record(value)) return undefined;
  if (value.kind === 'notion' && Object.keys(value).length === 5 && [value.domainId, value.courseId, value.sectionId, value.notionId].every(id => typeof id === 'string' && uuid.test(id)))
    return { kind: 'notion', domainId: value.domainId as string, courseId: value.courseId as string, sectionId: value.sectionId as string, notionId: value.notionId as string };
  if (value.kind === 'book' && Object.keys(value).length === 4 && typeof value.sourceId === 'string' && uuid.test(value.sourceId) &&
    typeof value.partId === 'string' && partId.test(value.partId) && typeof value.preparedVersion === 'string' && sha.test(value.preparedVersion))
    return { kind: 'book', sourceId: value.sourceId, partId: value.partId, preparedVersion: value.preparedVersion };
  return undefined;
}

/** Notions are matched by id alone (a notion keeps its id when it moves); book chapters across preparations. */
export const sameTarget = (a: AnnotationTarget, b: AnnotationTarget) => a.kind === 'notion' && b.kind === 'notion'
  ? a.notionId === b.notionId
  : a.kind === 'book' && b.kind === 'book' && a.sourceId === b.sourceId && a.partId === b.partId;
/** Ignored and archived annotations do not count toward the caps and are the first pruned. */
const active = (item: CriticalAnnotation) => item.status !== 'ignored' && item.status !== 'archived';

function readSource(value: unknown): AnnotationSource {
  const source = readS4Source({ ...(record(value) ? value : {}), relevance: 0 });
  if (!source) throw unreadable();
  const { url, domain, title, publishedAt, dateKnown, sourceType, reliabilityHint, freshnessHint } = source;
  return { url, domain, ...(title ? { title } : {}), ...(publishedAt ? { publishedAt } : {}), dateKnown, sourceType, reliabilityHint, freshnessHint };
}

/** Strict reader of a stored annotation: a file edited by hand is refused rather than half-trusted. */
export function readAnnotation(value: unknown): CriticalAnnotation {
  if (!record(value)) throw unreadable();
  const target = readTarget(value.target);
  const text = (key: string, max: number) => { const result = cleanText(value[key], max); if (!result || result !== value[key]) throw unreadable(); return result; };
  if (typeof value.id !== 'string' || !uuid.test(value.id) || !Number.isSafeInteger(value.revision) || (value.revision as number) < 1 || !target ||
    !['obsolete', 'outdated_practice', 'contradiction', 'nuance'].includes(value.type as string) ||
    !['annotate', 'replace', 'ignore'].includes(value.decision as string) || !annotationStatuses.includes(value.status as AnnotationStatus) ||
    (value.mode !== 'mock' && value.mode !== 'llm') || typeof value.confidence !== 'number' || value.confidence < 0 || value.confidence > 1 ||
    typeof value.lowConfidence !== 'boolean' || !Array.isArray(value.sources) || !value.sources.length || value.sources.length > 10 ||
    !Array.isArray(value.evidence) || value.evidence.length > 10 ||
    typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) || typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)))
    throw unreadable();
  const evidence = value.evidence.map(item => {
    if (!record(item) || safeUrl(item.url) !== item.url || typeof item.quote !== 'string' || !item.quote.trim() || item.quote.length > 600) throw unreadable();
    return { url: item.url as string, quote: item.quote };
  });
  let comparison: S4Comparison | undefined;
  if (value.comparison !== undefined) {
    const c = value.comparison;
    if (!record(c) || [c.stillTrue, c.changed, c.context].some(part => typeof part !== 'string' || !part.trim() || part.length > 1500)) throw unreadable();
    comparison = { stillTrue: c.stillTrue as string, changed: c.changed as string, context: c.context as string };
  }
  let location: CriticalAnnotation['location'];
  if (value.location !== undefined) {
    const l = value.location;
    if (!record(l) || typeof l.blockId !== 'string' || !/^b\d{4,}$/u.test(l.blockId) ||
      (l.page !== undefined && (!Number.isSafeInteger(l.page) || (l.page as number) < 1))) throw unreadable();
    location = { blockId: l.blockId, ...(l.page !== undefined ? { page: l.page as number } : {}) };
  }
  let question: CriticalAnnotation['question'];
  if (value.question !== undefined) {
    const q = value.question;
    if (!record(q) || typeof q.prompt !== 'string' || !q.prompt.trim() || q.prompt.length > 1000 || typeof q.answer !== 'string' || !q.answer.trim() || q.answer.length > 2000) throw unreadable();
    question = { prompt: q.prompt, answer: q.answer };
  }
  return {
    id: value.id, revision: value.revision as number, target, type: value.type as S4CritiqueKind, decision: value.decision as CriticalAnnotation['decision'],
    title: text('title', 200), passage: text('passage', 2000), explanation: text('explanation', 3000), reason: text('reason', 2000),
    ...(value.alternative !== undefined ? { alternative: text('alternative', 2000) } : {}), ...(comparison ? { comparison } : {}),
    confidence: value.confidence, lowConfidence: value.lowConfidence, evidence, sources: value.sources.map(readSource),
    ...(location ? { location } : {}), status: value.status as AnnotationStatus, mode: value.mode, createdAt: value.createdAt, updatedAt: value.updatedAt,
    ...(question ? { question } : {}),
  };
}

export type AnnotationStore = {
  list(): Promise<CriticalAnnotation[]>;
  /** How many active annotations the target can still take. */
  room(target: AnnotationTarget): Promise<number>;
  /** Adds new annotations for one target, skipping a passage already annotated with the same type and keeping what fits. */
  addAll(target: AnnotationTarget, items: Array<Omit<CriticalAnnotation, 'id' | 'revision' | 'target' | 'status' | 'createdAt' | 'updatedAt'>>,
    relocate?: (passage: string) => CriticalAnnotation['location']): Promise<{ added: CriticalAnnotation[]; skipped: number; refused: number }>;
  update(id: string, expectedRevision: number, change: { status: AnnotationStatus; question?: CriticalAnnotation['question'] }): Promise<CriticalAnnotation>;
};

const passageKey = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('fr');

export async function makeAnnotationStore(dataDir: string, now = () => new Date()): Promise<AnnotationStore> {
  const dir = join(await realpath(dataDir), 'critical-annotations');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) throw unreadable();
  const path = join(dir, 'annotations.json');
  async function list(): Promise<CriticalAnnotation[]> {
    try {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024 || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) throw unreadable();
        const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile()));
        if (!Array.isArray(value) || value.length > maxAnnotations) throw unreadable();
        return value.map(readAnnotation);
      } finally { await handle.close(); }
    } catch (error) { if (record(error) && error.code === 'ENOENT') return []; throw unreadable(); }
  }
  async function write(next: CriticalAnnotation[]) {
    const temp = join(dir, '.annotations-' + randomUUID());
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
    room: async target => {
      const current = await list();
      return Math.min(maxAnnotationsPerTarget - current.filter(item => active(item) && sameTarget(item.target, target)).length,
        maxAnnotations - current.filter(active).length);
    },
    addAll: (target, items, relocate) => serial(async () => {
      const at = now().toISOString();
      // The target is rewritten to its current place (moved notion, new book preparation) and book passages are located again.
      let current = (await list()).map(item => {
        if (!sameTarget(item.target, target) || JSON.stringify(item.target) === JSON.stringify(target)) return item;
        const { location: _old, ...rest } = item;
        const location = target.kind === 'book' ? relocate?.(item.passage) : item.location;
        return readAnnotation({ ...rest, target, ...(location ? { location } : {}) });
      });
      const existing = current.filter(item => sameTarget(item.target, target));
      const seen = new Set(existing.map(item => item.type + '\0' + passageKey(item.passage)));
      const fresh: CriticalAnnotation[] = [];
      let skipped = 0;
      for (const item of items) {
        const key = item.type + '\0' + passageKey(item.passage);
        if (seen.has(key)) { skipped++; continue; }
        seen.add(key);
        fresh.push(readAnnotation({ ...item, id: randomUUID(), revision: 1, target, status: 'proposed', createdAt: at, updatedAt: at }));
      }
      const room = Math.max(0, Math.min(maxAnnotationsPerTarget - existing.filter(active).length, maxAnnotations - current.filter(active).length));
      const added = fresh.slice(0, room);
      // Keeps the file bounded: the oldest ignored or archived annotations make room first.
      let excess = current.length + added.length - maxAnnotations;
      if (excess > 0) {
        const pruned = new Set(current.filter(item => !active(item)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, excess).map(item => item.id));
        current = current.filter(item => !pruned.has(item.id));
        excess -= pruned.size;
      }
      const kept = excess > 0 ? added.slice(0, added.length - excess) : added;
      await write([...current, ...kept]);
      return { added: kept, skipped, refused: fresh.length - kept.length };
    }),
    update: (id, expectedRevision, change) => serial(async () => {
      const current = await list();
      const index = current.findIndex(item => item.id === id);
      if (index < 0) throw new ApiError(404, 'ANNOTATION_NOT_FOUND', 'Cette annotation critique n’existe plus.');
      const item = current[index]!;
      if (item.revision !== expectedRevision) throw new ApiError(409, 'STALE_ANNOTATION', 'Cette annotation a changé. Recharge-la avant de reprendre.');
      // An annotation already turned into a question goes back to that state rather than to a bare proposal.
      const status = change.status === 'proposed' && item.question ? 'transformed' : change.status;
      const next = readAnnotation({ ...item, status, ...(change.question ? { question: change.question } : {}),
        revision: item.revision + 1, updatedAt: now().toISOString() });
      await write(current.map((entry, at) => at === index ? next : entry));
      return next;
    }),
  };
}

/** Finds the passage in the chapter's blocks (case and spacing ignored) so the learner can open it. */
export function locatePassage(blocks: ReadonlyArray<{ blockId: string; text: string; page?: number }>, passage: string) {
  const wanted = passageKey(passage);
  if (!wanted) return undefined;
  const block = blocks.find(item => passageKey(item.text).includes(wanted)) ??
    // A passage may span two blocks: fall back to the block holding its start, only when that start is long enough to be telling.
    (wanted.length >= 40 ? blocks.find(item => passageKey(item.text).includes(wanted.slice(0, Math.min(60, Math.ceil(wanted.length / 2))))) : undefined);
  return block && { blockId: block.blockId, ...(block.page ? { page: block.page } : {}) };
}

type NotionContext = { domain: string; course: string; title: string; text: string };
type BookContext = { book: string; chapter: string; preparedVersion: string; blocks: Array<{ blockId: string; text: string; page?: number }> };
type Options = {
  client?: S4Client;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  readNotion: (target: Omit<NotionTarget, 'kind'>) => Promise<NotionContext>;
  readBookPart: (sourceId: string, partId: string) => Promise<BookContext>;
  /** E9-US07: writes a revision question from an annotation. */
  makeQuestion?: (annotation: CriticalAnnotation, signal: AbortSignal) => Promise<{ prompt: string; answer: string }>;
};

const capability = '/api/critical-annotations/capability';
const checkRoute = '/api/critical-annotations/check';
const itemRoute = /^\/api\/critical-annotations\/([a-f0-9-]{36})$/u;
const questionRoute = /^\/api\/critical-annotations\/([a-f0-9-]{36})\/question$/u;

async function json(req: IncomingMessage, readBody: Options['readBody']): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande au format JSON.');
  let body: unknown;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
  catch (error) { if (error instanceof ApiError) throw error; body = null; }
  if (!record(body)) throw new ApiError(400, 'INVALID_ANNOTATION_REQUEST', 'La demande d’annotation critique est invalide.');
  return body;
}

/** Book text sent to S4: the chapter's blocks, cut at the S4 limit on a block boundary when possible. */
export function chapterText(blocks: BookContext['blocks']) {
  let text = '';
  for (const block of blocks) {
    const next = (text ? text + '\n\n' : '') + block.text.trim();
    if (next.length > maxCheckedText) { if (!text) text = next.slice(0, maxCheckedText); return { text, truncated: true }; }
    text = next;
  }
  return { text, truncated: false };
}

export function makeCriticalAnnotations(store: AnnotationStore, options: Options) {
  let inFlight = false;
  async function check(body: Record<string, unknown>, signal: AbortSignal) {
    const client = options.client;
    if (!client) throw new ApiError(503, 'RESEARCH_UNAVAILABLE', 'La recherche externe (S4) n’est pas activée sur ce serveur.');
    const intent = body.intent === 'check_freshness' || body.intent === 'detect_contradictions' ? body.intent : undefined;
    const raw = record(body.target) ? body.target : null;
    if (!intent || !raw || Object.keys(body).some(key => key !== 'intent' && key !== 'target'))
      throw new ApiError(400, 'INVALID_ANNOTATION_REQUEST', 'Choisis une vérification (actualité ou contradictions) et un contenu.');
    let target: AnnotationTarget, text: string, topic: string, domain: string | undefined, truncated: boolean;
    let blocks: BookContext['blocks'] = [];
    if (raw.kind === 'notion') {
      const notion = readTarget(raw);
      if (!notion || notion.kind !== 'notion') throw new ApiError(400, 'INVALID_ANNOTATION_REQUEST', 'Cette notion est introuvable.');
      const { kind: _kind, ...scope } = notion;
      const context = await options.readNotion(scope);
      if (!context.text) throw new ApiError(422, 'ANNOTATION_NOTION_EMPTY', 'Cette notion n’a pas encore de contenu à vérifier.');
      target = notion; text = context.text.slice(0, maxCheckedText); truncated = context.text.length > maxCheckedText;
      topic = context.title; domain = context.domain;
    } else if (raw.kind === 'book' && typeof raw.sourceId === 'string' && uuid.test(raw.sourceId) && typeof raw.partId === 'string' && partId.test(raw.partId) && Object.keys(raw).length === 3) {
      const book = await options.readBookPart(raw.sourceId, raw.partId);
      ({ text, truncated } = chapterText(book.blocks));
      if (!text) throw new ApiError(422, 'ANNOTATION_CHAPTER_EMPTY', 'Ce chapitre n’a pas de texte à vérifier.');
      target = { kind: 'book', sourceId: raw.sourceId, partId: raw.partId, preparedVersion: book.preparedVersion };
      topic = book.chapter; blocks = book.blocks;
    } else throw new ApiError(400, 'INVALID_ANNOTATION_REQUEST', 'Choisis une notion ou un chapitre de livre.');
    if (await store.room(target) <= 0)
      throw new ApiError(409, 'ANNOTATIONS_TARGET_FULL', 'Ce contenu a déjà trop d’annotations critiques actives. Archive ou ignore celles qui ne servent plus.');
    if (inFlight) throw new ApiError(429, 'RESEARCH_BUSY', 'Une vérification externe est déjà en cours. Réessaie dans un instant.');
    inFlight = true;
    try {
      const result = await client.critique({ target: { text, topic: topic.slice(0, 300) }, intent, filters: { language: 'fr' },
        ...(domain ? { context: { domain: domain.slice(0, 200) } } : {}) }, signal);
      const items = result.findings.map(finding => {
        const location = target.kind === 'book' ? locatePassage(blocks, finding.passage) : undefined;
        return {
          type: finding.kind, decision: finding.decision, title: finding.title, passage: finding.passage, explanation: finding.content,
          reason: finding.reason, ...(finding.alternative ? { alternative: finding.alternative } : {}), ...(finding.comparison ? { comparison: finding.comparison } : {}),
          confidence: finding.confidence, lowConfidence: finding.lowConfidence, evidence: finding.evidence,
          sources: finding.sources.map(({ excerpt: _excerpt, relevance: _relevance, ...source }) => source), ...(location ? { location } : {}), mode: client.mode,
        };
      });
      const { added, skipped, refused } = await store.addAll(target, items, passage => locatePassage(blocks, passage));
      const limits = [...result.limits, ...(truncated ? ['Seuls les 8 000 premiers caractères ont été vérifiés.'] : []),
        ...(result.dropped ? [result.dropped + ' constat(s) incomplet(s) écarté(s).'] : []),
        ...(result.cut ? [result.cut + ' constat(s) au-delà de 20 non retenu(s).'] : []),
        ...(refused ? [refused + ' constat(s) non enregistré(s) : trop d’annotations actives sur ce contenu.'] : [])];
      return { added, skipped, limits, consulted: result.consultedSources.length, mode: client.mode };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof S4Error) {
        if (error.code === 'TIMEOUT') throw new ApiError(504, 'RESEARCH_TIMEOUT', 'La recherche externe n’a pas répondu à temps. Tu peux relancer.');
        if (error.code === 'NOT_CONFIGURED') throw new ApiError(503, 'RESEARCH_NOT_CONFIGURED', 'S4 n’a pas de clé de recherche web ou de modèle configuré.');
      }
      throw new ApiError(502, 'RESEARCH_FAILED', 'La recherche externe n’a pas pu vérifier ce contenu. Tu peux relancer.');
    } finally { inFlight = false; }
  }

  function filter(url: URL, all: CriticalAnnotation[]) {
    const p = url.searchParams, keys = [...p.keys()].sort().join(',');
    const id = (name: string) => { const value = p.get(name); if (!value || !uuid.test(value)) throw new ApiError(400, 'INVALID_ANNOTATION_SCOPE', 'Choisis une notion, un cours ou un chapitre.'); return value; };
    if (keys === 'courseId,domainId,notionId,sectionId') {
      const scope = { kind: 'notion' as const, domainId: id('domainId'), courseId: id('courseId'), sectionId: id('sectionId'), notionId: id('notionId') };
      return all.filter(item => sameTarget(item.target, scope));
    }
    if (keys === 'courseId,domainId') {
      const domainId = id('domainId'), courseId = id('courseId');
      return all.filter(item => item.target.kind === 'notion' && item.target.domainId === domainId && item.target.courseId === courseId);
    }
    if (keys === 'partId,sourceId' || keys === 'sourceId') {
      const sourceId = id('sourceId'), part = p.get('partId');
      if (part !== null && !partId.test(part)) throw new ApiError(400, 'INVALID_ANNOTATION_SCOPE', 'Ce chapitre est inconnu.');
      return all.filter(item => item.target.kind === 'book' && item.target.sourceId === sourceId && (part === null || item.target.partId === part));
    }
    // E16-US11: every annotation still waiting for the learner, across the library and the books.
    if (keys === 'status' && p.get('status') === 'proposed') return all.filter(item => item.status === 'proposed');
    throw new ApiError(400, 'INVALID_ANNOTATION_SCOPE', 'Choisis une notion, un cours ou un chapitre.');
  }

  return async (req: IncomingMessage, res: ServerResponse, release?: () => void): Promise<unknown> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === capability && !url.search)
      return { enabled: !!options.client, mode: options.client?.mode ?? null, questions: !!options.makeQuestion };
    if (req.method === 'GET' && url.pathname === '/api/critical-annotations') return { annotations: filter(url, await store.list()) };
    if (req.method === 'POST' && req.url === checkRoute) {
      const body = await json(req, options.readBody);
      release?.();
      const controller = new AbortController(), abort = () => controller.abort();
      res.once('close', abort);
      try { return await check(body, controller.signal); } finally { res.removeListener('close', abort); }
    }
    const item = itemRoute.exec(req.url ?? '');
    if (item && req.method === 'PATCH') {
      const body = await json(req, options.readBody);
      const status = annotationStatuses.find(value => value === body.status);
      if (!status || status === 'transformed' || !Number.isSafeInteger(body.expectedRevision) || Object.keys(body).length !== 2)
        throw new ApiError(400, 'INVALID_ANNOTATION_STATUS', 'Choisis un statut : proposée, validée, ignorée ou archivée.');
      return { annotation: await store.update(item[1]!, body.expectedRevision as number, { status }) };
    }
    const question = questionRoute.exec(req.url ?? '');
    if (question && req.method === 'POST') {
      if (!options.makeQuestion) throw new ApiError(503, 'ANNOTATION_QUESTION_UNAVAILABLE', 'La génération de questions par l’IA (S3) n’est pas activée sur ce serveur.');
      const body = await json(req, options.readBody);
      if (!Number.isSafeInteger(body.expectedRevision) || Object.keys(body).length !== 1)
        throw new ApiError(400, 'INVALID_ANNOTATION_REQUEST', 'La demande de question est invalide.');
      const annotation = (await store.list()).find(entry => entry.id === question[1]);
      if (!annotation) throw new ApiError(404, 'ANNOTATION_NOT_FOUND', 'Cette annotation critique n’existe plus.');
      if (annotation.revision !== body.expectedRevision) throw new ApiError(409, 'STALE_ANNOTATION', 'Cette annotation a changé. Recharge-la avant de reprendre.');
      release?.();
      const controller = new AbortController(), abort = () => controller.abort();
      res.once('close', abort);
      let made: { prompt: string; answer: string };
      try { made = await options.makeQuestion(annotation, controller.signal); }
      catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(502, 'ANNOTATION_QUESTION_FAILED', 'L’IA n’a pas pu écrire la question. Tu peux relancer.');
      } finally { res.removeListener('close', abort); }
      return { annotation: await store.update(annotation.id, annotation.revision, { status: 'transformed', question: made }) };
    }
    return null;
  };
}
