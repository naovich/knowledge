import {
  generateLearningPlanV1,
  learningPlanLimitsV1,
  LearningPlanValidationError,
  parseLearningPlanRequestV1,
  parseTopicLearningPlanRequestV2,
  parseTopicLearningPlanResultV2,
  type LearningPlanGeneratorV1,
  type LearningPlanRequestV1,
  type TopicLearningPlanRequestV2,
  type TopicLearningPlanResultV2,
} from '@knowledge/s3-learning-plan-contract';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';

import { DeterministicMockLearningPlanGenerator, topicOnlyMockPlan } from './mock-generator.ts';
import { LearningPlanModelAdapterError } from './model-adapter.ts';
import {openQuestionMock,readOpenQuestionInput,type OpenQuestionModel} from './revision-open-question.ts';
import { readFlashcardInput, type FlashcardModel } from './revision-flashcards.ts';
import { readTutorInput, type TutorModel } from './tutor.ts';
import { readChapterWritingInput, type ChapterWritingModel } from './chapter-writing.ts';
import { readEnrichmentInput, type EnrichmentModel } from './notion-enrichment.ts';
import { readAnswerFeedbackInput, type AnswerFeedbackModel } from './revision-answer-feedback.ts';
import { readBossInput, type BossModel } from './chapter-boss.ts';
import { registerVisualFeedback, type VisualFeedbackEvaluator } from './revision-visual-feedback.ts';
import { ConceptQualificationValidationError, parseConceptQualificationRequestV1, qualifyConceptsMock } from './concept-qualification.ts';
import { qualifyConceptsWithModel, type ConceptQualificationModel } from './concept-qualification-model.ts';
import {
  generateRevisionQuizQuestionV1,
  parseRevisionQuizRequestV1,
  revisionQuizLimitsV1,
  RevisionQuizValidationError,
  type RevisionQuizGeneratorV1,
  type RevisionQuizRequestV1,
} from './revision-quiz.ts';

import { prepareMockTrueFalse } from './revision-true-false-mock.ts';
import type { TrueFalseModel } from './revision-true-false-mock.ts';

export const s3LoopbackHost = '127.0.0.1' as const;
export const s3RevisionTrueFalseRoute = '/internal/revision/true-false' as const;
export const s3TrueFalseAuthorizationHeader = 'x-knowledge-s3-authorize-true-false' as const;
export const s3RevisionQuizRoute = '/internal/revision/quiz' as const;
export const s3ModeHeader = 'x-knowledge-s3-mode' as const;
export const s3SourceAuthorizationHeader = 'x-knowledge-s3-authorize-source-text' as const;
export const s3RevisionQuizAuthorizationHeader = 'x-knowledge-s3-authorize-revision-quiz' as const;
export const defaultS3ModelTimeoutMs = 10_000;
// A reasoning model writes a full multi-source plan in 25 to 60 s (measured with deepseek-flash): 30 s was too short.
export const maximumS3ModelTimeoutMs = 165_000;
/** One outline from a topic alone: far smaller than a sourced plan. */
export const topicPlanModelTimeoutMs = 60_000;
export const defaultS3RevisionQuizTimeoutMs = 10_000;
export const maximumS3RevisionQuizTimeoutMs = 30_000;

export type S3GenerationMode = 'mock' | 'model';
export type S3ModelGenerationContext = Readonly<{ signal: AbortSignal }>;
export type S3ModelGenerator = {
  generate(request: LearningPlanRequestV1, context?: S3ModelGenerationContext): Promise<unknown>;
};
export type S3RevisionQuizGenerator = {
  generate(request: RevisionQuizRequestV1, context: S3ModelGenerationContext): Promise<unknown>;
};

/** Real outline from a topic alone; implemented in topic-plan-model.ts, kept here so the API never loads the AI SDK. */
export type TopicPlanModel = (request: TopicLearningPlanRequestV2, signal: AbortSignal) => Promise<TopicLearningPlanResultV2>;

export type S3ServiceOptions = Readonly<{
  /** Test seam for the bundled deterministic behavior. Runtime callers should omit it. */
  mockGenerator?: LearningPlanGeneratorV1;
  /** Optional, provider-neutral capability. Merely injecting it does not enable model mode. */
  modelGenerator?: S3ModelGenerator;
  /** Independent server-side opt-in. Defaults to false. */
  modelModeEnabled?: boolean;
  /** Hard upper bound for one model-mode generation attempt. */
  modelTimeoutMs?: number;
  /** Registers the internal revision-quiz route. Defaults to false. */
  revisionQuizEnabled?: boolean;
  /** Real correction of written answers (POST /revision/answer-feedback, model mode only); route only when set. */
  answerFeedbackModel?: AnswerFeedbackModel;
  /** Contextual AI tutor (POST /tutor/reply, model mode only); the route exists only when this is set. */
  tutorModel?: TutorModel;
  /** Course content for a notion (POST /notion/enrich, model mode only); the route exists only when this is set. */
  enrichmentModel?: EnrichmentModel;
  /** Lessons of one chapter (POST /chapter/write, model mode only); the route exists only when this is set. */
  chapterWritingModel?: ChapterWritingModel;
  chapterBossModel?: BossModel;
  /** Semantic qualification of detected notions (POST /concepts/qualify with X-Knowledge-S3-Mode: model); mock only when unset. */
  qualificationModel?: ConceptQualificationModel;
  /** Real course outline from a topic alone (POST /learning/topic-preview in model mode). Mock-only when unset. */
  topicPlanModel?: TopicPlanModel;
  /** Real flashcards (POST /revision/flashcards, model mode only); the route exists only when this is set. */
  flashcardModel?: FlashcardModel;
  /** Real open revision questions, used only for requests tagged X-Knowledge-S3-Mode: model. */
  openQuestionModel?: OpenQuestionModel;
  /** How the injected quiz generator works, announced on every quiz response as X-Knowledge-S3-Mode. Defaults to mock. */
  revisionQuizGeneration?: S3GenerationMode;
  /** Provider-neutral revision-quiz capability. No implementation is bundled. */
  revisionQuizGenerator?: S3RevisionQuizGenerator;
  /** Hard upper bound for one revision-quiz generation attempt. */
  revisionQuizTimeoutMs?: number;
  /** Registers a loopback-only simulated true/false pilot; off by default. */
  revisionTrueFalseMockEnabled?: boolean;
  /** Real true/false statements, used only for requests tagged X-Knowledge-S3-Mode: model. Registers the route too. */
  trueFalseModel?: TrueFalseModel;
  /** A test seam only. Normal S3 startup never supplies an evaluator. */
  visualFeedbackEvaluator?: VisualFeedbackEvaluator;
}>;

type ErrorBody = {
  error: {
    code: string;
    message: string;
    issues?: Array<{ path: string; code: string; message: string }>;
  };
};

class ModelGenerationTimeoutError extends Error {}
class ModelGenerationCancelledError extends Error {}
class RevisionQuizGenerationTimeoutError extends Error {}
class RevisionQuizGenerationCancelledError extends Error {}

function errorBody(code: string, message: string, issues?: ErrorBody['error']['issues']): ErrorBody {
  return { error: { code, message, ...(issues === undefined ? {} : { issues }) } };
}

type RevisionQuizPathShape = Readonly<{
  fields?: Readonly<Record<string, RevisionQuizPathShape>>;
  items?: RevisionQuizPathShape;
  maxItems?: number;
}>;

const revisionQuizPathLeaf: RevisionQuizPathShape = Object.freeze({});

/** Mirrors RevisionQuizRequestV1. Only these server-owned names may appear in a public issue path. */
const revisionQuizRequestPathShape: RevisionQuizPathShape = Object.freeze({
  fields: Object.freeze({
    contractVersion: revisionQuizPathLeaf,
    task: revisionQuizPathLeaf,
    target: Object.freeze({
      fields: Object.freeze({ notionId: revisionQuizPathLeaf, label: revisionQuizPathLeaf }),
    }),
    support: Object.freeze({
      maxItems: revisionQuizLimitsV1.sources,
      items: Object.freeze({
        fields: Object.freeze({
          sourceId: revisionQuizPathLeaf,
          blocks: Object.freeze({
            maxItems: revisionQuizLimitsV1.blocksPerSource,
            items: Object.freeze({
              fields: Object.freeze({ blockId: revisionQuizPathLeaf, text: revisionQuizPathLeaf }),
            }),
          }),
        }),
      }),
    }),
  }),
});

const revisionQuizPathProperty = /\.([A-Za-z_$][A-Za-z0-9_$]*)/uy;
const revisionQuizPathIndex = /\[(0|[1-9][0-9]{0,3})\]/uy;

/**
 * Rebuilds an issue path from the contract shape instead of trusting validator output.
 * The result is the longest prefix made only of declared field names and in-bound indexes;
 * any client-chosen key (unknown, nested, quoted, accessor, proxy or other non-data
 * position) is cut off, so `$.privateValue` becomes `$` and `$.target.x` becomes `$.target`.
 */
function revisionQuizPublicPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('$')) return '$';
  let shape: RevisionQuizPathShape = revisionQuizRequestPathShape;
  let safe = '$';
  let offset = 1;
  while (offset < rawPath.length) {
    revisionQuizPathProperty.lastIndex = offset;
    const property = revisionQuizPathProperty.exec(rawPath);
    if (property !== null) {
      const name = property[1]!;
      const next = shape.fields !== undefined && Object.hasOwn(shape.fields, name) ? shape.fields[name] : undefined;
      if (next === undefined) break;
      safe += `.${name}`;
      shape = next;
      offset = revisionQuizPathProperty.lastIndex;
      continue;
    }
    revisionQuizPathIndex.lastIndex = offset;
    const index = revisionQuizPathIndex.exec(rawPath);
    if (index !== null) {
      const position = Number(index[1]);
      if (shape.items === undefined || shape.maxItems === undefined || position >= shape.maxItems) break;
      safe += `[${position}]`;
      shape = shape.items;
      offset = revisionQuizPathIndex.lastIndex;
      continue;
    }
    break;
  }
  return safe;
}

/**
 * Public, value-free projection of revision-quiz request issues. Codes are kept verbatim
 * (they are server constants); paths are rebuilt by revisionQuizPublicPath; identical
 * projected issues are merged so the number of unapproved keys is not disclosed either.
 */
export function revisionQuizPublicIssues(
  issues: readonly Readonly<{ path: string; code: string }>[],
): Array<{ path: string; code: string; message: string }> {
  const seen = new Set<string>();
  const result: Array<{ path: string; code: string; message: string }> = [];
  for (const issue of issues) {
    const path = revisionQuizPublicPath(issue.path);
    const key = `${path}\u0000${issue.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ path, code: issue.code, message: 'A request field does not satisfy the v1 contract.' });
    if (result.length === 12) break;
  }
  return result;
}

function hasBrowserFetchMetadata(request: Pick<FastifyRequest, 'headers'>): boolean {
  return request.headers['sec-fetch-site'] !== undefined ||
    request.headers['sec-fetch-mode'] !== undefined ||
    request.headers['sec-fetch-dest'] !== undefined;
}

function isFastifyError(error: unknown): error is FastifyError {
  return Boolean(error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string');
}

function isRevisionQuizRequest(request: Pick<FastifyRequest, 'url'>): boolean {
  return request.url.split('?', 1)[0] === s3RevisionQuizRoute;
}

function modelTimeout(value: number | undefined): number {
  const timeout = value ?? defaultS3ModelTimeoutMs;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > maximumS3ModelTimeoutMs)
    throw new RangeError(`modelTimeoutMs must be an integer from 1 to ${maximumS3ModelTimeoutMs}.`);
  return timeout;
}

function revisionQuizTimeout(value: number | undefined): number {
  const timeout = value ?? defaultS3RevisionQuizTimeoutMs;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > maximumS3RevisionQuizTimeoutMs)
    throw new RangeError(`revisionQuizTimeoutMs must be an integer from 1 to ${maximumS3RevisionQuizTimeoutMs}.`);
  return timeout;
}

function requestMode(request: FastifyRequest): S3GenerationMode | undefined {
  const value = request.headers[s3ModeHeader];
  if (value === undefined || value === 'mock') return 'mock';
  if (value === 'model') return 'model';
  return undefined;
}

async function generateModelWithDeadline(
  generator: S3ModelGenerator,
  candidate: LearningPlanRequestV1,
  reply: FastifyReply,
  timeoutMs: number,
): Promise<unknown> {
  // A disconnected client has no response to receive and must not start model
  // work. Check before allocating any cancellation promise that could reject
  // without reaching the race below.
  if (reply.raw.destroyed && !reply.raw.writableFinished)
    throw new ModelGenerationCancelledError();

  const controller = new AbortController();
  let timeout: NodeJS.Timeout | undefined;
  let stoppedBy: 'deadline' | 'client' | undefined;
  let rejectCancellation: ((error: Error) => void) | undefined;
  const cancellation = new Promise<never>((_resolve, reject) => { rejectCancellation = reject; });
  const stop = (reason: 'deadline' | 'client') => {
    if (stoppedBy !== undefined) return;
    stoppedBy = reason;
    controller.abort();
    rejectCancellation?.(reason === 'deadline'
      ? new ModelGenerationTimeoutError()
      : new ModelGenerationCancelledError());
  };
  const cancelClosedResponse = () => {
    // ServerResponse emits close after both normal completion and a broken socket.
    if (!reply.raw.writableFinished) stop('client');
  };
  reply.raw.once('close', cancelClosedResponse);

  timeout = setTimeout(() => { stop('deadline'); }, timeoutMs);
  if (reply.raw.destroyed && !reply.raw.writableFinished) stop('client');

  try {
    // Cover a close racing with listener installation without invoking the
    // generator. Awaiting cancellation here also consumes its rejection.
    if (stoppedBy === 'client') return await cancellation;
    try {
      return await Promise.race([
        generator.generate(candidate, Object.freeze({ signal: controller.signal })),
        cancellation,
      ]);
    } catch (error) {
      if (stoppedBy === 'deadline') throw new ModelGenerationTimeoutError();
      if (stoppedBy === 'client') throw new ModelGenerationCancelledError();
      throw error;
    }
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    reply.raw.off('close', cancelClosedResponse);
  }
}

async function generateRevisionQuizWithDeadline(
  generator: S3RevisionQuizGenerator,
  candidate: RevisionQuizRequestV1,
  reply: FastifyReply,
  timeoutMs: number,
): Promise<unknown> {
  if (reply.raw.destroyed && !reply.raw.writableFinished)
    throw new RevisionQuizGenerationCancelledError();

  const controller = new AbortController();
  let timeout: NodeJS.Timeout | undefined;
  let stoppedBy: 'deadline' | 'client' | undefined;
  let rejectCancellation: ((error: Error) => void) | undefined;
  const cancellation = new Promise<never>((_resolve, reject) => { rejectCancellation = reject; });
  const stop = (reason: 'deadline' | 'client') => {
    if (stoppedBy !== undefined) return;
    stoppedBy = reason;
    controller.abort();
    rejectCancellation?.(reason === 'deadline'
      ? new RevisionQuizGenerationTimeoutError()
      : new RevisionQuizGenerationCancelledError());
  };
  const cancelClosedResponse = () => {
    if (!reply.raw.writableFinished) stop('client');
  };
  reply.raw.once('close', cancelClosedResponse);
  timeout = setTimeout(() => { stop('deadline'); }, timeoutMs);
  if (reply.raw.destroyed && !reply.raw.writableFinished) stop('client');

  try {
    if (stoppedBy === 'client') return await cancellation;
    try {
      return await Promise.race([
        generator.generate(candidate, Object.freeze({ signal: controller.signal })),
        cancellation,
      ]);
    } catch (error) {
      if (stoppedBy === 'deadline') throw new RevisionQuizGenerationTimeoutError();
      if (stoppedBy === 'client') throw new RevisionQuizGenerationCancelledError();
      throw error;
    }
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    reply.raw.off('close', cancelClosedResponse);
  }
}

function serviceOptions(value: S3ServiceOptions | LearningPlanGeneratorV1 | undefined): S3ServiceOptions {
  if (value !== undefined && 'generate' in value) return { mockGenerator: value };
  return value ?? {};
}

/** Keeps the original direct-generator entry point operational. */
export function buildS3Service(generator: LearningPlanGeneratorV1): FastifyInstance;
/** Configures the opt-in model route and/or the deterministic mock seam. */
export function buildS3Service(options?: S3ServiceOptions): FastifyInstance;
export function buildS3Service(
  value: S3ServiceOptions | LearningPlanGeneratorV1 = {},
): FastifyInstance {
  const options = serviceOptions(value);
  const mockGenerator = options.mockGenerator ?? new DeterministicMockLearningPlanGenerator();
  const timeoutMs = modelTimeout(options.modelTimeoutMs);
  const revisionTimeoutMs = revisionQuizTimeout(options.revisionQuizTimeoutMs);
  const app = Fastify({
    logger: false,
    bodyLimit: learningPlanLimitsV1.requestBytes,
  });

  // This process is for server-to-server use on loopback, not a browser API.
  app.addHook('onRequest', async (request, reply) => {
    // Host/Origin is deliberately checked before trusting the requested mode.
    // Rejections therefore remain tagged with the closed default (`mock`).
    if (!isRevisionQuizRequest(request)) reply.header(s3ModeHeader, 'mock');
    const host = request.headers.host;
    if (typeof host !== 'string' || !/^(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$/iu.test(host) ||
        request.headers.origin !== undefined) {
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    }
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (!isRevisionQuizRequest(request) && !reply.hasHeader(s3ModeHeader))
      reply.header(s3ModeHeader, 'mock');
    return payload;
  });

  app.get('/health', { exposeHeadRoute: false }, async () => ({ status: 'ok' }));
  if (options.visualFeedbackEvaluator) registerVisualFeedback(app, options.visualFeedbackEvaluator, hasBrowserFetchMetadata);

  app.post('/revision/open-question', {bodyLimit: 100 * 1024}, async (request, reply) => {
    const mode=request.headers[s3ModeHeader];
    if(mode!=='mock'&&!(mode==='model'&&options.openQuestionModel))
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE','This open question route requires mock mode, or model mode when S3 enables it.'));
    reply.header(s3ModeHeader,mode);
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']??''))
      return reply.status(415).send(errorBody('JSON_REQUIRED','Use the application/json media type.'));
    const input=readOpenQuestionInput(request.body);
    if(!input)return reply.status(400).send(errorBody('INVALID_OPEN_QUESTION_REQUEST','Invalid open question input.'));
    if(mode==='mock'&&input.style)return reply.status(400).send(errorBody('INVALID_GENERATION_MODE','Short-answer questions are written in model mode only.'));
    if(mode==='mock')return openQuestionMock(input);
    const controller=new AbortController();
    const closed=()=>{if(!reply.raw.writableFinished)controller.abort();};
    reply.raw.once('close',closed);
    const timer=setTimeout(()=>controller.abort(),12_000);
    try{
      const prompt=await options.openQuestionModel!(input,controller.signal);
      return {mode:'model',notionId:input.notionId,prompt,support:input.support};
    }catch{
      return reply.status(controller.signal.aborted?504:500).send(errorBody('OPEN_QUESTION_GENERATION_FAILED','The model could not write an open question.'));
    }finally{clearTimeout(timer);reply.raw.off('close',closed);}
  });

  if (options.answerFeedbackModel) app.post('/revision/answer-feedback', { bodyLimit: 100 * 1024 }, async (request, reply) => {
    if (hasBrowserFetchMetadata(request))
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    if (request.headers[s3ModeHeader] !== 'model')
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'Answers are only corrected in explicit model mode.'));
    reply.header(s3ModeHeader, 'model');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    const input = readAnswerFeedbackInput(request.body);
    if (!input) return reply.status(400).send(errorBody('INVALID_ANSWER_FEEDBACK_REQUEST', 'Invalid answer feedback input.'));
    const controller = new AbortController();
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      return { mode: 'model', feedback: await options.answerFeedbackModel!(input, controller.signal) };
    } catch {
      return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('ANSWER_FEEDBACK_FAILED', 'The model could not correct the answer.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  if (options.enrichmentModel) app.post('/notion/enrich', { bodyLimit: 100 * 1024 }, async (request, reply) => {
    if (hasBrowserFetchMetadata(request))
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    if (request.headers[s3ModeHeader] !== 'model')
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'Notion content is only written in explicit model mode.'));
    reply.header(s3ModeHeader, 'model');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    const input = readEnrichmentInput(request.body);
    if (!input) return reply.status(400).send(errorBody('INVALID_ENRICHMENT_REQUEST', 'Invalid notion enrichment input.'));
    const controller = new AbortController();
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => controller.abort(), input.kind.startsWith('lesson_') ? 75_000 : 45_000);
    try {
      return { mode: 'model', proposal: await options.enrichmentModel!(input, controller.signal) };
    } catch {
      return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('ENRICHMENT_FAILED', 'The model could not write this content.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  if (options.chapterWritingModel) app.post('/chapter/write', { bodyLimit: 200 * 1024 }, async (request, reply) => {
    if (hasBrowserFetchMetadata(request))
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    if (request.headers[s3ModeHeader] !== 'model')
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'Chapter lessons are only written in explicit model mode.'));
    reply.header(s3ModeHeader, 'model');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    const input = readChapterWritingInput(request.body);
    if (!input) return reply.status(400).send(errorBody('INVALID_CHAPTER_WRITING_REQUEST', 'Invalid chapter writing input.'));
    const controller = new AbortController();
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => controller.abort(), 110_000);
    try {
      return { mode: 'model', sections: await options.chapterWritingModel!(input, controller.signal) };
    } catch {
      return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('CHAPTER_WRITING_FAILED', 'The model could not write this chapter.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  if (options.chapterBossModel) app.post('/chapter/boss', { bodyLimit: 200 * 1024 }, async (request, reply) => {
    if (hasBrowserFetchMetadata(request))
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    if (request.headers[s3ModeHeader] !== 'model')
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'A chapter boss is only written in explicit model mode.'));
    reply.header(s3ModeHeader, 'model');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    const input = readBossInput(request.body);
    if (!input) return reply.status(400).send(errorBody('INVALID_BOSS_REQUEST', 'Invalid chapter boss input.'));
    const controller = new AbortController();
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => controller.abort(), 75_000);
    try {
      return { mode: 'model', questions: await options.chapterBossModel!(input, controller.signal) };
    } catch {
      return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('BOSS_FAILED', 'The model could not write this chapter boss.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  if (options.tutorModel) app.post('/tutor/reply', { bodyLimit: 200 * 1024 }, async (request, reply) => {
    if (hasBrowserFetchMetadata(request))
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    if (request.headers[s3ModeHeader] !== 'model')
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'The tutor only answers in explicit model mode.'));
    reply.header(s3ModeHeader, 'model');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    const input = readTutorInput(request.body);
    if (!input) return reply.status(400).send(errorBody('INVALID_TUTOR_REQUEST', 'Invalid tutor input.'));
    const controller = new AbortController();
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => controller.abort(), 40_000);
    try {
      return { mode: 'model', reply: await options.tutorModel!(input, controller.signal) };
    } catch {
      return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('TUTOR_REPLY_FAILED', 'The model could not answer.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  if (options.flashcardModel) app.post('/revision/flashcards', { bodyLimit: 1_200 * 1024 }, async (request, reply) => {
    if (hasBrowserFetchMetadata(request))
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    if (request.headers[s3ModeHeader] !== 'model')
      return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'Flashcards are only written in explicit model mode.'));
    reply.header(s3ModeHeader, 'model');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    const cards = readFlashcardInput(request.body);
    if (!cards) return reply.status(400).send(errorBody('INVALID_FLASHCARD_REQUEST', 'Invalid flashcard input.'));
    const controller = new AbortController();
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => controller.abort(), 18_000);
    try {
      return { mode: 'model', cards: await options.flashcardModel!(cards, controller.signal) };
    } catch {
      return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('FLASHCARD_GENERATION_FAILED', 'The model could not write the flashcards.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  app.post('/concepts/qualify', { bodyLimit: 160 * 1024 }, async (request, reply) => {
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    try {
      const mode = request.headers[s3ModeHeader];
      const input = parseConceptQualificationRequestV1(request.body, mode);
      if (mode !== 'model') {
        reply.header(s3ModeHeader, 'mock');
        return qualifyConceptsMock(input);
      }
      if (!options.qualificationModel)
        return reply.status(400).send(errorBody('MODEL_MODE_DISABLED', 'Semantic qualification by a model is not enabled on this S3.'));
      const controller = new AbortController();
      const closed = () => controller.abort();
      reply.raw.on('close', closed);
      // A course of 200 notions against 50 candidates takes the model about a minute.
      const timer = setTimeout(() => controller.abort(), 90_000);
      try {
        const qualification = await qualifyConceptsWithModel(input, options.qualificationModel, controller.signal);
        reply.header(s3ModeHeader, 'model');
        return qualification;
      } catch {
        return reply.status(controller.signal.aborted ? 504 : 502).send(errorBody('QUALIFICATION_MODEL_FAILED', 'The model could not qualify the notions.'));
      } finally { clearTimeout(timer); reply.raw.off('close', closed); }
    } catch (error) {
      if (error instanceof ConceptQualificationValidationError)
        return reply.status(400).send({ ...errorBody('INVALID_CONCEPT_QUALIFICATION_REQUEST', 'Invalid qualification request.'), issues: error.issues.slice(0, 12) });
      throw error;
    }
  });

  // Lets the API announce the AI outline only when this S3 can actually write it.
  app.get('/learning/topic-model', async (_request, reply) => {
    reply.header(s3ModeHeader, 'model');
    return { enabled: options.modelModeEnabled === true && options.topicPlanModel !== undefined };
  });

  // Topic-only v2 deliberately never enters the source/model-generation route. Its model mode sends only the
  // topic, the objective and the level to the provider, and needs its own opt-in (topicPlanModel).
  app.post('/learning/topic-preview', {bodyLimit: 8192}, async (request, reply) => {
    const mode = requestMode(request);
    const model = mode === 'model' && options.modelModeEnabled === true && options.topicPlanModel !== undefined;
    if (mode !== 'mock' && !model)
      return reply.status(403).send(errorBody('TOPIC_MOCK_ONLY', 'Topic previews are mock-only on this server.'));
    reply.header(s3ModeHeader, model ? 'model' : 'mock');
    if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    let input;
    try { input = parseTopicLearningPlanRequestV2(request.body); }
    catch (error) {
      if (!(error instanceof LearningPlanValidationError)) throw error;
      return reply.status(400).send(errorBody('INVALID_TOPIC_PLAN_REQUEST', 'The request does not satisfy the topic-only v2 contract.'));
    }
    if (!model) return parseTopicLearningPlanResultV2(topicOnlyMockPlan(input), input);
    const controller = new AbortController();
    let timedOut = false;
    const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', closed);
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, topicPlanModelTimeoutMs);
    try {
      return parseTopicLearningPlanResultV2(await options.topicPlanModel!(input, controller.signal), input);
    } catch (error) {
      if (timedOut) return reply.status(504).send(errorBody('MODEL_GENERATION_TIMEOUT', 'The model generation deadline was exceeded.'));
      if (controller.signal.aborted) return reply.status(503).send(errorBody('MODEL_GENERATION_CANCELLED', 'The model generation attempt was cancelled.'));
      // A reply that breaks the outline rules is a model outcome; anything else (key, quota, network) is the provider.
      const outline = error instanceof LearningPlanValidationError ||
        (error instanceof Error && ['MODEL_RESPONSE_NOT_JSON', 'MODEL_RESPONSE_SHAPE', 'MODEL_RESPONSE_TRUNCATED'].includes(error.message));
      console.error('S3 model topic plan failed: ' + (outline ? (error as Error).message || 'CONTRACT' : error instanceof Error ? error.name : typeof error));
      return outline
        ? reply.status(500).send(errorBody('INVALID_GENERATOR_RESULT', 'The model could not write a valid outline for this topic.'))
        : reply.status(500).send(errorBody('GENERATION_FAILED', 'The model provider could not be reached.'));
    } finally { clearTimeout(timer); reply.raw.off('close', closed); }
  });

  app.post('/learning/contextualize', {
    config: { description: 'Local v1 learning_plan contract. See openapi.yaml.' },
    onRequest: async (request, reply) => {
      const mode = requestMode(request);
      if (mode === undefined)
        return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'Use mock or model generation mode.'));
      reply.header(s3ModeHeader, mode);
      if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
        return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    },
  }, async (request, reply) => {
    let parsedRequest;
    try {
      parsedRequest = parseLearningPlanRequestV1(request.body);
    } catch (error) {
      if (error instanceof LearningPlanValidationError) {
        return reply.status(400).send(errorBody(
          'INVALID_LEARNING_PLAN_REQUEST',
          'The request does not satisfy the learning_plan v1 contract.',
          error.issues.slice(0, 12).map(issue => ({
            path: issue.path.length <= 160 && /^[.$a-zA-Z0-9_\[\]]+$/u.test(issue.path) ? issue.path : '$',
            code: issue.code,
            message: 'A request field does not satisfy the v1 contract.',
          })),
        ));
      }
      throw error;
    }

    const mode = requestMode(request);
    if (mode === undefined) throw new Error('Generation mode was not validated.');
    let generator: LearningPlanGeneratorV1 = mockGenerator;
    if (mode === 'model') {
      if (options.modelModeEnabled !== true)
        return reply.status(403).send(errorBody(
          'MODEL_MODE_DISABLED',
          'Model mode requires an explicit server opt-in.',
        ));
      if (request.headers[s3SourceAuthorizationHeader] !== 'true')
        return reply.status(403).send(errorBody(
          'SOURCE_TEXT_AUTHORIZATION_REQUIRED',
          'Model mode requires explicit authorization to send prepared source text.',
        ));
      if (options.modelGenerator === undefined)
        return reply.status(503).send(errorBody(
          'MODEL_GENERATOR_UNAVAILABLE',
          'No model generator is injected into this service.',
        ));
      generator = {
        generate: candidate => generateModelWithDeadline(options.modelGenerator!, candidate, reply, timeoutMs),
      };
    }

    try {
      return await generateLearningPlanV1(generator, parsedRequest);
    } catch (error) {
      if (error instanceof ModelGenerationTimeoutError)
        return reply.status(504).send(errorBody(
          'MODEL_GENERATION_TIMEOUT',
          'The model generation deadline was exceeded.',
        ));
      if (error instanceof ModelGenerationCancelledError)
        return reply.status(503).send(errorBody(
          'MODEL_GENERATION_CANCELLED',
          'The model generation attempt was cancelled.',
        ));
      // Operator diagnostic for model attempts: issue paths and codes or the adapter code, never values.
      if (mode === 'model')
        console.error('S3 model learning plan rejected: ' + (error instanceof LearningPlanValidationError
          ? error.issues.slice(0, 8).map(issue =>
            (issue.path.length <= 160 && /^[.$a-zA-Z0-9_\[\]]+$/u.test(issue.path) ? issue.path : '$') + ' ' + issue.code).join('; ')
          : error instanceof LearningPlanModelAdapterError ? error.code : error instanceof Error ? error.name : typeof error));
      if (error instanceof LearningPlanValidationError)
        return reply.status(500).send(errorBody(
          'INVALID_GENERATOR_RESULT',
          'The injected generator returned an invalid learning_plan v1 result.',
        ));
      return reply.status(500).send(errorBody(
        'GENERATION_FAILED',
        'The injected generator could not produce a learning plan.',
      ));
    }
  });

  if (options.revisionQuizEnabled === true) app.post(s3RevisionQuizRoute, {
    bodyLimit: revisionQuizLimitsV1.requestBytes,
    config: {
      description: 'Internal server-to-server revision_quiz v1 generation. The response contains the answer key.',
    },
    onRequest: async (request, reply) => {
      reply.header(s3ModeHeader, options.revisionQuizGeneration ?? 'mock');
      // The response carries the answer key: additionally refuse anything that
      // identifies itself as a browser fetch, even without an Origin header.
      if (hasBrowserFetchMetadata(request))
        return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
      if (request.headers[s3RevisionQuizAuthorizationHeader] !== 'true')
        return reply.status(403).send(errorBody(
          'REVISION_QUIZ_AUTHORIZATION_REQUIRED',
          'Revision quiz generation requires explicit authorization on every request.',
        ));
      if (options.revisionQuizGenerator === undefined)
        return reply.status(503).send(errorBody(
          'REVISION_QUIZ_GENERATOR_UNAVAILABLE',
          'No revision quiz generator is injected into this service.',
        ));
      if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
        return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    },
  }, async (request, reply) => {
    let candidate: RevisionQuizRequestV1;
    try {
      // generateRevisionQuizQuestionV1 repeats this validation before invoking
      // the port; validating here gives request failures their stable 400 map.
      candidate = parseRevisionQuizRequestV1(request.body);
    } catch (error) {
      if (error instanceof RevisionQuizValidationError)
        return reply.status(400).send(errorBody(
          'INVALID_REVISION_QUIZ_REQUEST',
          'The request does not satisfy the revision_quiz v1 contract.',
          revisionQuizPublicIssues(error.issues),
        ));
      throw error;
    }

    const generator: RevisionQuizGeneratorV1 = {
      generate: value => generateRevisionQuizWithDeadline(
        options.revisionQuizGenerator!, value, reply, revisionTimeoutMs,
      ),
    };
    try {
      // Deliberately returns the server-only prepared object, including its
      // correction key. A browser-safe prompt must be projected elsewhere.
      return await generateRevisionQuizQuestionV1(generator, candidate);
    } catch (error) {
      if (error instanceof RevisionQuizGenerationTimeoutError)
        return reply.status(504).send(errorBody(
          'REVISION_QUIZ_GENERATION_TIMEOUT',
          'The revision quiz generation deadline was exceeded.',
        ));
      if (error instanceof RevisionQuizGenerationCancelledError)
        return reply.status(503).send(errorBody(
          'REVISION_QUIZ_GENERATION_CANCELLED',
          'The revision quiz generation attempt was cancelled.',
        ));
      if (error instanceof RevisionQuizValidationError)
        return reply.status(500).send(errorBody(
          'INVALID_REVISION_QUIZ_GENERATOR_RESULT',
          'The injected generator returned an invalid revision_quiz v1 result.',
        ));
      return reply.status(500).send(errorBody(
        'REVISION_QUIZ_GENERATION_FAILED',
        'The injected generator could not produce a revision quiz.',
      ));
    }
  });

  if (options.revisionTrueFalseMockEnabled === true || options.trueFalseModel) app.post(s3RevisionTrueFalseRoute, {
    bodyLimit: revisionQuizLimitsV1.requestBytes,
    onRequest: async (request, reply) => {
      if (hasBrowserFetchMetadata(request))
        return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
      if (request.headers[s3TrueFalseAuthorizationHeader] !== 'true')
        return reply.status(403).send(errorBody('TRUE_FALSE_AUTHORIZATION_REQUIRED', 'Explicit authorization is required.'));
      const mode = request.headers[s3ModeHeader];
      if (!(mode === 'mock' && options.revisionTrueFalseMockEnabled === true) && !(mode === 'model' && options.trueFalseModel))
        return reply.status(400).send(errorBody('INVALID_GENERATION_MODE', 'This route only accepts the generation mode that S3 enables.'));
      reply.header(s3ModeHeader, mode);
      if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? ''))
        return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    },
  }, async (request, reply) => {
    const input = request.body;
    const invalid = () => reply.status(400).send(errorBody('INVALID_TRUE_FALSE_REQUEST', 'Invalid true/false request.'));
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !Object.hasOwn(input, 'task') || (input as { task?: unknown }).task !== 'revision_true_false')
      return invalid();
    // The pilot intentionally shares the existing validated target/support envelope
    // while keeping its own wire discriminator and server-side capability.
    let candidate: RevisionQuizRequestV1;
    try {
      candidate = parseRevisionQuizRequestV1({ ...input, task: 'revision_quiz_single_choice' });
    } catch (error) {
      if (error instanceof RevisionQuizValidationError) return invalid();
      throw error;
    }
    if (request.headers[s3ModeHeader] === 'model') {
      const controller = new AbortController();
      const closed = () => { if (!reply.raw.writableFinished) controller.abort(); };
      reply.raw.once('close', closed);
      const timer = setTimeout(() => controller.abort(), 20_000);
      try {
        const prepared = await options.trueFalseModel!(candidate.target, candidate.support, controller.signal);
        return prepared ? { status: 'prepared', prepared } : { status: 'insufficient_support' };
      } catch {
        return reply.status(controller.signal.aborted ? 504 : 500).send(errorBody('TRUE_FALSE_GENERATION_FAILED', 'The model could not write a true/false statement.'));
      } finally { clearTimeout(timer); reply.raw.off('close', closed); }
    }
    const prepared = prepareMockTrueFalse(candidate.target, candidate.support);
    // This is a server-only response. A Knowledge API must project only the
    // prompt to clients and keep the answer key server-side.
    return prepared ? { status: 'prepared', prepared } : { status: 'insufficient_support' };
  });

  app.setNotFoundHandler(async (_request, reply) =>
    reply.status(404).send(errorBody('NOT_FOUND', 'No S3 route matches this request.')));

  app.setErrorHandler(async (error, request, reply) => {
    if (isFastifyError(error) && error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    if (isFastifyError(error) && error.code === 'FST_ERR_CTP_BODY_TOO_LARGE')
      return reply.status(413).send(errorBody(
        'REQUEST_TOO_LARGE',
        `The JSON request exceeds ${(isRevisionQuizRequest(request) || request.url.split('?', 1)[0] === s3RevisionTrueFalseRoute)
          ? revisionQuizLimitsV1.requestBytes
          : learningPlanLimitsV1.requestBytes} bytes.`,
      ));
    if (isFastifyError(error) &&
      (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || error.code === 'FST_ERR_CTP_EMPTY_JSON_BODY'))
      return reply.status(400).send(errorBody('INVALID_JSON', 'The request body is not valid JSON.'));
    if (error instanceof SyntaxError && 'statusCode' in error && error.statusCode === 400)
      return reply.status(400).send(errorBody('INVALID_JSON', 'The request body is not valid JSON.'));
    return reply.status(500).send(errorBody('INTERNAL_ERROR', 'The local S3 service could not process the request.'));
  });

  return app;
}

export async function listenOnLoopback(app: Pick<FastifyInstance, 'listen'>, port: number): Promise<string> {
  return await app.listen({ host: s3LoopbackHost, port });
}
