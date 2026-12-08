import { isDeepStrictEqual } from 'node:util';
import { resolveRevisionQuizMaterial, type RevisionQuizMaterialStores } from './revision-quiz-material.ts';
import { type S3RevisionQuizTransport } from './s3-revision-quiz-transport.ts';
import {
  parsePreparedRevisionQuizQuestionV1,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizRequestV1,
} from '../../s3/src/revision-quiz.ts';

export type RevisionQuizGenerationErrorCode =
  | 'PERMISSION_DENIED'
  | 'ABORTED'
  | 'TRANSPORT_FAILED'
  | 'INVALID_RESULT'
  | 'STALE_MATERIAL';

/** Static, fail-closed server-side revision quiz generation error. */
export class RevisionQuizGenerationError extends Error {
  readonly code: RevisionQuizGenerationErrorCode;
  constructor(code: RevisionQuizGenerationErrorCode, message: string) {
    super(message);
    this.name = 'RevisionQuizGenerationError';
    this.code = code;
  }
}

export type RevisionQuizGenerationOptions = Readonly<{
  explicitPermission?: boolean;
  signal?: AbortSignal;
}>;

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new RevisionQuizGenerationError('ABORTED', 'Revision quiz generation was aborted.');
  }
}

/**
 * Server-only E6-US01 explicit quiz generation using attested material and an
 * injectable transport. Re-resolves material via resolveRevisionQuizMaterial to
 * detect stale sources/revisions.
 */
export async function prepareRevisionQuiz(
  input: unknown,
  stores: RevisionQuizMaterialStores,
  transport: S3RevisionQuizTransport,
  options: RevisionQuizGenerationOptions = {},
): Promise<{question: PreparedRevisionQuizQuestionV1; request: RevisionQuizRequestV1}> {
  if (options.explicitPermission !== true) {
    throw new RevisionQuizGenerationError('PERMISSION_DENIED', 'Explicit quiz generation permission denied.');
  }
  assertNotAborted(options.signal);
  const inputSnapshot = structuredClone(input);
  const initial = await resolveRevisionQuizMaterial(inputSnapshot, stores);
  assertNotAborted(options.signal);
  let rawResult: unknown;
  try {
    rawResult = await transport.generate(structuredClone(initial.request), options.signal);
  } catch {
    assertNotAborted(options.signal);
    throw new RevisionQuizGenerationError('TRANSPORT_FAILED', 'Revision quiz transport failed.');
  }
  assertNotAborted(options.signal);
  let prepared: PreparedRevisionQuizQuestionV1;
  try {
    prepared = parsePreparedRevisionQuizQuestionV1(rawResult, initial.request);
  } catch {
    throw new RevisionQuizGenerationError('INVALID_RESULT', 'Revision quiz transport returned an invalid result.');
  }
  try {
    const current = await resolveRevisionQuizMaterial(inputSnapshot, stores);
    if (!isDeepStrictEqual(initial, current)) throw new Error('Changed material');
  } catch {
    assertNotAborted(options.signal);
    throw new RevisionQuizGenerationError('STALE_MATERIAL', 'Revision quiz material changed during generation.');
  }
  assertNotAborted(options.signal);
  return { question: prepared, request: initial.request };
}

export async function generateRevisionQuiz(
  ...args: Parameters<typeof prepareRevisionQuiz>
): Promise<PreparedRevisionQuizQuestionV1> {
  return (await prepareRevisionQuiz(...args)).question;
}
