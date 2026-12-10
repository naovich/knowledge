import http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { bossLimits, checkBossQuestions, readBossInput, type BossInput, type BossQuestion } from '../../s3/src/chapter-boss.ts';
import { ApiError } from './model.ts';
import { notionTutorText } from './notion-tutor.ts';
import type { BossVictory } from './boss-victories.ts';
import type { Notion } from './notions.ts';

const createRoute = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/chapters\/([a-f0-9-]{36})\/boss$/u;
/** E11-US05: the same demanding questions over one part (chapter) of an imported book. */
const bookRoute = /^\/api\/sources\/([a-f0-9-]{36})\/book-parts\/([a-z]+-\d{1,6})\/questions$/u;
const submitRoute = /^\/api\/chapter-boss\/([a-f0-9-]{36})\/answers$/u;
const capability = '/api/chapter-boss';
const responseLimit = 128 * 1024;
/** A boss must be answered with at least 80 % of right answers to be beaten. */
export const bossPassRatio = 0.8;
const keepMs = 3 * 60 * 60 * 1000, keepMax = 20;
/** E14-US04: what beating a boss grants, shown with the result (XP once per chapter, counted by the progress view). */
export const bossReward = { xp: 50, rule: '+50 XP la première fois que tu vaincs le boss d’un chapitre, et des badges de chasseur de boss.' } as const;
// A saved text may hold a lone surrogate: make it well formed so that one bad paste does not block the whole chapter.
const line = (text: string) => { const cut = text.toWellFormed().replace(/\s+/gu, ' ').trim().slice(0, bossLimits.name); return /[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut; };
const clip = (text: string, max: number) => { const cut = text.toWellFormed().slice(0, max); return /[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut; };

function post(port: number, input: BossInput, signal: AbortSignal, deadlineMs: number) {
  return new Promise<BossQuestion[]>((resolve, reject) => {
    const body = JSON.stringify(input);
    const time = AbortSignal.timeout(deadlineMs);
    const req = http.request({
      host: '127.0.0.1', family: 4, port, method: 'POST', path: '/chapter/boss', agent: false, signal: AbortSignal.any([signal, time]),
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
          const questions = value && typeof value === 'object' && Object.keys(value).length === 2 && value.mode === 'model'
            ? checkBossQuestions(value.questions, input) : null;
          if (!questions) return fail('INVALID_RESPONSE');
          resolve(questions);
        } catch { fail('INVALID_RESPONSE'); }
      });
    });
    req.end(body);
  });
}

type ChapterSection = { sectionId: string; notions: Notion[] };
type Options = {
  port?: number;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  readChapter: (domainId: string, courseId: string, chapterId: string) =>
    Promise<{ course: string; chapter: string; level: BossInput['level']; sections: ChapterSection[] }>;
  /** E11-US05: a book part's title and text passages (in reading order), or null when it holds no text. */
  readBookPart?: (sourceId: string, partId: string) => Promise<{ book: string; chapter: string; passages: Array<{ name: string; text: string }> } | null>;
  /** E14-US04: a beaten boss is kept for its reward. */
  recordVictory?: (victory: BossVictory) => Promise<{ first: boolean }>;
};
type Boss = { id: string; created: number; domainId: string; courseId: string; chapterId: string; chapter: string; questions: BossQuestion[]; names: Map<string, string>; result?: Promise<unknown>;
  /** E11-US05: questions on a book part: graded the same way, but no library chapter, so no reward. */
  book?: true };

/**
 * Chapter boss (E6-US10). `POST /api/domains/:d/courses/:c/chapters/:ch/boss` asks S3's model for 5 to 10 demanding
 * questions over the chapter's notions; the right answers stay on this server. `POST /api/chapter-boss/:id/answers` with
 * `{answers: (0..3 | null)[]}` grades them once: a blank counts as wrong, and 80 % beats the boss. Nothing is saved to
 * the mastery model: the boss stays in memory for 3 hours (20 at most) so that its result can be shown again. A victory
 * is saved for its reward (E14-US04): +50 XP the first time a chapter's boss is beaten.
 */
export function makeChapterBoss({ port, readBody, readChapter, readBookPart, recordVictory }: Options) {
  const bosses = new Map<string, Boss>();
  let inFlight = false;
  const prune = () => {
    const now = Date.now();
    for (const [id, boss] of bosses) if (now - boss.created > keepMs) bosses.delete(id);
    while (bosses.size >= keepMax) bosses.delete(bosses.keys().next().value!);
  };
  const json = async (req: IncomingMessage) => {
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
      throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande au format JSON.');
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))) as unknown; }
    catch (error) { if (error instanceof ApiError) throw error; return null; }
  };
  return async (req: IncomingMessage, res: ServerResponse, contextRead?: () => void) => {
    if (req.method === 'GET' && req.url === capability) return { enabled: port !== undefined };
    const submit = submitRoute.exec(req.url ?? '');
    if (req.method === 'POST' && submit) {
      const body = await json(req) as { answers?: unknown } | null;
      const boss = bosses.get(submit[1]!);
      if (!boss || Date.now() - boss.created > keepMs) throw new ApiError(404, 'BOSS_NOT_FOUND', boss?.book ? 'Ces questions ont expiré : demande-en de nouvelles.' : 'Ce boss n’existe plus : relance-le depuis le chapitre.');
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Array.isArray(body.answers) ||
        body.answers.length !== boss.questions.length || !body.answers.every(item => item === null || (Number.isInteger(item) && item >= 0 && item < 4)))
        throw new ApiError(400, 'INVALID_BOSS_ANSWERS', 'Envoie une réponse (ou rien) pour chaque question du boss.');
      // Graded once: a second submission, even one sent at the same moment, gets the first one's result.
      if (boss.result) return await boss.result;
      boss.result = grade(boss, body.answers as Array<number | null>);
      return await boss.result;
    }
    const book = bookRoute.exec(req.url ?? '');
    if (req.method === 'POST' && book && readBookPart) return await createForBook(req, res, book[1]!, book[2]!);
    const scope = createRoute.exec(req.url ?? '');
    if (req.method !== 'POST' || !scope) return null;
    return await create(req, res, scope, contextRead);
  };
  async function grade(boss: Boss, given: Array<number | null>) {
    {
      const answers = given;
      const corrections = boss.questions.map((question, index) => ({
        notionId: question.notionId, notionName: boss.names.get(question.notionId) ?? '', chosen: answers[index] ?? null,
        answerIndex: question.answerIndex, correct: answers[index] === question.answerIndex, explanation: question.explanation,
      }));
      const score = corrections.filter(item => item.correct).length, total = corrections.length;
      const toReview = [...new Map(corrections.filter(item => !item.correct).map(item => [item.notionId, { notionId: item.notionId, name: item.notionName }])).values()];
      const passed = score >= Math.ceil(total * bossPassRatio);
      // A victory is saved before the result is given, so a reward shown is a reward kept. If it cannot be saved, the
      // learner still gets the result, told that the reward was not recorded.
      let reward: { reward: typeof bossReward } | { rewardNotSaved: true } | Record<string, never> = {};
      if (passed && recordVictory && !boss.book) {
        try {
          const { first } = await recordVictory({ bossId: boss.id, domainId: boss.domainId, courseId: boss.courseId, chapterId: boss.chapterId,
            chapter: boss.chapter, score, total, at: new Date().toISOString() });
          if (first) reward = { reward: bossReward };
        } catch { reward = { rewardNotSaved: true }; }
      }
      return { bossId: boss.id, chapter: boss.chapter, score, total, passed, corrections, toReview, ...reward };
    }
  }
  async function create(req: IncomingMessage, res: ServerResponse, scope: RegExpExecArray, contextRead?: () => void) {
    if (port === undefined) throw new ApiError(503, 'BOSS_UNAVAILABLE', 'Le boss de chapitre par l’IA n’est pas activé sur ce serveur.');
    const body = await json(req);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 0)
      throw new ApiError(400, 'INVALID_BOSS_REQUEST', 'La demande de boss doit être un objet JSON vide.');
    const chapter = await readChapter(scope[1]!, scope[2]!, scope[3]!);
    contextRead?.();
    // The chapter's notions with saved content (a title alone is not content), at most 12 taken in turn from each section
    // so that a large chapter is covered from start to end; a notion seen twice (moved meanwhile) counts once.
    const hasBody = (notion: Notion) => [notion.definition, notion.explanation, notion.example, notion.caution].some(field => field.trim()) ||
      notion.blocks.some(block => block.kind === 'list' ? block.items.some(item => item.trim()) : block.text.trim());
    const queues = chapter.sections.map(section => section.notions.filter(hasBody));
    const seenIds = new Set<string>(), picked: Notion[] = [];
    for (let round = 0; picked.length < bossLimits.notionsMax && queues.some(queue => queue.length > round); round++)
      for (const queue of queues) {
        const notion = queue[round];
        if (notion && !seenIds.has(notion.id) && picked.length < bossLimits.notionsMax) { seenIds.add(notion.id); picked.push(notion); }
      }
    // Keep the course order for the model, whatever the round-robin picked.
    const order = chapter.sections.flatMap(section => section.notions.map(notion => notion.id));
    picked.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const filled = picked.map(notion => ({ item: { notion }, text: notionTutorText(notion) })).filter(entry => entry.text);
    if (filled.length < bossLimits.notionsMin)
      throw new ApiError(422, 'BOSS_NOT_ENOUGH_CONTENT', 'Ce chapitre n’a pas assez de matière pour un boss : ajoute du contenu à au moins une de ses notions.');
    const share = Math.min(bossLimits.notionText, Math.floor(bossLimits.totalText / filled.length));
    const input = readBossInput({
      course: line(chapter.course), chapter: line(chapter.chapter), level: chapter.level,
      notions: filled.map(({ item, text }) => ({ id: item.notion.id, name: line(item.notion.title || item.notion.name), text: clip(text, share).trim() })),
    });
    if (!input) throw new ApiError(422, 'BOSS_CONTEXT_UNUSABLE', 'Le contenu de ce chapitre ne peut pas être envoyé à l’IA.');
    return await generate(res, input, { domainId: scope[1]!, courseId: scope[2]!, chapterId: scope[3]! });
  }
  async function createForBook(req: IncomingMessage, res: ServerResponse, sourceId: string, partId: string) {
    if (port === undefined) throw new ApiError(503, 'BOSS_UNAVAILABLE', 'Les questions par l’IA ne sont pas activées sur ce serveur.');
    const body = await json(req);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 0)
      throw new ApiError(400, 'INVALID_BOSS_REQUEST', 'La demande de questions doit être un objet JSON vide.');
    const part = await readBookPart!(sourceId, partId);
    if (!part || !part.passages.length)
      throw new ApiError(422, 'BOSS_NOT_ENOUGH_CONTENT', 'Ce passage du livre ne contient pas de texte à interroger.');
    const share = Math.min(bossLimits.notionText, Math.floor(bossLimits.totalText / part.passages.length));
    const input = readBossInput({
      course: line(part.book) || 'Livre', chapter: line(part.chapter) || 'Passage', level: 'intermediate',
      // Extracted PDF text often keeps control bytes (form feeds…) that the boss input refuses.
      notions: part.passages.map(passage => ({ id: randomUUID(), name: line(passage.name),
        text: clip(passage.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' '), share).trim() })),
    });
    if (!input) throw new ApiError(422, 'BOSS_CONTEXT_UNUSABLE', 'Le texte de ce passage ne peut pas être envoyé à l’IA.');
    return await generate(res, input, { domainId: sourceId, courseId: sourceId, chapterId: sourceId, book: true });
  }
  async function generate(res: ServerResponse, input: BossInput, owner: { domainId: string; courseId: string; chapterId: string; book?: true }) {
    if (inFlight) throw new ApiError(429, 'BOSS_BUSY', owner.book ? 'Des questions sont déjà en préparation. Réessaie dans un instant.' : 'Un boss est déjà en préparation. Réessaie dans un instant.');
    inFlight = true;
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      const questions = await post(port!, input, controller.signal, 80_000);
      prune();
      const boss: Boss = { id: randomUUID(), created: Date.now(), ...owner, chapter: input.chapter, questions,
        names: new Map(input.notions.map(item => [item.id, item.name])) };
      bosses.set(boss.id, boss);
      return { mode: 'model' as const, bossId: boss.id, chapter: boss.chapter, passRatio: bossPassRatio,
        questions: questions.map(item => ({ notionName: boss.names.get(item.notionId) ?? '', prompt: item.prompt, choices: item.choices })) };
    } catch (error) {
      if ((error as { code?: unknown }).code === 'TIMEOUT') throw new ApiError(504, 'BOSS_TIMEOUT', owner.book ? 'L’IA n’a pas préparé les questions à temps. Tu peux relancer.' : 'L’IA n’a pas préparé le boss à temps. Tu peux relancer.');
      throw new ApiError(502, 'BOSS_FAILED', 'L’IA n’a pas pu préparer ce boss. Tu peux relancer.');
    } finally { inFlight = false; res.removeListener('close', abort); }
  }
}
