import http from 'node:http';

import { checkModelFlashcards, readFlashcardInput, type FlashcardInput, type ModelFlashcard } from '../../s3/src/revision-flashcards.ts';

type Code = 'INVALID_REQUEST' | 'UNAVAILABLE' | 'INVALID_RESPONSE';
export class S3FlashcardTransportError extends Error {
  readonly code: Code;
  constructor(code: Code) { super('S3 flashcard transport: ' + code); this.name = 'S3FlashcardTransportError'; this.code = code; }
}
const responseLimit = 64 * 1024;

/**
 * Loopback-only client for the S3 route `POST /revision/flashcards`, model mode only. The reply must be tagged
 * `model` and hold exactly one safe card per sent notion, in order, whose question does not reveal the saved text.
 */
export function makeLoopbackS3FlashcardTransport(options: { port: number; deadlineMs: number }) {
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65_535) throw new RangeError('Invalid S3 loopback port.');
  if (!Number.isInteger(options.deadlineMs) || options.deadlineMs < 1 || options.deadlineMs > 30_000) throw new RangeError('Invalid S3 deadline.');
  return async (cards: readonly FlashcardInput[], signal?: AbortSignal): Promise<ModelFlashcard[]> => {
    const sent = readFlashcardInput({ cards });
    if (!sent) throw new S3FlashcardTransportError('INVALID_REQUEST');
    const body = JSON.stringify({ cards: sent });
    const time = AbortSignal.timeout(options.deadlineMs);
    const combined = signal ? AbortSignal.any([signal, time]) : time;
    if (combined.aborted) throw new S3FlashcardTransportError('UNAVAILABLE');
    return await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', family: 4, port: options.port, method: 'POST', path: '/revision/flashcards', agent: false, signal: combined,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-knowledge-s3-mode': 'model' },
      });
      const fail = (code: Code) => { reject(new S3FlashcardTransportError(code)); req.destroy(); };
      req.on('error', () => fail('UNAVAILABLE'));
      req.on('response', res => {
        res.on('error', () => fail('UNAVAILABLE'));
        res.on('close', () => { if (!res.complete) fail('UNAVAILABLE'); });
        if (res.statusCode !== 200) return fail('UNAVAILABLE');
        if (res.headers['x-knowledge-s3-mode'] !== 'model' ||
          res.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') return fail('INVALID_RESPONSE');
        const chunks: Buffer[] = []; let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > responseLimit) { res.destroy(); return fail('INVALID_RESPONSE'); }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total))) as Record<string, unknown>;
            const checked = value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 2 && value.mode === 'model'
              ? checkModelFlashcards(value.cards, sent) : null;
            if (!checked) return fail('INVALID_RESPONSE');
            resolve(checked);
          } catch { fail('INVALID_RESPONSE'); }
        });
      });
      req.end(body);
    });
  };
}
