import http from 'node:http';

/**
 * Loopback-only client for the local S3 route `POST /revision/open-question`.
 * Sends `x-knowledge-s3-mode: mock` (fixed template) or, when configured, `model` (real model question);
 * the reply must carry the same mode, and there is no fallback from one mode to the other.
 */
export const s3OpenQuestionLoopbackHost = '127.0.0.1' as const;
export const s3OpenQuestionRoute = '/revision/open-question' as const;
export const s3ModeHeader = 'x-knowledge-s3-mode' as const;
export const maximumS3OpenQuestionDeadlineMs = 15_000 as const;
export const openQuestionLimits = {
  notionNameChars: 250,
  supportChars: 16_000,
  promptChars: 1_000,
  requestBytes: 64 * 1024,
  responseBytes: 96 * 1024,
} as const;

/** `style: 'short'` (model mode only) asks for a short-answer question: a word, a phrase or a short list (E6-US03). */
export type S3OpenQuestionRequest = Readonly<{ notionId: string; notionName: string; support: string; style?: 'short' }>;
export type S3OpenQuestionResult = Readonly<{ mode: 'mock' | 'model'; notionId: string; prompt: string; support: string }>;
export type S3OpenQuestionTransport = Readonly<{
  generate(request: S3OpenQuestionRequest, signal?: AbortSignal): Promise<S3OpenQuestionResult>;
}>;

export type S3OpenQuestionTransportErrorCode =
  | 'CANCELLED' | 'TIMEOUT' | 'UNAVAILABLE' | 'HTTP_ERROR' | 'INVALID_REQUEST'
  | 'REQUEST_TOO_LARGE' | 'RESPONSE_TOO_LARGE' | 'INVALID_RESPONSE';

/** Static failure; never carries untrusted payload data. */
export class S3OpenQuestionTransportError extends Error {
  readonly code: S3OpenQuestionTransportErrorCode;
  constructor(code: S3OpenQuestionTransportErrorCode, message: string) {
    super(message);
    this.name = 'S3OpenQuestionTransportError';
    this.code = code;
  }
}

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

export function isOpenQuestionText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum &&
    value.isWellFormed() && !controls.test(value);
}

export function isS3OpenQuestionRequest(value: unknown): value is S3OpenQuestionRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const short = Object.hasOwn(row, 'style');
  return Object.keys(row).length === (short ? 4 : 3) && (!short || row.style === 'short') &&
    typeof row.notionId === 'string' && uuidPattern.test(row.notionId) &&
    isOpenQuestionText(row.notionName, openQuestionLimits.notionNameChars) && !/[\n\r]/u.test(row.notionName) &&
    isOpenQuestionText(row.support, openQuestionLimits.supportChars);
}

/**
 * A question prompt is accepted only if it cannot reveal the private support before the answer:
 * it must not contain the support (or any of its non-trivial lines). The transport also accepts only the expected mock template.
 */
export function promptWithholdsSupport(prompt: string, support: string) {
  const lower = (text: string) => text.trim().toLocaleLowerCase('fr');
  const normalizedPrompt = lower(prompt);
  const fragments = [lower(support), ...support.split(/\r?\n/u).map(lower).filter(line => line.length >= 12)];
  return fragments.every(fragment => !normalizedPrompt.includes(fragment));
}

/**
 * A model writes free text, so it must also not repeat any sentence or clause of the support (24 characters or more,
 * ignoring case and spacing): quoting part of the answer in the question would defeat active recall.
 */
export function modelPromptWithholdsSupport(prompt: string, support: string) {
  const normalize = (text: string) => text.toLocaleLowerCase('fr').replace(/\s+/gu, ' ').trim();
  const normalizedPrompt = normalize(prompt);
  return promptWithholdsSupport(prompt, support) && support.split(/[.;:!?\n\r(),]+/u).map(normalize)
    .filter(fragment => fragment.length >= 24).every(fragment => !normalizedPrompt.includes(fragment));
}

/** Strict check of the S3 response against the request that produced it. */
export function parseS3OpenQuestionResult(value: unknown, request: S3OpenQuestionRequest, mode: 'mock' | 'model' = 'mock'): S3OpenQuestionResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new S3OpenQuestionTransportError('INVALID_RESPONSE', 'S3 open question response is invalid.');
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row).sort();
  if (keys.length !== 4 || keys.join(',') !== 'mode,notionId,prompt,support' || row.mode !== mode ||
    row.notionId !== request.notionId || row.support !== request.support ||
    !isOpenQuestionText(row.prompt, openQuestionLimits.promptChars) ||
    // The mock has one fixed template; a model question is free text, one paragraph, that must not reveal the support.
    (mode === 'mock' ? row.prompt!=='Explique « '+request.notionName+' » avec tes propres mots.' :
      /[\n\r]/u.test(row.prompt) || !modelPromptWithholdsSupport(row.prompt, request.support)) ||
    !promptWithholdsSupport(row.prompt, request.support))
    throw new S3OpenQuestionTransportError('INVALID_RESPONSE', 'S3 open question response failed validation.');
  return { mode, notionId: request.notionId, prompt: row.prompt, support: request.support };
}

/** mode 'model' asks S3 for a real model question (S3 needs KNOWLEDGE_S3_OPEN_QUESTION_MODEL=1). */
export function makeLoopbackS3OpenQuestionTransport(options: Readonly<{ port: number; deadlineMs: number; mode?: 'mock' | 'model' }>): S3OpenQuestionTransport {
  const { port, deadlineMs } = options;
  const mode = options.mode ?? 'mock';
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new RangeError('Loopback S3 open question port must be an integer from 1 to 65535.');
  if (!Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > maximumS3OpenQuestionDeadlineMs)
    throw new RangeError(`Loopback S3 open question deadlineMs must be an integer from 1 to ${maximumS3OpenQuestionDeadlineMs}.`);

  return Object.freeze({
    async generate(request: S3OpenQuestionRequest, signal?: AbortSignal): Promise<S3OpenQuestionResult> {
      if (signal?.aborted) throw new S3OpenQuestionTransportError('CANCELLED', 'S3 open question request was cancelled.');
      if (!isS3OpenQuestionRequest(request))
        throw new S3OpenQuestionTransportError('INVALID_REQUEST', 'S3 open question request is invalid.');
      if (request.style && mode !== 'model')
        throw new S3OpenQuestionTransportError('INVALID_REQUEST', 'Short-answer questions need the model transport.');
      const authoritative = { notionId: request.notionId, notionName: request.notionName, support: request.support,
        ...(request.style ? { style: request.style } : {}) };
      const body = Buffer.from(JSON.stringify(authoritative), 'utf8');
      if (body.byteLength > openQuestionLimits.requestBytes)
        throw new S3OpenQuestionTransportError('REQUEST_TOO_LARGE', 'S3 open question request exceeded size limit.');

      return await new Promise<S3OpenQuestionResult>((resolve, reject) => {
        let settled = false;
        let response: http.IncomingMessage | undefined;
        const req = http.request({
          host: s3OpenQuestionLoopbackHost, family: 4, port, method: 'POST', path: s3OpenQuestionRoute, agent: false,
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'content-length': String(body.byteLength),
            [s3ModeHeader]: mode,
          },
        });
        const onAbort = () => fail(new S3OpenQuestionTransportError('CANCELLED', 'S3 open question request was cancelled.'));
        const timer = setTimeout(
          () => fail(new S3OpenQuestionTransportError('TIMEOUT', 'S3 open question request exceeded deadline.')),
          deadlineMs,
        );
        function finish() {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          if (response && !response.destroyed) response.destroy();
          if (!req.destroyed) req.destroy();
        }
        function fail(error: Error) {
          if (settled) return;
          settled = true;
          finish();
          reject(error);
        }
        function succeed(result: S3OpenQuestionResult) {
          if (settled) return;
          settled = true;
          finish();
          resolve(result);
        }
        signal?.addEventListener('abort', onAbort, { once: true });

        req.on('error', () => fail(new S3OpenQuestionTransportError('UNAVAILABLE', 'S3 open question loopback request failed.')));
        req.on('close', () => {
          if (!response) fail(new S3OpenQuestionTransportError('UNAVAILABLE', 'S3 open question connection closed before response.'));
        });
        req.on('response', res => {
          response = res;
          res.on('error', () => fail(new S3OpenQuestionTransportError('UNAVAILABLE', 'S3 open question response stream failed.')));
          if (res.statusCode !== 200)
            return fail(new S3OpenQuestionTransportError('HTTP_ERROR', 'S3 open question returned an unexpected HTTP status.'));
          if (res.headers[s3ModeHeader] !== mode ||
            res.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json')
            return fail(new S3OpenQuestionTransportError('INVALID_RESPONSE', 'S3 open question response is not a JSON response in the requested mode.'));
          const declared = res.headers['content-length'];
          if (declared !== undefined && (!/^\d+$/u.test(declared.trim()) || Number(declared) > openQuestionLimits.responseBytes))
            return fail(new S3OpenQuestionTransportError('RESPONSE_TOO_LARGE', 'S3 open question response exceeded size limit.'));
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            if (settled) return;
            size += chunk.byteLength;
            if (size > openQuestionLimits.responseBytes)
              return fail(new S3OpenQuestionTransportError('RESPONSE_TOO_LARGE', 'S3 open question response exceeded size limit.'));
            chunks.push(chunk);
          });
          res.on('close', () => {
            if (!res.complete) fail(new S3OpenQuestionTransportError('UNAVAILABLE', 'S3 open question response was incomplete.'));
          });
          res.on('end', () => {
            if (settled) return;
            let parsed: unknown;
            try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))); }
            catch { return fail(new S3OpenQuestionTransportError('INVALID_RESPONSE', 'S3 open question returned invalid JSON.')); }
            try { succeed(parseS3OpenQuestionResult(parsed, authoritative, mode)); }
            catch (error) { fail(error as Error); }
          });
        });
        req.end(body);
      });
    },
  });
}
