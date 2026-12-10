import http from 'node:http';
import {
  parsePreparedRevisionQuizQuestionV1,
  parseRevisionQuizRequestV1,
  revisionQuizLimitsV1,
  RevisionQuizValidationError,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizRequestV1,
} from '../../s3/src/revision-quiz.ts';

export const s3RevisionQuizLoopbackHost = '127.0.0.1' as const;
export const s3RevisionQuizRoute = '/internal/revision/quiz' as const;
export const s3RevisionQuizAuthorizationHeader = 'x-knowledge-s3-authorize-revision-quiz' as const;
export const s3RevisionQuizAuthorizationValue = 'true' as const;
export const maximumS3RevisionQuizDeadlineMs = 30_000 as const;

export type S3RevisionQuizTransportErrorCode =
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'UNAVAILABLE'
  | 'REDIRECT_REJECTED'
  | 'HTTP_ERROR'
  | 'REQUEST_TOO_LARGE'
  | 'RESPONSE_TOO_LARGE'
  | 'INVALID_RESPONSE'
  | 'INVALID_REQUEST'
  | 'PROVENANCE_MISMATCH';

/** Static, fail-closed transport failure that never includes raw untrusted payload data. */
export class S3RevisionQuizTransportError extends Error {
  readonly code: S3RevisionQuizTransportErrorCode;

  constructor(code: S3RevisionQuizTransportErrorCode, message: string) {
    super(message);
    this.name = 'S3RevisionQuizTransportError';
    this.code = code;
  }
}

export type LoopbackS3RevisionQuizTransportOptions = Readonly<{
  port: number;
  deadlineMs: number;
  /** When 'model', a response must be tagged X-Knowledge-S3-Mode: model (real model generation), never mock. */
  expectedMode?: 'model';
}>;

export type S3RevisionQuizTransport = Readonly<{
  generate(
    request: RevisionQuizRequestV1,
    signal?: AbortSignal,
  ): Promise<PreparedRevisionQuizQuestionV1>;
}>;

function assertValidPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new RangeError('Loopback S3 revision quiz port must be an integer from 1 to 65535.');
  }
  return port;
}

function assertValidDeadlineMs(deadlineMs: number): number {
  if (!Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > maximumS3RevisionQuizDeadlineMs) {
    throw new RangeError(
      `Loopback S3 revision quiz deadlineMs must be an integer from 1 to ${maximumS3RevisionQuizDeadlineMs}.`,
    );
  }
  return deadlineMs;
}

function isJsonContentType(header: string | undefined): boolean {
  if (typeof header !== 'string') return false;
  const mediaType = header.split(';', 1)[0]?.trim().toLowerCase();
  return mediaType === 'application/json';
}

function parseContentLengthHeader(
  header: string | undefined,
): { ok: true; value: number | null } | { ok: false; code: 'INVALID_RESPONSE' | 'RESPONSE_TOO_LARGE' } {
  if (header === undefined) return { ok: true, value: null };
  const trimmed = header.trim();
  if (!/^\d+$/u.test(trimmed)) return { ok: false, code: 'INVALID_RESPONSE' };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value > revisionQuizLimitsV1.resultBytes) {
    return { ok: false, code: 'RESPONSE_TOO_LARGE' };
  }
  return { ok: true, value };
}

/**
 * Creates a DNS-free 127.0.0.1 loopback HTTP transport for S3 revision quiz generation.
 * It validates requests and responses against the S3 QCM contract and enforces a total deadline.
 */
export function makeLoopbackS3RevisionQuizTransport(
  options: LoopbackS3RevisionQuizTransportOptions,
): S3RevisionQuizTransport {
  if (typeof options !== 'object' || options === null) {
    throw new TypeError('Loopback S3 revision quiz transport options are required.');
  }
  const port = assertValidPort(options.port);
  const deadlineMs = assertValidDeadlineMs(options.deadlineMs);
  const expectedMode = options.expectedMode;

  return Object.freeze({
    async generate(
      request: RevisionQuizRequestV1,
      signal?: AbortSignal,
    ): Promise<PreparedRevisionQuizQuestionV1> {
      if (signal?.aborted) {
        throw new S3RevisionQuizTransportError(
          'CANCELLED',
          'S3 revision quiz request was cancelled.',
        );
      }

      let authoritativeRequest: RevisionQuizRequestV1;
      try { authoritativeRequest = parseRevisionQuizRequestV1(request); }
      catch { throw new S3RevisionQuizTransportError('INVALID_REQUEST', 'S3 revision quiz request is invalid.'); }
      const requestBody = Buffer.from(JSON.stringify(authoritativeRequest), 'utf8');
      if (requestBody.byteLength > revisionQuizLimitsV1.requestBytes) {
        throw new S3RevisionQuizTransportError(
          'REQUEST_TOO_LARGE',
          'S3 revision quiz request exceeded size limit.',
        );
      }

      return new Promise<PreparedRevisionQuizQuestionV1>((resolve, reject) => {
        let settled = false;
        let activeResponse: http.IncomingMessage | undefined;
        let onAbort: (() => void) | undefined;

        const req = http.request({
          host: s3RevisionQuizLoopbackHost,
          family: 4,
          port,
          method: 'POST',
          path: s3RevisionQuizRoute,
          agent: false,
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'content-length': String(requestBody.byteLength),
            [s3RevisionQuizAuthorizationHeader]: s3RevisionQuizAuthorizationValue,
          },
        });

        const cleanup = (): void => {
          clearTimeout(timer);
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
          }
        };

        const destroyHandles = (): void => {
          if (activeResponse && !activeResponse.destroyed) {
            activeResponse.destroy();
          }
          if (!req.destroyed) {
            req.destroy();
          }
        };

        const fail = (error: Error): void => {
          if (settled) return;
          settled = true;
          cleanup();
          destroyHandles();
          reject(error);
        };

        const succeed = (question: PreparedRevisionQuizQuestionV1): void => {
          if (settled) return;
          settled = true;
          cleanup();
          destroyHandles();
          resolve(question);
        };

        const timer = setTimeout(() => {
          fail(new S3RevisionQuizTransportError(
            'TIMEOUT',
            'S3 revision quiz request exceeded deadline.',
          ));
        }, deadlineMs);

        if (signal) {
          onAbort = () => {
            fail(new S3RevisionQuizTransportError(
              'CANCELLED',
              'S3 revision quiz request was cancelled.',
            ));
          };
          signal.addEventListener('abort', onAbort, { once: true });
          if (signal.aborted) {
            onAbort();
            return;
          }
        }

        req.on('error', () => {
          fail(new S3RevisionQuizTransportError(
            'UNAVAILABLE',
            'S3 revision quiz loopback request failed.',
          ));
        });

        req.on('close', () => {
          if (!settled && !activeResponse) {
            fail(new S3RevisionQuizTransportError(
              'UNAVAILABLE',
              'S3 revision quiz loopback connection closed before response.',
            ));
          }
        });

        req.on('response', (res) => {
          activeResponse = res;

          res.on('error', () => {
            fail(new S3RevisionQuizTransportError(
              'UNAVAILABLE',
              'S3 revision quiz loopback response stream failed.',
            ));
          });

          const statusCode = res.statusCode ?? 0;
          if (statusCode >= 300 && statusCode < 400) {
            fail(new S3RevisionQuizTransportError(
              'REDIRECT_REJECTED',
              'S3 revision quiz loopback redirects are rejected.',
            ));
            return;
          }

          if (statusCode !== 200) {
            fail(new S3RevisionQuizTransportError(
              'HTTP_ERROR',
              'S3 revision quiz loopback returned an unexpected HTTP status.',
            ));
            return;
          }

          if (expectedMode !== undefined && res.headers['x-knowledge-s3-mode'] !== expectedMode) {
            fail(new S3RevisionQuizTransportError(
              'INVALID_RESPONSE',
              'S3 revision quiz loopback did not identify its result as model generation.',
            ));
            return;
          }

          if (!isJsonContentType(res.headers['content-type'])) {
            fail(new S3RevisionQuizTransportError(
              'INVALID_RESPONSE',
              'S3 revision quiz loopback returned a non-JSON response.',
            ));
            return;
          }

          const contentLength = parseContentLengthHeader(res.headers['content-length']);
          if (!contentLength.ok) {
            fail(new S3RevisionQuizTransportError(
              contentLength.code,
              contentLength.code === 'RESPONSE_TOO_LARGE'
                ? 'S3 revision quiz response exceeded size limit.'
                : 'S3 revision quiz loopback returned an invalid Content-Length header.',
            ));
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          res.on('data', (chunk: Buffer) => {
            if (settled) return;
            totalBytes += chunk.byteLength;
            if (totalBytes > revisionQuizLimitsV1.resultBytes) {
              fail(new S3RevisionQuizTransportError(
                'RESPONSE_TOO_LARGE',
                'S3 revision quiz response exceeded size limit.',
              ));
              return;
            }
            chunks.push(chunk);
          });

          res.on('aborted', () => {
            fail(new S3RevisionQuizTransportError(
              'UNAVAILABLE',
              'S3 revision quiz loopback response was aborted.',
            ));
          });

          res.on('close', () => {
            if (!settled && !res.complete) {
              fail(new S3RevisionQuizTransportError(
                'UNAVAILABLE',
                'S3 revision quiz loopback connection closed prematurely.',
              ));
            }
          });

          res.on('end', () => {
            if (settled) return;
            if (!res.complete) {
              fail(new S3RevisionQuizTransportError(
                'UNAVAILABLE',
                'S3 revision quiz loopback response was incomplete.',
              ));
              return;
            }

            let parsed: unknown;
            try {
              const payload = Buffer.concat(chunks, totalBytes);
              const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(payload);
              parsed = JSON.parse(jsonText);
            } catch {
              fail(new S3RevisionQuizTransportError(
                'INVALID_RESPONSE',
                'S3 revision quiz loopback returned invalid JSON.',
              ));
              return;
            }

            try {
              const validated = parsePreparedRevisionQuizQuestionV1(parsed, authoritativeRequest);
              succeed(validated);
            } catch (error) {
              if (error instanceof RevisionQuizValidationError &&
                  error.issues.some(issue => issue.code === 'TARGET_MISMATCH' || issue.code === 'UNKNOWN_SOURCE' || issue.code === 'UNKNOWN_BLOCK')) {
                fail(new S3RevisionQuizTransportError('PROVENANCE_MISMATCH', 'S3 revision quiz response does not match the cited material.'));
                return;
              }
              fail(new S3RevisionQuizTransportError(
                'INVALID_RESPONSE',
                'S3 revision quiz loopback response failed contract validation.',
              ));
            }
          });
        });

        req.end(requestBody);
      });
    },
  });
}
