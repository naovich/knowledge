import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { checkEnrichmentProposal, enrichmentKinds, readEnrichmentInput, type EnrichmentInput, type EnrichmentKind, type EnrichmentProposal } from '../../s3/src/notion-enrichment.ts';
import { tutorLevels, type TutorLevel } from '../../s3/src/tutor.ts';
import { ApiError } from './model.ts';
import { notionTutorText } from './notion-tutor.ts';
import type { Notion } from './notions.ts';
import { readPracticalCaseMaterial } from './revision-practical-case.ts';

const route = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/sections\/([a-f0-9-]{36})\/notions\/([a-f0-9-]{36})\/enrich$/u;
const capability = '/api/notion-enrichment';
const responseLimit = 64 * 1024;
const line = (text: string) => { const cut = text.replace(/\s+/gu, ' ').trim().slice(0, 250); return /[\uD800-\uDBFF]$/u.test(cut) ? cut.slice(0, -1) : cut; };

function post(port: number, input: EnrichmentInput, signal: AbortSignal, deadlineMs: number) {
  return new Promise<EnrichmentProposal>((resolve, reject) => {
    const body = JSON.stringify(input);
    const time = AbortSignal.timeout(deadlineMs);
    const req = http.request({
      host: '127.0.0.1', family: 4, port, method: 'POST', path: '/notion/enrich', agent: false, signal: AbortSignal.any([signal, time]),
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
          const proposal = value && typeof value === 'object' && Object.keys(value).length === 2 && value.mode === 'model'
            ? checkEnrichmentProposal(value.proposal, input.kind) : null;
          // A practical case must also satisfy the authored material rules, including not revealing its reference answer.
          if (!proposal || (proposal.kind === 'practical_case' && !readPracticalCaseMaterial({ context: proposal.context,
            instruction: proposal.instruction, criteria: proposal.criteria, referenceAnswer: proposal.referenceAnswer, hint: proposal.hint })))
            return fail('INVALID_RESPONSE');
          resolve(proposal);
        } catch { fail('INVALID_RESPONSE'); }
      });
    });
    req.end(body);
  });
}

type Options = {
  port?: number;
  readBody: (req: IncomingMessage) => Promise<Buffer>;
  readContext: (domainId: string, courseId: string, sectionId: string, notionId: string) =>
    Promise<{ domain: string; course: string; section: string; level: TutorLevel; notion: Notion }>;
};

/**
 * `POST /api/domains/:d/courses/:c/sections/:s/notions/:n/enrich` with `{kind, level?}`: S3's model proposes examples,
 * a revision sheet, a practical case, a guided exercise or a lesson (from zero, 80/20, in depth) for the notion. Nothing is saved here: the learner reviews and saves it.
 */
export function makeNotionEnrichment({ port, readBody, readContext }: Options) {
  let inFlight = false;
  return async (req: IncomingMessage, res: ServerResponse, contextRead?: () => void) => {
    if (req.method === 'GET' && req.url === capability) return { enabled: port !== undefined };
    const scope = route.exec(req.url ?? '');
    if (req.method !== 'POST' || !scope) return null;
    if (port === undefined) throw new ApiError(503, 'ENRICHMENT_UNAVAILABLE', 'La génération de contenu par l’IA n’est pas activée sur ce serveur.');
    if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
      throw new ApiError(415, 'JSON_REQUIRED', 'Envoie la demande au format JSON.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(req))); }
    catch (error) { if (error instanceof ApiError) throw error; body = null; }
    const request = body as Record<string, unknown> | null;
    if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).some(key => key !== 'kind' && key !== 'level') ||
      !enrichmentKinds.includes(request.kind as EnrichmentKind) || (request.level !== undefined && !tutorLevels.includes(request.level as TutorLevel)))
      throw new ApiError(400, 'INVALID_ENRICHMENT_REQUEST', 'Choisis des exemples, une fiche de révision, un cas pratique, un exercice ou un cours, et un niveau connu.');
    const context = await readContext(scope[1]!, scope[2]!, scope[3]!, scope[4]!);
    contextRead?.();
    const text = notionTutorText(context.notion);
    if (!text) throw new ApiError(422, 'ENRICHMENT_NOTION_EMPTY', 'Cette notion n’a pas encore de contenu enregistré : ajoute au moins une définition avant de demander l’IA.');
    const input = readEnrichmentInput({
      context: { domain: line(context.domain), course: line(context.course), section: line(context.section), notion: line(context.notion.title || context.notion.name), text },
      level: request.level ?? context.level, kind: request.kind,
    });
    if (!input) throw new ApiError(422, 'ENRICHMENT_CONTEXT_UNUSABLE', 'Le nom de cette notion, de sa section ou de son cours ne peut pas être envoyé à l’IA.');
    if (inFlight) throw new ApiError(429, 'ENRICHMENT_BUSY', 'Une génération par l’IA est déjà en cours. Réessaie dans un instant.');
    inFlight = true;
    const controller = new AbortController(), abort = () => controller.abort();
    res.once('close', abort);
    try {
      return { mode: 'model' as const, level: input.level, proposal: await post(port, input, controller.signal, input.kind.startsWith('lesson_') ? 80_000 : 50_000) };
    } catch (error) {
      if ((error as { code?: unknown }).code === 'TIMEOUT')
        throw new ApiError(504, 'ENRICHMENT_TIMEOUT', 'L’IA n’a pas répondu à temps. Tu peux relancer la demande.');
      throw new ApiError(502, 'ENRICHMENT_FAILED', 'L’IA n’a pas pu proposer ce contenu. Tu peux relancer la demande.');
    } finally { inFlight = false; res.removeListener('close', abort); }
  };
}
