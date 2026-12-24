import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { checkAnswerFeedback, readAnswerFeedbackInput, type AnswerFeedback, type AnswerFeedbackInput } from '../../s3/src/revision-answer-feedback.ts';
import { ApiError } from './model.ts';

const route = /^\/api\/revision\/sessions\/([a-f0-9-]{36})\/attempts\/([a-f0-9-]{36})\/answer-feedback$/u;
const capability = '/api/revision/answer-feedback';
const responseLimit = 32 * 1024;
type Failure = 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID_RESPONSE';

/** Loopback-only call to S3 `POST /revision/answer-feedback` (model mode); the reply is checked strictly. */
export function makeLoopbackS3AnswerFeedbackTransport(port: number, deadlineMs: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new RangeError('Invalid S3 loopback port.');
  return (input: AnswerFeedbackInput, signal: AbortSignal) => new Promise<AnswerFeedback>((resolve, reject) => {
    const sent = readAnswerFeedbackInput(input);
    if (!sent) { reject(Object.assign(new Error('INVALID_REQUEST'), { code: 'INVALID_REQUEST' })); return; }
    const body = JSON.stringify(sent);
    const time = AbortSignal.timeout(deadlineMs);
    const req = http.request({
      host: '127.0.0.1', family: 4, port, method: 'POST', path: '/revision/answer-feedback', agent: false, signal: AbortSignal.any([signal, time]),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-knowledge-s3-mode': 'model' },
    });
    const fail = (code: Failure) => { reject(Object.assign(new Error(code), { code })); req.destroy(); };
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
          const feedback = value && typeof value === 'object' && Object.keys(value).length === 2 && value.mode === 'model' ? checkAnswerFeedback(value.feedback) : null;
          if (feedback) resolve(feedback); else fail('INVALID_RESPONSE');
        } catch { fail('INVALID_RESPONSE'); }
      });
    });
    req.end(body);
  });
}

type Options = {
  port?: number;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  readSubmittedAnswer: (sessionId: string, attemptId: string) => Promise<AnswerFeedbackInput>;
  /** Keeps a usable verdict with the answer, so that it counts in the mastery and the planning. */
  recordVerdict?: (sessionId: string, attemptId: string, verdict: 'complete' | 'partial' | 'incorrect') => Promise<boolean>;
  /** Shared with the practice correction: one paid correction call at a time for this local server. */
  busy?: { value: boolean };
};

/**
 * `POST /api/revision/sessions/:id/attempts/:attemptId/answer-feedback`: on the learner's explicit request, after the
 * written answer is saved, S3's model compares it with the saved reference. The verdict (never the text)
 * is kept with the answer and counts with a reduced weight; an uncertain one is not kept.
 */
export function makeRevisionAnswerFeedback({ port, readBody, readSubmittedAnswer, recordVerdict, busy = { value: false } }: Options) {
  const transport = port === undefined ? null : makeLoopbackS3AnswerFeedbackTransport(port, 28_000);
  // One paid model call at a time for this local server, as for the visual feedback.
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === capability) return { enabled: transport !== null };
    const scope = route.exec(req.url ?? '');
    if (req.method !== 'POST' || !scope) return null;
    if (!transport) throw new ApiError(503, 'ANSWER_FEEDBACK_UNAVAILABLE', 'La correction par l’IA n’est pas activée sur ce serveur.');
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
      throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande de correction au format JSON.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
    catch (error) { if (error instanceof ApiError) throw error; body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 0)
      throw new ApiError(400, 'INVALID_ANSWER_FEEDBACK_REQUEST', 'La demande de correction doit être un objet JSON vide.');
    if (busy.value) throw new ApiError(429, 'ANSWER_FEEDBACK_BUSY', 'Une correction par l’IA est déjà en cours. Réessaie dans un instant.');
    busy.value = true;
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      const input = await readSubmittedAnswer(scope[1]!, scope[2]!);
      try {
        const feedback = await transport(input, controller.signal);
        // An uncertain correction says nothing about the learner. A verdict that cannot be saved must not hide the correction.
        const counted = feedback.verdict !== 'uncertain' && recordVerdict !== undefined && await recordVerdict(scope[1]!, scope[2]!, feedback.verdict).catch(() => false);
        return { mode: 'model' as const, feedback, counted };
      } catch (error) {
        if ((error as { code?: unknown }).code === 'INVALID_REQUEST')
          throw new ApiError(422, 'ANSWER_FEEDBACK_TEXT_UNUSABLE', 'Cette réponse ou son contenu de référence ne peut pas être envoyé à la correction.');
        if ((error as { code?: unknown }).code === 'TIMEOUT')
          throw new ApiError(504, 'ANSWER_FEEDBACK_TIMEOUT', 'La correction n’a pas abouti à temps. Ta réponse reste enregistrée ; tu peux réessayer.');
        throw new ApiError(502, 'ANSWER_FEEDBACK_FAILED', 'La correction par l’IA n’a pas pu être produite. Ta réponse reste enregistrée ; tu peux réessayer.');
      }
    } finally { busy.value = false; res.removeListener('close', abort); }
  };
}

const practiceRoute = '/api/practice/answer-feedback';

/**
 * `POST /api/practice/answer-feedback` with `{question, reference, answer}`: correction of a practice answer (a guided
 * exercise proposed by the AI on a notion page, E6-US07). Nothing is saved: practice is not an assessment, so there is
 * no attempt, no score and no mastery. The texts come from the learner's own page and are bounded like any correction.
 */
export function makePracticeAnswerFeedback({ port, readBody, busy = { value: false } }:
  { port?: number; readBody: (req: IncomingMessage) => Promise<Buffer>; busy?: { value: boolean } }) {
  const transport = port === undefined ? null : makeLoopbackS3AnswerFeedbackTransport(port, 28_000);
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'POST' || req.url !== practiceRoute) return null;
    if (!transport) throw new ApiError(503, 'ANSWER_FEEDBACK_UNAVAILABLE', 'La correction par l’IA n’est pas activée sur ce serveur.');
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
      throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande de correction au format JSON.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
    catch (error) { if (error instanceof ApiError) throw error; body = null; }
    const input = readAnswerFeedbackInput(body);
    if (!input || input.style !== undefined)
      throw new ApiError(400, 'INVALID_PRACTICE_FEEDBACK_REQUEST', 'Envoie l’exercice, son corrigé et ta réponse, sans texte vide ni trop long.');
    if (busy.value) throw new ApiError(429, 'ANSWER_FEEDBACK_BUSY', 'Une correction par l’IA est déjà en cours. Réessaie dans un instant.');
    busy.value = true;
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      return { mode: 'model' as const, feedback: await transport(input, controller.signal) };
    } catch (error) {
      if ((error as { code?: unknown }).code === 'TIMEOUT')
        throw new ApiError(504, 'ANSWER_FEEDBACK_TIMEOUT', 'La correction n’a pas abouti à temps. Tu peux réessayer.');
      throw new ApiError(502, 'ANSWER_FEEDBACK_FAILED', 'La correction par l’IA n’a pas pu être produite. Tu peux réessayer.');
    } finally { busy.value = false; res.removeListener('close', abort); }
  };
}
