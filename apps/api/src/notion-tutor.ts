import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { checkTutorReply, readTutorInput, tutorLevels, tutorLimits, tutorModes, type TutorInput, type TutorLevel, type TutorMode } from '../../s3/src/tutor.ts';
import { ApiError } from './model.ts';
import type { Notion } from './notions.ts';

const route = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/sections\/([a-f0-9-]{36})\/notions\/([a-f0-9-]{36})\/tutor$/u;
const capability = '/api/tutor';
const responseLimit = 48 * 1024;

/** Cut to `max` UTF-16 code units without splitting a surrogate pair. */
const clip = (text: string, max: number) => { const cut = text.slice(0, max); return /[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut; };
const line = (text: string) => clip(text.replace(/\s+/gu, ' ').trim(), tutorLimits.name);

/** The saved notion text sent as the tutor's reference: every filled field and block, in reading order. */
export function notionTutorText(notion: Notion) {
  const parts = [
    notion.title.trim() && notion.title.trim() !== notion.name.trim() ? 'Titre : ' + notion.title.trim() : '',
    notion.definition.trim() && 'Définition : ' + notion.definition.trim(),
    notion.explanation.trim() && 'Explication : ' + notion.explanation.trim(),
    notion.example.trim() && 'Exemple : ' + notion.example.trim(),
    notion.caution.trim() && 'Point de vigilance : ' + notion.caution.trim(),
    ...notion.blocks.map(block => block.kind === 'list' ? block.items.map(item => '- ' + item.trim()).join('\n') : block.text.trim()),
  ].filter(Boolean);
  return clip(parts.join('\n\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' '), tutorLimits.text);
}

/** Loopback-only call to S3 `POST /tutor/reply` (model mode); the reply must be tagged `model` and well formed. */
export function makeLoopbackS3TutorTransport(port: number, deadlineMs: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new RangeError('Invalid S3 loopback port.');
  return (input: TutorInput, signal: AbortSignal) => new Promise<string>((resolve, reject) => {
    const body = JSON.stringify(input);
    const time = AbortSignal.timeout(deadlineMs);
    const req = http.request({
      host: '127.0.0.1', family: 4, port, method: 'POST', path: '/tutor/reply', agent: false, signal: AbortSignal.any([signal, time]),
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
          const reply = value && typeof value === 'object' && Object.keys(value).length === 2 && value.mode === 'model' ? checkTutorReply(value.reply) : null;
          if (reply) resolve(reply); else fail('INVALID_RESPONSE');
        } catch { fail('INVALID_RESPONSE'); }
      });
    });
    req.end(body);
  });
}

type Options = {
  port?: number;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  /** Resolves names and the notion, or throws the stores' 404 errors. */
  readContext: (domainId: string, courseId: string, sectionId: string, notionId: string) =>
    Promise<{ domain: string; course: string; section: string; level: TutorLevel; notion: Notion }>;
};

/**
 * `POST /api/domains/:d/courses/:c/sections/:s/notions/:n/tutor` with `{mode, level?, messages}`: S3's model answers
 * about the active notion, using its saved text. The conversation stays in the browser; nothing is stored.
 */
export function makeNotionTutor({ port, readBody, readContext }: Options) {
  const transport = port === undefined ? null : makeLoopbackS3TutorTransport(port, 45_000);
  let inFlight = false;
  return async (req: IncomingMessage, res: ServerResponse, contextRead?: () => void) => {
    if (req.method === 'GET' && req.url === capability) return { enabled: transport !== null, modes: tutorModes, levels: tutorLevels };
    const scope = route.exec(req.url ?? '');
    if (req.method !== 'POST' || !scope) return null;
    if (!transport) throw new ApiError(503, 'TUTOR_UNAVAILABLE', 'L’assistant IA n’est pas activé sur ce serveur.');
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
      throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande à l’assistant au format JSON.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
    catch (error) { if (error instanceof ApiError) throw error; body = null; }
    const request = body as Record<string, unknown> | null;
    const invalid = () => new ApiError(400, 'INVALID_TUTOR_REQUEST', 'La demande à l’assistant n’est pas valide : 20 messages au plus, 4 000 caractères par message, le dernier venant de toi.');
    if (!request || typeof request !== 'object' || Array.isArray(request) ||
      Object.keys(request).some(key => !['mode', 'level', 'messages'].includes(key)) ||
      !tutorModes.includes(request.mode as TutorMode) || (request.level !== undefined && !tutorLevels.includes(request.level as TutorLevel)) ||
      !Array.isArray(request.messages)) throw invalid();
    const context = await readContext(scope[1]!, scope[2]!, scope[3]!, scope[4]!);
    // The notion is read: do not hold the notion-move gate during the model call.
    contextRead?.();
    const text = notionTutorText(context.notion);
    const input = readTutorInput({
      context: { domain: line(context.domain), course: line(context.course), section: line(context.section),
        notion: line(context.notion.title || context.notion.name), text: text || 'Cette notion n’a pas encore de contenu enregistré.' },
      level: request.level ?? context.level, mode: request.mode as TutorMode, messages: request.messages,
    });
    if (!input) {
      // The request was checked above; a failure here comes from messages or from the saved names.
      if (readTutorInput({ context: { domain: 'd', course: 'c', section: 's', notion: 'n', text: 't' }, level: 'beginner',
        mode: request.mode, messages: request.messages }) !== null)
        throw new ApiError(422, 'TUTOR_CONTEXT_UNUSABLE', 'Le nom de cette notion, de sa section ou de son cours ne peut pas être envoyé à l’assistant.');
      throw invalid();
    }
    if (inFlight) throw new ApiError(429, 'TUTOR_BUSY', 'L’assistant répond déjà à une demande. Réessaie dans un instant.');
    inFlight = true;
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      return { mode: 'model' as const, reply: await transport(input, controller.signal), ...(text ? {} : { limited: true }) };
    } catch (error) {
      if ((error as { code?: unknown }).code === 'TIMEOUT')
        throw new ApiError(504, 'TUTOR_TIMEOUT', 'L’assistant n’a pas répondu à temps. Tu peux renvoyer ta demande.');
      throw new ApiError(502, 'TUTOR_FAILED', 'L’assistant n’a pas pu répondre. Tu peux renvoyer ta demande.');
    } finally { inFlight = false; res.removeListener('close', abort); }
  };
}
