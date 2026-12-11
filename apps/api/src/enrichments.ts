import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { MasteryState } from './mastery.ts';
import { ApiError } from './model.ts';
import type { Notion, NotionBlock, NotionSource } from './notions.ts';
import { comparePlanTag } from './s3-plan-tag-preview.ts';
import type { TagStore } from './tags.ts';
import { cleanText, readS4Source, S4Error, type S4Client, type S4Decision, type S4Source } from './s4.ts';

/**
 * E8: AI enrichment. S4 searches the web for a notion, a course or a domain, framed by the learner (subject, scope,
 * level, goal, kind of information), and compares what it finds with the notions Knowledge sends as known context.
 * Each finding becomes a proposed addition with its sources, its justification, its relevance and what the learner
 * already studied. Nothing changes in a course until the learner integrates an addition into a notion; an integrated
 * addition stays identifiable (its own source line) and can be hidden or deleted, which takes its blocks out again.
 */
export type EnrichmentTarget =
  | { kind: 'notion'; domainId: string; courseId: string; sectionId: string; notionId: string }
  | { kind: 'course'; domainId: string; courseId: string }
  | { kind: 'domain'; domainId: string };
export const infoTypes = ['any', 'complement', 'update', 'example'] as const;
export type InfoType = typeof infoTypes[number];
export type Framing = { subject: string; scope?: string; level?: string; goal?: string; infoType: InfoType };
export const additionStatuses = ['proposed', 'validated', 'integrated', 'hidden', 'modified', 'rejected', 'deleted'] as const;
export type AdditionStatus = typeof additionStatuses[number];
export type AdditionOrigin = 'manual' | 'request' | 'deepen' | 'domain' | 'scheduled';
export type NotionPlace = { domainId: string; courseId: string; sectionId: string; notionId: string };
export type RelatedNotion = NotionPlace & { name: string; course: string; state: MasteryState | null };
export type AdditionSource = Pick<S4Source, 'url' | 'domain' | 'title' | 'publishedAt' | 'dateKnown' | 'sourceType' | 'reliabilityHint' | 'freshnessHint'>;
export type Relevance = { score: number; link: number; freshness: number | null; reliability: number; pedagogy: number };
export type Addition = {
  id: string; revision: number; target: EnrichmentTarget; origin: AdditionOrigin; framing: Framing;
  decision: S4Decision; title: string; content: string; reason: string; confidence: number; lowConfidence: boolean;
  relevance: Relevance; related: RelatedNotion[];
  /** E8-US06: `present` when S4 found it in the known notions, `mastered` when one of those notions is mastered. */
  alreadyStudied: 'no' | 'present' | 'mastered';
  sources: AdditionSource[]; status: AdditionStatus; mode: 'mock' | 'llm';
  /** E8-US10: an integrated addition the learner wants to revise as new knowledge. */
  newToReview: boolean;
  integration?: NotionPlace & { blocks: NotionBlock[]; sources: NotionSource[]; at: string };
  question?: { prompt: string; answer: string };
  /** E8-US14: tags the learner put on the notion through this addition; `linked` when the addition made the link itself. */
  tags?: Array<{ tagId: string; label: string; linked: boolean }>;
  createdAt: string; updatedAt: string;
};

export const maxAdditions = 2_000;
export const maxAdditionsPerTarget = 100;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const unreadable = () => new ApiError(422, 'ENRICHMENTS_UNREADABLE', 'Les ajouts enregistrés sont illisibles. Rien n’a été modifié.');
const notFound = () => new ApiError(404, 'ADDITION_NOT_FOUND', 'Cet ajout n’existe plus.');
const stale = () => new ApiError(409, 'STALE_ADDITION', 'Cet ajout a changé. Recharge-le avant de reprendre.');
const decisions: readonly S4Decision[] = ['add', 'ignore', 'already_known', 'replace', 'annotate', 'deepen'];
const states: readonly MasteryState[] = ['not-started', 'discovery', 'fragile', 'in-progress', 'mastered', 'advanced'];
const origins: readonly AdditionOrigin[] = ['manual', 'request', 'deepen', 'domain', 'scheduled'];
const writes = new Map<string, Promise<void>>();
const unit = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 1;
const round = (value: number) => Math.round(value * 100) / 100;
const titleKey = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('fr');
const ids = (value: Record<string, unknown>, keys: string[]) => keys.every(key => typeof value[key] === 'string' && uuid.test(value[key] as string));

export function readTarget(value: unknown): EnrichmentTarget | undefined {
  if (!record(value)) return undefined;
  const size = Object.keys(value).length;
  if (value.kind === 'notion' && size === 5 && ids(value, ['domainId', 'courseId', 'sectionId', 'notionId']))
    return { kind: 'notion', domainId: value.domainId as string, courseId: value.courseId as string, sectionId: value.sectionId as string, notionId: value.notionId as string };
  if (value.kind === 'course' && size === 3 && ids(value, ['domainId', 'courseId']))
    return { kind: 'course', domainId: value.domainId as string, courseId: value.courseId as string };
  if (value.kind === 'domain' && size === 2 && ids(value, ['domainId'])) return { kind: 'domain', domainId: value.domainId as string };
  return undefined;
}

function readPlace(value: unknown): NotionPlace | undefined {
  if (!record(value) || !ids(value, ['domainId', 'courseId', 'sectionId', 'notionId'])) return undefined;
  return { domainId: value.domainId as string, courseId: value.courseId as string, sectionId: value.sectionId as string, notionId: value.notionId as string };
}

const sameTarget = (a: EnrichmentTarget, b: EnrichmentTarget) => a.kind === b.kind && a.domainId === b.domainId &&
  (a.kind === 'domain' || (a.kind === 'course' && b.kind === 'course' && a.courseId === b.courseId) || (a.kind === 'notion' && b.kind === 'notion' && a.notionId === b.notionId));

/**
 * E8-US13: the framing of a request. A free request (`strict`) whose subject says too little is refused so the learner
 * can make it precise; a manual search or a deepening takes the content's own title as subject.
 */
export function readFraming(value: unknown, strict = false): Framing {
  const vague = () => new ApiError(422, 'FRAMING_REQUIRED', 'Précise ta demande : un sujet d’au moins quelques mots, et si possible le périmètre, le niveau ou l’objectif.');
  if (!record(value) || Object.keys(value).some(key => !['subject', 'scope', 'level', 'goal', 'infoType'].includes(key)))
    throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'Le cadrage de la demande est invalide.');
  const field = (key: string, max: number) => {
    if (value[key] === undefined) return undefined;
    if (typeof value[key] !== 'string' || /[\u0000-\u001f\u007f]/u.test(value[key] as string) || (value[key] as string).length > max)
      throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'Un champ du cadrage est trop long ou contient des caractères non autorisés.');
    return (value[key] as string).replace(/\s+/gu, ' ').trim() || undefined;
  };
  const subject = field('subject', 300), scope = field('scope', 300), level = field('level', 100), goal = field('goal', 300);
  const infoType = value.infoType === undefined ? 'any' : infoTypes.find(item => item === value.infoType);
  if (!infoType) throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'Choisis un type d’information.');
  const letters = (subject ?? '').replace(/[^\p{L}\p{N}]/gu, '');
  if (letters.length < 2 || (strict && (letters.length < 3 || ((subject ?? '').split(' ').length < 2 && letters.length < 5 && !scope && !goal)))) throw vague();
  return { subject: subject!, ...(scope ? { scope } : {}), ...(level ? { level } : {}), ...(goal ? { goal } : {}), infoType };
}

function readSource(value: unknown): AdditionSource {
  const source = readS4Source({ ...(record(value) ? value : {}), relevance: 0 });
  if (!source) throw unreadable();
  const { url, domain, title, publishedAt, dateKnown, sourceType, reliabilityHint, freshnessHint } = source;
  return { url, domain, ...(title ? { title } : {}), ...(publishedAt ? { publishedAt } : {}), dateKnown, sourceType, reliabilityHint, freshnessHint };
}

function readBlock(value: unknown): NotionBlock {
  if (!record(value)) throw unreadable();
  if (value.kind === 'list' && Array.isArray(value.items) && value.items.every(item => typeof item === 'string' && item.length <= 1000) && Object.keys(value).length === 2)
    return { kind: 'list', items: value.items as string[] };
  if (['paragraph', 'heading', 'subheading', 'example', 'caution', 'quote'].includes(value.kind as string) && typeof value.text === 'string' && value.text.length <= 4000 && Object.keys(value).length === 2)
    return { kind: value.kind as 'paragraph', text: value.text };
  throw unreadable();
}

function readNotionSource(value: unknown): NotionSource {
  if (!record(value) || !['web', 'ai'].includes(value.kind as string) || typeof value.label !== 'string' || !value.label || value.label.length > 160 ||
    (value.url !== undefined && typeof value.url !== 'string') || (value.locator !== undefined && typeof value.locator !== 'string')) throw unreadable();
  return { kind: value.kind as 'web', label: value.label, ...(value.url !== undefined ? { url: value.url as string } : {}), ...(value.locator !== undefined ? { locator: value.locator as string } : {}) };
}

/** Strict reader of a stored addition: a file edited by hand is refused rather than half-trusted. */
export function readAddition(value: unknown): Addition {
  if (!record(value)) throw unreadable();
  const target = readTarget(value.target);
  const text = (key: string, max: number) => { const result = cleanText(value[key], max); if (!result || result !== value[key]) throw unreadable(); return result; };
  const r = value.relevance, f = value.framing;
  if (typeof value.id !== 'string' || !uuid.test(value.id) || !Number.isSafeInteger(value.revision) || (value.revision as number) < 1 || !target ||
    !origins.includes(value.origin as AdditionOrigin) || !decisions.includes(value.decision as S4Decision) ||
    !additionStatuses.includes(value.status as AdditionStatus) || (value.mode !== 'mock' && value.mode !== 'llm') || !unit(value.confidence) ||
    typeof value.lowConfidence !== 'boolean' || typeof value.newToReview !== 'boolean' || !['no', 'present', 'mastered'].includes(value.alreadyStudied as string) ||
    !record(r) || !unit(r.score) || !unit(r.link) || !(r.freshness === null || unit(r.freshness)) || !unit(r.reliability) || !unit(r.pedagogy) ||
    !Array.isArray(value.sources) || !value.sources.length || value.sources.length > 10 || !Array.isArray(value.related) || value.related.length > 30 ||
    typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) || typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)))
    throw unreadable();
  let framing: Framing;
  try { framing = readFraming(f); } catch { throw unreadable(); }
  const related = value.related.map(item => {
    const place = readPlace(record(item) ? { domainId: item.domainId, courseId: item.courseId, sectionId: item.sectionId, notionId: item.notionId } : null);
    if (!place || !record(item) || typeof item.name !== 'string' || !item.name || item.name.length > 160 || typeof item.course !== 'string' || item.course.length > 160 ||
      !(item.state === null || states.includes(item.state as MasteryState))) throw unreadable();
    return { ...place, name: item.name, course: item.course, state: item.state as MasteryState | null };
  });
  let integration: Addition['integration'];
  if (value.integration !== undefined) {
    const i = value.integration, place = readPlace(i);
    if (!place || !record(i) || !Array.isArray(i.blocks) || !i.blocks.length || i.blocks.length > 4 || !Array.isArray(i.sources) || i.sources.length > 11 ||
      typeof i.at !== 'string' || !Number.isFinite(Date.parse(i.at))) throw unreadable();
    integration = { ...place, blocks: i.blocks.map(readBlock), sources: i.sources.map(readNotionSource), at: i.at };
  }
  let question: Addition['question'];
  if (value.question !== undefined) {
    const q = value.question;
    if (!record(q) || typeof q.prompt !== 'string' || !q.prompt.trim() || q.prompt.length > 1000 || typeof q.answer !== 'string' || !q.answer.trim() || q.answer.length > 3000) throw unreadable();
    question = { prompt: q.prompt, answer: q.answer };
  }
  let tags: Addition['tags'];
  if (value.tags !== undefined) {
    if (!Array.isArray(value.tags) || value.tags.length > 10) throw unreadable();
    tags = value.tags.map(item => {
      if (!record(item) || typeof item.tagId !== 'string' || !uuid.test(item.tagId) || typeof item.label !== 'string' || !item.label || item.label.length > 80 ||
        typeof item.linked !== 'boolean') throw unreadable();
      return { tagId: item.tagId, label: item.label, linked: item.linked };
    });
  }
  return {
    id: value.id, revision: value.revision as number, target, origin: value.origin as AdditionOrigin, framing,
    decision: value.decision as S4Decision, title: text('title', 200), content: text('content', 3000), reason: text('reason', 2000),
    confidence: value.confidence as number, lowConfidence: value.lowConfidence,
    relevance: { score: r.score as number, link: r.link as number, freshness: r.freshness as number | null, reliability: r.reliability as number, pedagogy: r.pedagogy as number },
    related, alreadyStudied: value.alreadyStudied as Addition['alreadyStudied'], sources: value.sources.map(readSource),
    status: value.status as AdditionStatus, mode: value.mode, newToReview: value.newToReview,
    ...(integration ? { integration } : {}), ...(question ? { question } : {}), ...(tags ? { tags } : {}), createdAt: value.createdAt, updatedAt: value.updatedAt,
  };
}

const active = (item: Addition) => item.status !== 'rejected' && item.status !== 'deleted' && item.status !== 'hidden';
type NewAddition = Omit<Addition, 'id' | 'revision' | 'status' | 'newToReview' | 'createdAt' | 'updatedAt'>;

export type AdditionStore = {
  list(): Promise<Addition[]>;
  room(target: EnrichmentTarget): Promise<number>;
  /** Adds new additions, skipping a title already proposed for the same target and keeping what fits. */
  addAll(target: EnrichmentTarget, items: NewAddition[]): Promise<{ added: Addition[]; skipped: number; refused: number }>;
  update(id: string, expectedRevision: number, change: (item: Addition) => Partial<Addition>): Promise<Addition>;
};

export async function makeAdditionStore(dataDir: string, now = () => new Date()): Promise<AdditionStore> {
  const dir = join(await realpath(dataDir), 'enrichments');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) throw unreadable();
  const path = join(dir, 'additions.json');
  async function list(): Promise<Addition[]> {
    try {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 32 * 1024 * 1024 || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) throw unreadable();
        const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile()));
        if (!Array.isArray(value) || value.length > maxAdditions) throw unreadable();
        return value.map(readAddition);
      } finally { await handle.close(); }
    } catch (error) { if (record(error) && error.code === 'ENOENT') return []; throw unreadable(); }
  }
  async function write(next: Addition[]) {
    const temp = join(dir, '.additions-' + randomUUID());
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
  const roomIn = (current: Addition[], target: EnrichmentTarget) => Math.max(0, Math.min(
    maxAdditionsPerTarget - current.filter(item => active(item) && sameTarget(item.target, target)).length, maxAdditions - current.filter(active).length));
  return {
    list,
    room: async target => roomIn(await list(), target),
    addAll: (target, items) => serial(async () => {
      let current = await list();
      const seen = new Set(current.filter(item => sameTarget(item.target, target)).map(item => titleKey(item.title)));
      const at = now().toISOString(), fresh: Addition[] = [];
      let skipped = 0;
      for (const item of items) {
        const key = titleKey(item.title);
        if (seen.has(key)) { skipped++; continue; }
        seen.add(key);
        fresh.push(readAddition({ ...item, id: randomUUID(), revision: 1, status: 'proposed', newToReview: false, createdAt: at, updatedAt: at }));
      }
      const added = fresh.slice(0, roomIn(current, target));
      // Keeps the file bounded: the oldest rejected, deleted or hidden additions that were never integrated go first.
      let excess = current.length + added.length - maxAdditions;
      if (excess > 0) {
        const pruned = new Set(current.filter(item => !active(item) && !item.integration).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, excess).map(item => item.id));
        current = current.filter(item => !pruned.has(item.id));
        excess -= pruned.size;
      }
      const kept = excess > 0 ? added.slice(0, added.length - excess) : added;
      if (kept.length) await write([...current, ...kept]);
      return { added: kept, skipped, refused: fresh.length - kept.length };
    }),
    update: (id, expectedRevision, change) => serial(async () => {
      const current = await list();
      const index = current.findIndex(item => item.id === id);
      if (index < 0) throw notFound();
      const item = current[index]!;
      if (item.revision !== expectedRevision) throw stale();
      const next = readAddition({ ...item, ...change(item), revision: item.revision + 1, updatedAt: now().toISOString() });
      await write(current.map((entry, at) => at === index ? next : entry));
      return next;
    }),
  };
}

/** E8-US07: relevance combines the link to the content, freshness, indicative reliability and teaching value. */
export function relevanceOf(finding: { decision: S4Decision; confidence: number; sources: AdditionSource[] }, alreadyStudied: Addition['alreadyStudied']): Relevance {
  const dated = finding.sources.map(source => source.freshnessHint).filter((value): value is number => value !== null);
  const freshness = dated.length ? Math.max(...dated) : null;
  const reliability = Math.max(...finding.sources.map(source => source.reliabilityHint));
  const base = { add: 1, deepen: 1, replace: 0.9, annotate: 0.7, already_known: 0.2, ignore: 0 }[finding.decision];
  const pedagogy = alreadyStudied === 'mastered' ? base * 0.5 : alreadyStudied === 'present' ? Math.min(base, 0.3) : base;
  const score = 0.4 * finding.confidence + 0.2 * (freshness ?? 0.5) + 0.2 * reliability + 0.2 * pedagogy;
  return { score: round(score), link: round(finding.confidence), freshness: freshness === null ? null : round(freshness), reliability: round(reliability), pedagogy: round(pedagogy) };
}

export type KnownNotion = NotionPlace & { name: string; course: string; text: string; state: MasteryState | null };
type TargetContext = { domain: string; level?: string; title: string; text?: string; known: KnownNotion[] };
type Options = {
  client?: S4Client;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  /** The target's names and the notions sent to S4 as known context (at most 30, with their mastery). */
  readTarget: (target: EnrichmentTarget) => Promise<TargetContext>;
  readNotion: (place: NotionPlace) => Promise<Notion>;
  /** Where the notion is now (it may have moved to another section), or null when it no longer exists. */
  locateNotion: (place: NotionPlace) => Promise<NotionPlace | null>;
  removeNotion: (place: NotionPlace, expectedRevision: number) => Promise<unknown>;
  writeNotion: (place: NotionPlace, change: { expectedRevision: number; blocks: NotionBlock[]; sources: NotionSource[] }) => Promise<Notion>;
  createNotion: (section: { domainId: string; courseId: string; sectionId: string }, name: string) => Promise<Notion>;
  /** E8-US11: writes a revision question from an addition. */
  makeQuestion?: (addition: Addition, signal: AbortSignal) => Promise<{ prompt: string }>;
  /** E8-US14: the tag store, reached lazily. */
  tags?: () => Pick<TagStore, 'list' | 'applySuggestedToNotion' | 'associate'>;
  now?: () => Date;
};

/**
 * E8-US14: the tags proposed for an integrated addition: one that gathers every enriched content, and one for the
 * subject of the request. Each is compared with the visible tags of the same label (homonyms) by its context.
 */
export function tagSuggestions(addition: Addition) {
  const subject = cut(addition.framing.subject, 60);
  return [
    { label: 'Enrichissement IA', context: 'Contenus complétés par une recherche web proposée par l’IA et validée par l’apprenant.' },
    { label: subject, context: 'Ajouts IA sur « ' + subject + ' » (' + { any: 'tout type', complement: 'compléments', update: 'nouveautés', example: 'exemples' }[addition.framing.infoType] + ').' },
  ];
}

const capability = '/api/enrichments/capability';
const searchRoute = '/api/enrichments/search';
const itemRoute = /^\/api\/enrichments\/([a-f0-9-]{36})$/u;
const integrateRoute = /^\/api\/enrichments\/([a-f0-9-]{36})\/integrate$/u;
const questionRoute = /^\/api\/enrichments\/([a-f0-9-]{36})\/question$/u;
const tagsRoute = /^\/api\/enrichments\/([a-f0-9-]{36})\/tags$/u;
const tagRemoveRoute = /^\/api\/enrichments\/([a-f0-9-]{36})\/tags\/remove$/u;

async function json(req: IncomingMessage, readBody: Options['readBody']): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande au format JSON.');
  let body: unknown;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
  catch (error) { if (error instanceof ApiError) throw error; body = null; }
  if (!record(body)) throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'La demande d’enrichissement est invalide.');
  return body;
}

const sameBlock = (a: NotionBlock, b: NotionBlock) => JSON.stringify(a) === JSON.stringify(b);
const sameSource = (a: NotionSource, b: NotionSource) => a.kind === b.kind && a.label === b.label && a.url === b.url && a.locator === b.locator;
/** One line of at most `max` characters, NFC as the notion store keeps it, never splitting a surrogate pair. */
const cut = (text: string, max: number) => {
  const value = text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (value.length <= max) return value;
  const head = value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/u, '');
  return head.trimEnd() + '…';
};

/** The blocks and source lines an addition puts into a notion. The `ai` line keeps every integrated addition identifiable. */
export function integrationOf(addition: Addition, at: Date): { blocks: NotionBlock[]; sources: NotionSource[] } {
  const day = at.toISOString().slice(0, 10);
  return {
    // NFC like the notion store, so the blocks are found again to take them out.
    blocks: [{ kind: 'subheading', text: addition.title.normalize('NFC') }, { kind: 'paragraph', text: addition.content.normalize('NFC') }],
    sources: [
      { kind: 'ai', label: cut('Ajout IA : ' + addition.title, 160), locator: 'Enrichissement ' + addition.id.slice(0, 8) + ' du ' + day + ' (recherche web S4)' },
      ...addition.sources.slice(0, 3).map(source => ({ kind: 'web' as const, label: cut(source.title ?? source.domain, 160), url: source.url,
        locator: 'Source de l’ajout ' + addition.id.slice(0, 8) + (source.publishedAt ? ', publiée le ' + source.publishedAt : '') })),
    ],
  };
}

/** Takes an integration's blocks and source lines out of a notion, when they are still there unchanged. */
export function withoutIntegration(notion: Pick<Notion, 'blocks' | 'sources'>, integration: NonNullable<Addition['integration']>) {
  const size = integration.blocks.length;
  let start = -1;
  for (let at = notion.blocks.length - size; at >= 0; at--)
    if (integration.blocks.every((block, offset) => sameBlock(block, notion.blocks[at + offset]!))) { start = at; break; }
  if (start < 0) return null;
  return {
    blocks: [...notion.blocks.slice(0, start), ...notion.blocks.slice(start + size)],
    sources: notion.sources.filter(source => !integration.sources.some(added => sameSource(added, source))),
  };
}

export function makeEnrichments(store: AdditionStore, options: Options) {
  const now = options.now ?? (() => new Date());
  let inFlight = false;

  async function search(body: Record<string, unknown>, signal: AbortSignal) {
    if (!options.client) throw new ApiError(503, 'RESEARCH_UNAVAILABLE', 'La recherche externe (S4) n’est pas activée sur ce serveur.');
    if (Object.keys(body).some(key => !['target', 'framing', 'origin'].includes(key)))
      throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'La demande d’enrichissement est invalide.');
    const target = readTarget(body.target);
    const origin = body.origin === undefined ? 'manual' : (['manual', 'request', 'deepen', 'domain'] as const).find(item => item === body.origin);
    if (!target || !origin) throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'Choisis une notion, un cours ou un domaine à enrichir.');
    return await run(target, readFraming(body.framing, origin === 'request'), origin, signal);
  }

  async function run(target: EnrichmentTarget, framing: Framing, origin: AdditionOrigin, signal: AbortSignal) {
    const client = options.client;
    if (!client) throw new ApiError(503, 'RESEARCH_UNAVAILABLE', 'La recherche externe (S4) n’est pas activée sur ce serveur.');
    const context = await options.readTarget(target);
    if (await store.room(target) <= 0)
      throw new ApiError(409, 'ADDITIONS_TARGET_FULL', 'Ce contenu a déjà trop d’ajouts en attente. Rejette ou masque ceux qui ne servent plus.');
    if (inFlight) throw new ApiError(429, 'RESEARCH_BUSY', 'Une recherche externe est déjà en cours. Réessaie dans un instant.');
    inFlight = true;
    try {
      const wanted = { any: undefined, complement: 'informations complémentaires', update: 'nouveautés et mises à jour récentes', example: 'exemples concrets et cas pratiques' }[framing.infoType];
      const goal = [framing.goal, wanted && 'Type d’information recherché : ' + wanted, framing.scope && 'Périmètre : ' + framing.scope].filter(Boolean).join('. ');
      const level = framing.level ?? context.level;
      const result = await client.propose({
        target: { topic: framing.subject.slice(0, 300), ...(context.text ? { text: context.text.slice(0, 8000) } : {}) },
        intent: framing.infoType === 'update' ? 'find_updates' : 'deepen', filters: { language: 'fr' },
        context: { domain: context.domain.slice(0, 200), ...(level ? { level: level.slice(0, 100) } : {}), ...(goal ? { goal: goal.slice(0, 500) } : {}) },
        ...(context.known.length ? { knownContext: context.known.slice(0, 30).map(item => ({ id: item.notionId, title: item.name.slice(0, 300), text: item.text.slice(0, 1500) || item.name })) } : {}),
      }, signal);
      const known = new Map(context.known.map(item => [item.notionId, item]));
      const items: NewAddition[] = result.findings.map(finding => {
        const related = finding.relatedKnownIds.flatMap(id => { const item = known.get(id); return item ? [item] : []; })
          .map(({ text: _text, ...item }) => ({ ...item, name: item.name.slice(0, 160), course: item.course.slice(0, 160) }));
        const mastered = related.some(item => item.state === 'mastered' || item.state === 'advanced');
        const alreadyStudied: Addition['alreadyStudied'] = finding.decision === 'already_known' ? (mastered ? 'mastered' : 'present') : 'no';
        const sources = finding.sources.map(({ excerpt: _excerpt, relevance: _relevance, ...source }) => source);
        return {
          target, origin, framing, decision: finding.decision, title: finding.title, content: finding.content, reason: finding.reason,
          confidence: finding.confidence, lowConfidence: finding.lowConfidence, relevance: relevanceOf({ ...finding, sources }, alreadyStudied),
          related, alreadyStudied, sources, mode: client.mode,
        };
      });
      const { added, skipped, refused } = await store.addAll(target, items);
      const limits = [...result.limits, ...(result.findings.length ? [] : ['Aucune source pertinente n’a été trouvée pour cette demande.']),
        ...(result.dropped ? [result.dropped + ' proposition(s) incomplète(s) écartée(s).'] : []),
        ...(refused ? [refused + ' proposition(s) non enregistrée(s) : trop d’ajouts en attente sur ce contenu.'] : [])];
      return { added, skipped, limits, consulted: result.consultedSources.length, mode: client.mode };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof S4Error) {
        if (error.code === 'TIMEOUT') throw new ApiError(504, 'RESEARCH_TIMEOUT', 'La recherche externe n’a pas répondu à temps. Tu peux relancer.');
        if (error.code === 'NOT_CONFIGURED') throw new ApiError(503, 'RESEARCH_NOT_CONFIGURED', 'S4 n’a pas de clé de recherche web ou de modèle configuré.');
      }
      throw new ApiError(502, 'RESEARCH_FAILED', 'La recherche externe n’a pas abouti. Tu peux relancer.');
    } finally { inFlight = false; }
  }

  function filter(url: URL, all: Addition[]) {
    const p = url.searchParams, keys = [...p.keys()].sort().join(',');
    const id = (name: string) => { const value = p.get(name); if (!value || !uuid.test(value)) throw new ApiError(400, 'INVALID_ENRICHMENT_SCOPE', 'Choisis une notion, un cours ou un domaine.'); return value; };
    const touches = (item: Addition, test: (place: NotionPlace) => boolean) => (item.integration && test(item.integration)) || item.related.some(test);
    if (keys === 'courseId,domainId,notionId,sectionId') {
      const notionId = id('notionId'); id('domainId'); id('courseId'); id('sectionId');
      return all.filter(item => (item.target.kind === 'notion' && item.target.notionId === notionId) || touches(item, place => place.notionId === notionId));
    }
    if (keys === 'courseId,domainId') {
      const domainId = id('domainId'), courseId = id('courseId');
      return all.filter(item => (item.target.kind !== 'domain' && item.target.domainId === domainId && item.target.courseId === courseId) ||
        touches(item, place => place.courseId === courseId));
    }
    if (keys === 'domainId') { const domainId = id('domainId'); return all.filter(item => item.target.domainId === domainId || touches(item, place => place.domainId === domainId)); }
    // E16-US11: every proposal still waiting for the learner, across the library.
    if (keys === 'status' && p.get('status') === 'proposed') return all.filter(item => item.status === 'proposed');
    throw new ApiError(400, 'INVALID_ENRICHMENT_SCOPE', 'Choisis une notion, un cours ou un domaine.');
  }

  /** Takes an integrated addition out of its notion. Returns false when the learner changed those blocks meanwhile. */
  async function unintegrate(addition: Addition) {
    const integration = addition.integration!;
    try {
      const place = await options.locateNotion(integration);
      if (!place) return false;
      const notion = await options.readNotion(place);
      const next = withoutIntegration(notion, integration);
      if (!next) return false;
      await options.writeNotion(place, { expectedRevision: notion.revision, ...next });
      return true;
    } catch { return false; }
  }

  async function patch(id: string, body: Record<string, unknown>) {
    if (!Number.isSafeInteger(body.expectedRevision) || Object.keys(body).some(key => !['expectedRevision', 'status', 'title', 'content', 'newToReview'].includes(key)))
      throw new ApiError(400, 'INVALID_ADDITION_CHANGE', 'La modification de l’ajout est invalide.');
    const current = (await store.list()).find(item => item.id === id);
    if (!current) throw notFound();
    if (current.revision !== body.expectedRevision) throw stale();
    const expectedRevision = body.expectedRevision as number;
    if (body.newToReview !== undefined) {
      if (typeof body.newToReview !== 'boolean' || Object.keys(body).length !== 2) throw new ApiError(400, 'INVALID_ADDITION_CHANGE', 'La modification de l’ajout est invalide.');
      if (current.status !== 'integrated') throw new ApiError(409, 'ADDITION_NOT_INTEGRATED', 'Intègre d’abord cet ajout dans une notion pour le réviser.');
      return { addition: await store.update(id, expectedRevision, () => ({ newToReview: body.newToReview as boolean })) };
    }
    if (body.title !== undefined || body.content !== undefined) {
      // E8-US09: an addition can be modified before it is integrated; once integrated, the notion itself is edited.
      if (body.status !== undefined) throw new ApiError(400, 'INVALID_ADDITION_CHANGE', 'Modifie le texte ou le statut, pas les deux à la fois.');
      if (current.status === 'integrated' || current.status === 'deleted')
        throw new ApiError(409, 'ADDITION_LOCKED', 'Cet ajout est déjà intégré ou supprimé : modifie directement la notion.');
      const title = body.title === undefined ? current.title : cleanText(body.title, 200), content = body.content === undefined ? current.content : cleanText(body.content, 3000);
      if (!title || !content || (typeof body.title === 'string' && body.title.length > 200) || (typeof body.content === 'string' && body.content.length > 3000))
        throw new ApiError(400, 'INVALID_ADDITION_CHANGE', 'Le titre (200 caractères) et le contenu (3 000 caractères) sont obligatoires.');
      return { addition: await store.update(id, expectedRevision, () => ({ title, content, status: 'modified' })) };
    }
    const status = (['proposed', 'validated', 'hidden', 'rejected', 'deleted'] as const).find(value => value === body.status);
    if (!status) throw new ApiError(400, 'INVALID_ADDITION_STATUS', 'Choisis un statut : proposé, validé, masqué, rejeté ou supprimé.');
    if (current.status === 'deleted') throw new ApiError(409, 'ADDITION_LOCKED', 'Cet ajout est supprimé.');
    if (current.status === 'integrated' && status !== 'hidden' && status !== 'deleted')
      throw new ApiError(409, 'ADDITION_INTEGRATED', 'Cet ajout est intégré : masque-le ou supprime-le pour le retirer de la notion.');
    // The status changes first (checked against its revision, serialized): a notion that cannot be cleaned afterwards
    // keeps the blocks and the learner is told, rather than blocks vanishing from an addition still marked integrated.
    const addition = await store.update(id, expectedRevision, item => {
      if (item.status === 'integrated' && status !== 'hidden' && status !== 'deleted') throw stale();
      return { status, ...(item.status === 'integrated' ? { newToReview: false } : {}) };
    });
    if (current.status !== 'integrated') return { addition };
    const notionChanged = await unintegrate(current);
    if (!current.tags?.length) return { addition, notionChanged };
    // The tags this addition linked leave the notion with its blocks; links the learner had made stay.
    await unlinkTags(current, current.tags.filter(tag => tag.linked).map(tag => tag.tagId));
    return { addition: await store.update(id, addition.revision, () => ({ tags: [] })), notionChanged };
  }

  async function integrate(id: string, body: Record<string, unknown>) {
    const keys = Object.keys(body);
    const place = readPlace(body.notion), section = record(body.section) && ids(body.section, ['domainId', 'courseId', 'sectionId']) && Object.keys(body.section).length === 3
      ? { domainId: body.section.domainId as string, courseId: body.section.courseId as string, sectionId: body.section.sectionId as string } : undefined;
    if (!Number.isSafeInteger(body.expectedRevision) || keys.length !== 2 || (!place === !section) ||
      (place && Object.keys(body.notion as object).length !== 4))
      throw new ApiError(400, 'INVALID_ADDITION_INTEGRATION', 'Choisis la notion où intégrer cet ajout, ou une section pour en créer une.');
    const current = (await store.list()).find(item => item.id === id);
    if (!current) throw notFound();
    if (current.revision !== body.expectedRevision) throw stale();
    if (current.status === 'integrated' || current.status === 'deleted' || current.status === 'rejected')
      throw new ApiError(409, 'ADDITION_LOCKED', 'Cet ajout est déjà intégré, rejeté ou supprimé.');
    const at = now();
    const added = integrationOf(current, at);
    let notion: Notion, destination: NotionPlace, created: Notion | undefined;
    // Only the source lines this integration really adds are recorded, so taking it out never removes another one.
    let recorded: { blocks: NotionBlock[]; sources: NotionSource[] };
    if (place) {
      destination = place;
      const existing = await options.readNotion(place);
      if (existing.blocks.length + added.blocks.length > 100) throw new ApiError(409, 'NOTION_BLOCKS_FULL', 'Cette notion a déjà trop de blocs pour accueillir l’ajout.');
      const fresh = added.sources.filter(source => !existing.sources.some(other => sameSource(other, source)));
      if (existing.sources.length + fresh.length > 30) throw new ApiError(409, 'NOTION_SOURCES_FULL', 'Cette notion a déjà trop de sources pour accueillir l’ajout.');
      recorded = { blocks: added.blocks, sources: fresh };
      notion = await options.writeNotion(place, { expectedRevision: existing.revision, blocks: [...existing.blocks, ...added.blocks], sources: [...existing.sources, ...fresh] });
    } else {
      created = await options.createNotion(section!, cut(current.title, 160));
      destination = { ...section!, notionId: created.id };
      recorded = added;
      try { notion = await options.writeNotion(destination, { expectedRevision: created.revision, ...added }); }
      catch (error) { await options.removeNotion(destination, created.revision).catch(() => {}); throw error; }
    }
    const integration = { ...destination, ...recorded, at: at.toISOString() };
    try {
      const addition = await store.update(id, current.revision, item => {
        if (item.status === 'integrated' || item.status === 'deleted' || item.status === 'rejected') throw stale();
        return { status: 'integrated', integration };
      });
      return { addition, notion: { ...destination, revision: notion.revision } };
    } catch (error) {
      // The addition changed meanwhile: the notion keeps nothing it does not track, and a notion made for it goes away.
      if (created) await options.removeNotion(destination, notion.revision).catch(() => {});
      else {
        const next = withoutIntegration(notion, integration);
        if (next) await options.writeNotion(destination, { expectedRevision: notion.revision, ...next }).catch(() => {});
      }
      throw error;
    }
  }

  async function unlinkTags(addition: Addition, tagIds: string[]) {
    const tagStore = options.tags?.();
    if (!tagStore || !addition.integration || !tagIds.length) return;
    const place = await options.locateNotion(addition.integration).catch(() => null);
    if (!place) return;
    const target = { kind: 'notion' as const, id: place.notionId, domainId: place.domainId, courseId: place.courseId, sectionId: place.sectionId };
    for (const tagId of tagIds) {
      // A tag deleted or merged meanwhile is already unlinked.
      try { await tagStore.associate(target, tagId, false); }
      catch (error) { if (!(error instanceof ApiError && (error.status === 404 || error.status === 410))) throw error; }
    }
  }

  async function integrated(id: string) {
    const addition = (await store.list()).find(item => item.id === id);
    if (!addition) throw notFound();
    if (addition.status !== 'integrated' || !addition.integration) throw new ApiError(409, 'ADDITION_NOT_INTEGRATED', 'Intègre d’abord cet ajout dans une notion pour le classer par tags.');
    const tagStore = options.tags?.();
    if (!tagStore) throw new ApiError(503, 'TAGS_UNAVAILABLE', 'Les tags ne sont pas disponibles sur ce serveur.');
    const place = await options.locateNotion(addition.integration);
    if (!place) throw new ApiError(404, 'NOTION_NOT_FOUND', 'La notion de cet ajout n’existe plus.');
    return { addition, tagStore, place, target: { kind: 'notion' as const, id: place.notionId, domainId: place.domainId, courseId: place.courseId, sectionId: place.sectionId } };
  }

  async function describeTags(id: string) {
    const { addition, tagStore, place } = await integrated(id);
    const all = await tagStore.list();
    return {
      suggestions: tagSuggestions(addition).map(suggestion => {
        const { exact, version } = comparePlanTag(suggestion, all, place.domainId, place.courseId);
        const norm = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
        const homonyms = all.filter(tag => norm(tag.label) === norm(suggestion.label) && (tag.scope.kind === 'global' || (tag.scope.domainId === place.domainId &&
          (tag.scope.kind === 'domain' || tag.scope.courseId === place.courseId))));
        homonyms.sort((a, b) => Number(exact.some(tag => tag.id === b.id)) - Number(exact.some(tag => tag.id === a.id)));
        return {
          ...suggestion, comparisonVersion: version, applied: addition.tags?.some(tag => exact.some(other => other.id === tag.tagId)) ?? false,
          // Reuse only when exactly one visible tag has the same label and context; several make the ambiguity visible.
          choice: exact.length === 1 ? 'reuse' as const : exact.length === 0 ? 'create' as const : null,
          candidates: homonyms.slice(0, 5).map(tag => ({ id: tag.id, label: tag.label, description: tag.description, scope: tag.scope.kind, sameContext: exact.some(other => other.id === tag.id) })),
        };
      }),
    };
  }

  async function applyTag(id: string, body: Record<string, unknown>) {
    if (!Number.isSafeInteger(body.expectedRevision) || typeof body.label !== 'string' || typeof body.comparisonVersion !== 'string' ||
      (body.choice !== 'reuse' && body.choice !== 'create') || Object.keys(body).length !== 4)
      throw new ApiError(400, 'INVALID_ADDITION_TAG', 'Choisis un tag proposé et confirme sa réutilisation ou sa création.');
    const { addition, tagStore, target } = await integrated(id);
    if (addition.revision !== body.expectedRevision) throw stale();
    const suggestion = tagSuggestions(addition).find(item => item.label === body.label);
    if (!suggestion) throw new ApiError(400, 'INVALID_ADDITION_TAG', 'Ce tag n’est pas proposé pour cet ajout.');
    const saved = await tagStore.applySuggestedToNotion(target, suggestion, body.choice, body.comparisonVersion, async () => {
      const latest = (await store.list()).find(item => item.id === id);
      if (latest?.revision !== addition.revision) throw stale();
    });
    let updated: Addition;
    try {
      updated = await store.update(id, addition.revision, item => ({
        tags: [...(item.tags ?? []).filter(tag => tag.tagId !== saved.tag.id), { tagId: saved.tag.id, label: saved.tag.label, linked: !saved.replayed }].slice(-10),
      }));
    } catch (error) {
      // The addition changed meanwhile: a link it just made does not stay behind unknown to it.
      if (!saved.replayed) await unlinkTags(addition, [saved.tag.id]).catch(() => {});
      throw error;
    }
    return { addition: updated, tag: { id: saved.tag.id, label: saved.tag.label, created: saved.created } };
  }

  async function removeTag(id: string, body: Record<string, unknown>) {
    if (!Number.isSafeInteger(body.expectedRevision) || typeof body.tagId !== 'string' || !uuid.test(body.tagId) || Object.keys(body).length !== 2)
      throw new ApiError(400, 'INVALID_ADDITION_TAG', 'Choisis le tag à retirer.');
    const { addition } = await integrated(id);
    if (addition.revision !== body.expectedRevision) throw stale();
    const recorded = addition.tags?.find(tag => tag.tagId === body.tagId);
    if (!recorded) throw new ApiError(404, 'ADDITION_TAG_NOT_FOUND', 'Ce tag n’a pas été ajouté par cet ajout.');
    // The tag itself stays (other contents may use it): only the link this addition made goes, and the addition is kept.
    if (recorded.linked) await unlinkTags(addition, [recorded.tagId]);
    return { addition: await store.update(id, addition.revision, item => ({ tags: (item.tags ?? []).filter(tag => tag.tagId !== body.tagId) })) };
  }

  const handler = async (req: IncomingMessage, res: ServerResponse, release?: () => void): Promise<unknown> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (!url.pathname.startsWith('/api/enrichments')) return null;
    const tagged = tagsRoute.exec(url.pathname);
    if (tagged && req.method === 'GET' && !url.search) return await describeTags(tagged[1]!);
    if (tagged && req.method === 'POST') return await applyTag(tagged[1]!, await json(req, options.readBody));
    const untagged = tagRemoveRoute.exec(url.pathname);
    if (untagged && req.method === 'POST') return await removeTag(untagged[1]!, await json(req, options.readBody));
    if (req.method === 'GET' && url.pathname === capability && !url.search)
      return { enabled: !!options.client, mode: options.client?.mode ?? null, questions: !!options.makeQuestion };
    if (req.method === 'GET' && url.pathname === '/api/enrichments') return { additions: filter(url, await store.list()) };
    if (req.method === 'POST' && url.pathname === searchRoute) {
      if (url.search) throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'La recherche n’accepte pas de paramètre dans l’adresse.');
      const body = await json(req, options.readBody);
      release?.();
      const controller = new AbortController(), abort = () => controller.abort();
      res.once('close', abort);
      try { return await search(body, controller.signal); } finally { res.removeListener('close', abort); }
    }
    const item = itemRoute.exec(req.url ?? '');
    if (item && req.method === 'PATCH') return await patch(item[1]!, await json(req, options.readBody));
    const integration = integrateRoute.exec(req.url ?? '');
    if (integration && req.method === 'POST') return await integrate(integration[1]!, await json(req, options.readBody));
    const question = questionRoute.exec(req.url ?? '');
    if (question && req.method === 'POST') {
      if (!options.makeQuestion) throw new ApiError(503, 'ADDITION_QUESTION_UNAVAILABLE', 'La génération de questions par l’IA (S3) n’est pas activée sur ce serveur.');
      const body = await json(req, options.readBody);
      if (!Number.isSafeInteger(body.expectedRevision) || Object.keys(body).length !== 1)
        throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'La demande de question est invalide.');
      const addition = (await store.list()).find(entry => entry.id === question[1]);
      if (!addition) throw notFound();
      if (addition.revision !== body.expectedRevision) throw stale();
      if (addition.status === 'deleted' || addition.status === 'rejected') throw new ApiError(409, 'ADDITION_LOCKED', 'Cet ajout est rejeté ou supprimé.');
      release?.();
      const controller = new AbortController(), abort = () => controller.abort();
      res.once('close', abort);
      let made: { prompt: string };
      try { made = await options.makeQuestion(addition, controller.signal); }
      catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(502, 'ADDITION_QUESTION_FAILED', 'L’IA n’a pas pu écrire la question. Tu peux relancer.');
      } finally { res.removeListener('close', abort); }
      return { addition: await store.update(addition.id, addition.revision, () => ({ question: { prompt: made.prompt, answer: addition.content } })) };
    }
    return null;
  };
  /** E8-US03: the same search, run by a schedule. */
  return Object.assign(handler, { run });
}
