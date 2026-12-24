import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  chapterWritingLimits, checkWrittenChapter, readChapterWritingInput, type ChapterWritingInput, type WrittenSection,
} from '../../s3/src/chapter-writing.ts';
import type { TutorLevel } from '../../s3/src/tutor.ts';
import { ApiError } from './model.ts';
import type { Notion } from './notions.ts';

const writeRoute = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/chapters\/([a-f0-9-]{36})\/write$/u;
const statusRoute = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/writing$/u;
const capability = '/api/chapter-writing';
const responseLimit = 256 * 1024;
/** Notions written by one request: more would not fit in the model's deadline, the client simply asks again. */
const notionsPerCall = 8, newNotionsPerSection = 4;
const clip = (text: string, max: number) => { const cut = text.slice(0, max); return (/[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut).trim(); };
const plain = (text: string) => text.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ').replace(/\r\n?/gu, '\n').trim();
const line = (text: string) => clip(plain(text).replace(/\s+/gu, ' '), chapterWritingLimits.line);

type Section = { id: string; name: string; notions: Notion[] };
type Chapter = { id: string; name: string; objective: string; sections: Section[] };
type Course = { name: string; level: TutorLevel; chapters: Chapter[] };
type Options = {
  port?: number;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  /** The course's chapters in reading order with their sections and notions. */
  readCourse: (domainId: string, courseId: string) => Promise<Course>;
  /** The document passages a section was made from ('' when there is none or the document changed). */
  readExcerpt: (domainId: string, courseId: string, sectionId: string) => Promise<string>;
  addSection: (domainId: string, courseId: string, chapterId: string, name: string) => Promise<{ id: string }>;
  addNotion: (domainId: string, courseId: string, sectionId: string, fields: Record<string, unknown>) => Promise<unknown>;
  updateNotion: (domainId: string, courseId: string, sectionId: string, notionId: string, patch: Record<string, unknown>) => Promise<unknown>;
};

/** A notion that has no explanation and no written block: it can only be read as a name or a one-line definition.
 * One whose source list is full (30) is left out, since the AI's text could not be marked as such. */
export const needsWriting = (notion: Notion) => !notion.explanation.trim() && !notion.blocks.length && notion.sources.length < 30;
/** What is left to write in a chapter: empty sections (or the whole chapter) and notions without an explanation. */
const missing = (chapter: Chapter) => chapter.sections.length
  ? chapter.sections.reduce((sum, section) => sum + (section.notions.length ? section.notions.filter(needsWriting).length : 1), 0) : 1;

function post(port: number, input: ChapterWritingInput, signal: AbortSignal) {
  return new Promise<WrittenSection[]>((resolve, reject) => {
    const body = JSON.stringify(input), time = AbortSignal.timeout(115_000);
    const req = http.request({
      host: '127.0.0.1', family: 4, port, method: 'POST', path: '/chapter/write', agent: false, signal: AbortSignal.any([signal, time]),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-knowledge-s3-mode': 'model' },
    });
    const fail = (code: string) => { reject(Object.assign(new Error(code), { code })); req.destroy(); };
    req.on('error', () => fail(time.aborted ? 'TIMEOUT' : 'UNAVAILABLE'));
    req.on('response', res => {
      res.on('error', () => fail('UNAVAILABLE'));
      if (res.statusCode === 504) return fail('TIMEOUT');
      if (res.statusCode !== 200) return fail('UNAVAILABLE');
      if (res.headers['x-knowledge-s3-mode'] !== 'model' ||
        res.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') return fail('INVALID_RESPONSE');
      const chunks: Buffer[] = []; let total = 0;
      res.on('data', (chunk: Buffer) => { total += chunk.byteLength; if (total > responseLimit) { res.destroy(); fail('INVALID_RESPONSE'); } else chunks.push(chunk); });
      res.on('end', () => {
        try {
          const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total))) as Record<string, unknown>;
          const sections = value && typeof value === 'object' && Object.keys(value).length === 2 && value.mode === 'model'
            ? checkWrittenChapter(value.sections, input) : null;
          if (!sections) return fail('INVALID_RESPONSE');
          resolve(sections);
        } catch { fail('INVALID_RESPONSE'); }
      });
    });
    req.end(body);
  });
}

/**
 * `GET /api/domains/:d/courses/:c/writing` says how much of each chapter is still to write.
 * `POST /api/domains/:d/courses/:c/chapters/:ch/write` with `{}` asks S3's model to write it: missing sections and notions,
 * then the explanation and example of the notions that have none. Only empty fields are filled: a text the learner or
 * their document already gave is never replaced, and everything written is marked with an AI source. A large chapter is
 * written in several requests: `remaining` tells whether to ask again.
 */
export function makeChapterWriting({ port, readBody, readCourse, readExcerpt, addSection, addNotion, updateNotion }: Options) {
  const writing = new Set<string>();
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === capability) return { enabled: port !== undefined };
    const status = req.method === 'GET' ? statusRoute.exec(req.url ?? '') : null;
    if (status) {
      const course = await readCourse(status[1]!, status[2]!);
      return { enabled: port !== undefined, chapters: course.chapters.map(chapter => ({ chapterId: chapter.id, missing: missing(chapter) })) };
    }
    const scope = req.method === 'POST' ? writeRoute.exec(req.url ?? '') : null;
    if (!scope) return null;
    if (port === undefined) throw new ApiError(503, 'CHAPTER_WRITING_UNAVAILABLE', 'L’écriture des cours par l’IA n’est pas activée.');
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
      throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande au format JSON.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
    catch (error) { if (error instanceof ApiError) throw error; body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
      throw new ApiError(400, 'INVALID_CHAPTER_WRITING_REQUEST', 'La demande d’écriture doit être un objet JSON vide.');
    const [, domainId, courseId, chapterId] = scope as unknown as [string, string, string, string];
    const course = await readCourse(domainId, courseId), chapter = course.chapters.find(item => item.id === chapterId);
    if (!chapter) throw new ApiError(404, 'CHAPTER_NOT_FOUND', 'Ce chapitre n’existe pas dans ce cours.');
    // Take the sections in reading order until the call is full; each keeps the notions chosen for this call.
    const chosen: Array<{ section: Section; notions: Notion[] }> = [];
    let room = notionsPerCall;
    for (const section of chapter.sections) {
      if (room <= 0 || chosen.length >= chapterWritingLimits.sections) break;
      if (!section.notions.length) {
        if (room < newNotionsPerSection && chosen.length) break;
        chosen.push({ section, notions: [] }); room -= newNotionsPerSection; continue;
      }
      const todo = section.notions.filter(needsWriting).slice(0, Math.min(room, chapterWritingLimits.notionsPerSection));
      if (todo.length) { chosen.push({ section, notions: todo }); room -= todo.length; }
    }
    if (chapter.sections.length && !chosen.length) return { sections: 0, notions: 0, completed: 0, remaining: 0 };
    if (writing.has(chapterId)) throw new ApiError(429, 'CHAPTER_WRITING_BUSY', 'Ce chapitre est déjà en cours d’écriture. Réessaie dans un instant.');
    writing.add(chapterId);
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      const sections = [];
      for (const { section, notions } of chosen) sections.push({
        name: line(section.name), excerpt: clip(plain(await readExcerpt(domainId, courseId, section.id)), chapterWritingLimits.excerpt),
        notions: notions.map(notion => ({ name: line(notion.name), definition: clip(plain(notion.definition), chapterWritingLimits.inputDefinition) })),
      });
      const input = readChapterWritingInput({
        course: line(course.name), chapter: line(chapter.name), objective: clip(plain(chapter.objective), chapterWritingLimits.objective), level: course.level,
        otherChapters: course.chapters.filter(item => item.id !== chapterId).map(item => line(item.name)).filter(Boolean).slice(0, chapterWritingLimits.otherChapters),
        sections,
      });
      if (!input) throw new ApiError(422, 'CHAPTER_WRITING_UNUSABLE', 'Le contenu de ce chapitre ne peut pas être envoyé à l’IA.');
      let written: WrittenSection[];
      try { written = await post(port, input, controller.signal); }
      catch (error) {
        if ((error as { code?: unknown }).code === 'TIMEOUT')
          throw new ApiError(504, 'CHAPTER_WRITING_TIMEOUT', 'L’IA n’a pas répondu à temps. Tu peux relancer l’écriture : ce qui est déjà écrit est gardé.');
        throw new ApiError(502, 'CHAPTER_WRITING_FAILED', 'L’IA n’a pas pu écrire ce chapitre. Tu peux relancer l’écriture.');
      }
      const source = { kind: 'ai', label: 'Assistant IA, ' + new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) + ' (cours rédigé)' };
      const count = { sections: 0, notions: 0, completed: 0 };
      // The learner may have edited, moved or deleted something meanwhile: their version wins and the element is skipped.
      const attempt = async (run: () => Promise<unknown>) => {
        try { await run(); return true; }
        catch (error) { if (error instanceof ApiError && (error.status === 404 || error.status === 409)) return false; throw error; }
      };
      const now = (await readCourse(domainId, courseId)).chapters.find(item => item.id === chapterId);
      if (!chapter.sections.length) {
        if (!now) throw new ApiError(404, 'CHAPTER_NOT_FOUND', 'Ce chapitre n’existe plus dans ce cours.');
        if (now.sections.length) throw new ApiError(409, 'CHAPTER_CHANGED', 'Ce chapitre a changé pendant l’écriture. Relance l’écriture pour compléter ce qui manque.');
      }
      for (const [index, section] of written.entries()) {
        const target = chosen[index];
        // Notions added to an empty section meanwhile are the learner's: the AI does not add its own beside them.
        if (target && !target.notions.length && now?.sections.find(item => item.id === target.section.id)?.notions.length) continue;
        const sectionId = target?.section.id ?? (await addSection(domainId, courseId, chapterId, section.name)).id;
        if (!target) count.sections++;
        for (const [position, { name, ...fields }] of section.notions.entries()) {
          const existing = target?.notions[position];
          if (!existing) {
            if (await attempt(() => addNotion(domainId, courseId, sectionId, { name, ...fields, sources: [source] }))) count.notions++;
            continue;
          }
          const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value && !existing[key as keyof typeof fields].trim()));
          if (await attempt(() => updateNotion(domainId, courseId, sectionId, existing.id,
            { ...patch, sources: [...existing.sources, source], expectedRevision: existing.revision }))) count.completed++;
        }
      }
      const after = (await readCourse(domainId, courseId)).chapters.find(item => item.id === chapterId);
      return { ...count, remaining: after ? missing(after) : 0 };
    } finally { writing.delete(chapterId); res.removeListener('close', abort); }
  };
}
