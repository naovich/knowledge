import {
  generateLearningPlanV1,
  learningPlanLimitsV1,
  LearningPlanValidationError,
  parseLearningPlanRequestV1,
  type LearningPlanGeneratorV1,
} from '@knowledge/s3-learning-plan-contract';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';

export const s3LoopbackHost = '127.0.0.1' as const;

type ErrorBody = {
  error: {
    code: string;
    message: string;
    issues?: Array<{ path: string; code: string; message: string }>;
  };
};

function errorBody(code: string, message: string, issues?: ErrorBody['error']['issues']): ErrorBody {
  return { error: { code, message, ...(issues === undefined ? {} : { issues }) } };
}

function isFastifyError(error: unknown): error is FastifyError {
  return Boolean(error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string');
}

export function buildS3Service(generator: LearningPlanGeneratorV1): FastifyInstance {
  const app = Fastify({
    logger: false,
    bodyLimit: learningPlanLimitsV1.requestBytes,
  });

  // This process is for server-to-server use on loopback, not a browser API.
  app.addHook('onRequest', async (request, reply) => {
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
    reply.header('x-knowledge-s3-mode', 'mock');
    return payload;
  });

  app.get('/health', { exposeHeadRoute: false }, async () => ({ status: 'ok' }));

  app.post('/learning/contextualize', {
    config: { description: 'Local v1 learning_plan contract. See openapi.yaml.' },
    onRequest: async (request, reply) => {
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

    try {
      return await generateLearningPlanV1(generator, parsedRequest);
    } catch (error) {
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
