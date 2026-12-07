import {
  generateLearningPlanV1,
  learningPlanLimitsV1,
  LearningPlanValidationError,
  parseLearningPlanRequestV1,
  type LearningPlanGeneratorV1,
  type LearningPlanRequestV1,
} from '@knowledge/s3-learning-plan-contract';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';

import { DeterministicMockLearningPlanGenerator } from './mock-generator.ts';

export const s3LoopbackHost = '127.0.0.1' as const;
export const s3ModeHeader = 'x-knowledge-s3-mode' as const;
export const s3SourceAuthorizationHeader = 'x-knowledge-s3-authorize-source-text' as const;
export const defaultS3ModelTimeoutMs = 10_000;
export const maximumS3ModelTimeoutMs = 30_000;

export type S3GenerationMode = 'mock' | 'model';
export type S3ModelGenerationContext = Readonly<{ signal: AbortSignal }>;
export type S3ModelGenerator = {
  generate(request: LearningPlanRequestV1, context?: S3ModelGenerationContext): Promise<unknown>;
};

export type S3ServiceOptions = Readonly<{
  /** Test seam for the bundled deterministic behavior. Runtime callers should omit it. */
  mockGenerator?: LearningPlanGeneratorV1;
  /** Optional, provider-neutral capability. Merely injecting it does not enable model mode. */
  modelGenerator?: S3ModelGenerator;
  /** Independent server-side opt-in. Defaults to false. */
  modelModeEnabled?: boolean;
  /** Hard upper bound for one model-mode generation attempt. */
  modelTimeoutMs?: number;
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

function errorBody(code: string, message: string, issues?: ErrorBody['error']['issues']): ErrorBody {
  return { error: { code, message, ...(issues === undefined ? {} : { issues }) } };
}

function isFastifyError(error: unknown): error is FastifyError {
  return Boolean(error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string');
}

function modelTimeout(value: number | undefined): number {
  const timeout = value ?? defaultS3ModelTimeoutMs;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > maximumS3ModelTimeoutMs)
    throw new RangeError(`modelTimeoutMs must be an integer from 1 to ${maximumS3ModelTimeoutMs}.`);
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
  const app = Fastify({
    logger: false,
    bodyLimit: learningPlanLimitsV1.requestBytes,
  });

  // This process is for server-to-server use on loopback, not a browser API.
  app.addHook('onRequest', async (request, reply) => {
    // Host/Origin is deliberately checked before trusting the requested mode.
    // Rejections therefore remain tagged with the closed default (`mock`).
    reply.header(s3ModeHeader, 'mock');
    const host = request.headers.host;
    if (typeof host !== 'string' || !/^(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$/iu.test(host) ||
        request.headers.origin !== undefined) {
      return reply.status(403).send(errorBody('LOCAL_SERVER_REQUIRED', 'Use a local server-to-server request.'));
    }
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (!reply.hasHeader(s3ModeHeader)) reply.header(s3ModeHeader, 'mock');
    return payload;
  });

  app.get('/health', { exposeHeadRoute: false }, async () => ({ status: 'ok' }));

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

  app.setNotFoundHandler(async (_request, reply) =>
    reply.status(404).send(errorBody('NOT_FOUND', 'No S3 route matches this request.')));

  app.setErrorHandler(async (error, _request, reply) => {
    if (isFastifyError(error) && error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
      return reply.status(415).send(errorBody('JSON_REQUIRED', 'Use the application/json media type.'));
    if (isFastifyError(error) && error.code === 'FST_ERR_CTP_BODY_TOO_LARGE')
      return reply.status(413).send(errorBody(
        'REQUEST_TOO_LARGE',
        `The JSON request exceeds ${learningPlanLimitsV1.requestBytes} bytes.`,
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
