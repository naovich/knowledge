import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import test from 'node:test';

import {
  learningPlanContractVersion,
  topicLearningPlanContractVersion,
  type TopicLearningPlanRequestV2,
  learningPlanLimitsV1,
  type LearningPlanRequestV1,
} from '@knowledge/s3-learning-plan-contract';

import {
  buildS3Service,
  listenOnLoopback,
  maximumS3ModelTimeoutMs,
  type S3ModelGenerator,
  type S3ServiceOptions,
} from '../src/server.ts';
import { DeterministicMockLearningPlanGenerator } from '../src/mock-generator.ts';

const request = (targetLevel: LearningPlanRequestV1['targetLevel'] = 'advanced'): LearningPlanRequestV1 => ({
  contractVersion: learningPlanContractVersion,
  task: 'learning_plan',
  targetLevel,
  topic: 'Synthetic orchestration',
  objective: 'Test only the local contract boundary.',
  sources: [
    {
      sourceId: 'source-alpha',
      blocks: [
        { blockId: 'alpha-1', text: 'Synthetic alpha premise.' },
        { blockId: 'alpha-2', text: 'Synthetic alpha consequence.' },
      ],
      semanticAnalysis: {
        summary: { text: 'Synthetic alpha summary.', sourceBlockIds: ['alpha-1', 'alpha-2'] },
        keyIdeas: [{ text: 'Synthetic alpha idea.', sourceBlockIds: ['alpha-1'] }],
        conceptCandidates: [{ label: 'Alpha', sourceBlockIds: ['alpha-2'] }],
      },
    },
    { sourceId: 'source-beta', blocks: [{ blockId: 'beta-1', text: 'Synthetic beta evidence.' }] },
    { sourceId: 'source-empty', blocks: [] },
  ],
});

function modelResult(candidate: LearningPlanRequestV1) {
  return {
    contractVersion: learningPlanContractVersion,
    kind: 'learning_plan' as const,
    targetLevel: candidate.targetLevel,
    title: 'Synthetic fake-model plan',
    modules: [{ moduleId: 'module-1', title: 'Synthetic module', blocks: [{
      blockId: 'plan-block-1',
      title: 'Synthetic multi-source block',
      learningObjective: 'Inspect the cited synthetic evidence.',
      provenance: { kind: 'source' as const, references: [
        { sourceId: 'source-alpha', blockIds: ['alpha-1'] },
        { sourceId: 'source-beta', blockIds: ['beta-1'] },
      ] },
    }] }],
    warnings: [{ code: 'SOURCE_UNUSABLE' as const, sourceId: 'source-empty', message: 'No prepared blocks.' }],
    unusableSources: [{ sourceId: 'source-empty', reason: 'NO_BLOCKS' as const, message: 'No prepared blocks.' }],
  };
}

const authorizedModelHeaders = {
  'x-knowledge-s3-mode': 'model',
  'x-knowledge-s3-authorize-source-text': 'true',
};

async function fixture(t: test.TestContext, options: S3ServiceOptions = {}) {
  const app = buildS3Service(options);
  await app.ready();
  t.after(() => app.close());
  return app;
}

test('preserves the original direct-generator constructor signature and behavior', async t => {
  const app = buildS3Service(new DeterministicMockLearningPlanGenerator());
  await app.ready();
  t.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
  assert.equal(response.statusCode, 200);
  assert.match(response.json().title, /advanced/u);
});

test('exposes only the narrow health and contextualize interface', async t => {
  const app = await fixture(t);
  assert(app.hasRoute({ method: 'GET', url: '/health' }));
  assert(app.hasRoute({ method: 'POST', url: '/learning/contextualize' }));
  assert.equal(app.hasRoute({ method: 'HEAD', url: '/health' }), false);

  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: 'ok' });
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.equal(health.headers['x-knowledge-s3-mode'], 'mock');

  const absent = await app.inject({ method: 'GET', url: '/sources' });
  assert.equal(absent.statusCode, 404);
  assert.equal(absent.json().error.code, 'NOT_FOUND');
});

test('mock is deterministic, uses the actual level, and preserves verified multi-source references', async t => {
  const app = await fixture(t);
  const candidate = request('expert');
  const first = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: candidate });
  const second = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: candidate });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body, second.body);

  const result = first.json();
  assert.equal(result.targetLevel, 'expert');
  assert.match(result.title, /expert/);
  assert.match(result.modules[0].blocks[0].learningObjective, /expert/);
  assert.deepEqual(result.modules[0].blocks[0].provenance.references, [{
    sourceId: 'source-alpha', blockIds: ['alpha-1', 'alpha-2'],
  }]);
  assert.deepEqual(result.modules[0].blocks[1].provenance.references, [{
    sourceId: 'source-beta', blockIds: ['beta-1'],
  }]);
  assert.deepEqual(result.unusableSources, [{
    sourceId: 'source-empty',
    reason: 'NO_BLOCKS',
    message: 'The mock could not use this source because it contains no prepared blocks.',
  }]);
  assert.deepEqual(result.warnings, [{
    code: 'SOURCE_UNUSABLE',
    sourceId: 'source-empty',
    message: 'The source has no prepared blocks and was not used by the mock plan.',
  }]);
});

test('mock honestly marks references beyond the v1 citation bound as partial', async t => {
  const app = await fixture(t);
  const candidate = request();
  candidate.sources = [{
    sourceId: 'wide-source',
    blocks: Array.from({ length: learningPlanLimitsV1.blockIdsPerReference + 1 }, (_, index) => ({
      blockId: `block-${index + 1}`,
      text: `Synthetic evidence ${index + 1}.`,
    })),
  }];
  const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: candidate });
  assert.equal(response.statusCode, 200);
  const result = response.json();
  assert.equal(result.modules[0].blocks[0].provenance.references[0].blockIds.length, 64);
  assert.deepEqual(result.warnings.map((warning: { code: string; sourceId: string }) => [warning.code, warning.sourceId]), [
    ['SOURCE_PARTIAL', 'wide-source'],
  ]);
});

test('mock truncates a long Unicode topic without splitting a surrogate pair', async t => {
  const app = await fixture(t);
  const candidate = request();
  candidate.topic = 'x'.repeat(277) + '🧪' + 'y'.repeat(20);
  const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: candidate });
  assert.equal(response.statusCode, 200);
  const title = response.json().title as string;
  assert(title.isWellFormed());
  assert(title.length <= learningPlanLimitsV1.title);
  assert.match(title, /…$/);
});

test('accepts an injected mock fixture only when unused and unusable sources are honestly accounted for', async t => {
  const app = await fixture(t, { mockGenerator: { async generate(candidate) {
    return {
      contractVersion: learningPlanContractVersion,
      kind: 'learning_plan',
      targetLevel: candidate.targetLevel,
      title: 'Synthetic injected plan',
      modules: [{ moduleId: 'module-1', title: 'Synthetic module', blocks: [{
        blockId: 'plan-block-1',
        title: 'Synthetic alpha block',
        learningObjective: 'Inspect the cited synthetic alpha evidence.',
        provenance: { kind: 'source', references: [{ sourceId: 'source-alpha', blockIds: ['alpha-1'] }] },
      }] }],
      warnings: [
        { code: 'SOURCE_UNUSED', sourceId: 'source-beta', message: 'The injected fixture did not select this source.' },
        { code: 'SOURCE_UNUSABLE', sourceId: 'source-empty', message: 'The source contains no prepared blocks.' },
      ],
      unusableSources: [{ sourceId: 'source-empty', reason: 'NO_BLOCKS', message: 'No prepared blocks are available.' }],
    };
  } } });
  const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().warnings.map((warning: { code: string; sourceId: string }) => [warning.code, warning.sourceId]), [
    ['SOURCE_UNUSED', 'source-beta'],
    ['SOURCE_UNUSABLE', 'source-empty'],
  ]);
});

test('keeps model mode behind injection, server opt-in, and per-request source authorization', async t => {
  let calls = 0;
  const fakeModel: S3ModelGenerator = {
    async generate(candidate, context) {
      calls += 1;
      assert(context?.signal instanceof AbortSignal);
      return modelResult(candidate);
    },
  };

  await t.test('default runtime has no enabled model route', async t => {
    const app = await fixture(t);
    const response = await app.inject({
      method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
    assert.equal(response.json().error.code, 'MODEL_MODE_DISABLED');
  });

  await t.test('injection alone does not opt the server in', async t => {
    const app = await fixture(t, { modelGenerator: fakeModel });
    const response = await app.inject({
      method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'MODEL_MODE_DISABLED');
  });

  await t.test('server opt-in still requires exact authorization on every request', async t => {
    const app = await fixture(t, { modelGenerator: fakeModel, modelModeEnabled: true });
    for (const authorization of [undefined, 'false', 'TRUE']) {
      const headers = {
        'x-knowledge-s3-mode': 'model',
        ...(authorization === undefined ? {} : { 'x-knowledge-s3-authorize-source-text': authorization }),
      };
      const response = await app.inject({ method: 'POST', url: '/learning/contextualize', headers, payload: request() });
      assert.equal(response.statusCode, 403);
      assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
      assert.equal(response.json().error.code, 'SOURCE_TEXT_AUTHORIZATION_REQUIRED');
    }
  });

  await t.test('server opt-in and authorization do not substitute for injection', async t => {
    const app = await fixture(t, { modelModeEnabled: true });
    const response = await app.inject({
      method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
    assert.equal(response.json().error.code, 'MODEL_GENERATOR_UNAVAILABLE');
  });

  await t.test('an opted-in, authorized request uses only the fake model and is tagged model', async t => {
    const app = await fixture(t, { modelGenerator: fakeModel, modelModeEnabled: true });
    const response = await app.inject({
      method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
    assert.equal(response.json().title, 'Synthetic fake-model plan');
  });

  assert.equal(calls, 1);
});

test('never falls back between explicit mock and model modes', async t => {
  let mockCalls = 0;
  let modelCalls = 0;
  const app = await fixture(t, {
    modelModeEnabled: true,
    modelGenerator: { async generate() { modelCalls += 1; throw new Error('synthetic model failure'); } },
    mockGenerator: {
      async generate(candidate) {
        mockCalls += 1;
        return modelResult(candidate);
      },
    },
  });
  const response = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
  });
  assert.equal(response.statusCode, 500);
  assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(response.json().error.code, 'GENERATION_FAILED');
  assert.equal(mockCalls, 0);

  const mockResponse = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: { 'x-knowledge-s3-mode': 'mock' }, payload: request(),
  });
  assert.equal(mockResponse.statusCode, 200);
  assert.equal(mockResponse.headers['x-knowledge-s3-mode'], 'mock');
  assert.equal(mockCalls, 1);
  assert.equal(modelCalls, 1);
});

test('bounds model execution time and aborts the injected fake model signal', async t => {
  let signal: AbortSignal | undefined;
  const app = await fixture(t, {
    modelModeEnabled: true,
    modelTimeoutMs: 10,
    modelGenerator: {
      async generate(_candidate, context) {
        signal = context?.signal;
        return await new Promise(() => {});
      },
    },
  });
  const response = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
  });
  assert.equal(response.statusCode, 504);
  assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(response.json().error.code, 'MODEL_GENERATION_TIMEOUT');
  assert.equal(signal?.aborted, true);
});

test('cancels model work when the HTTP client closes after its request body was received', async t => {
  let signal: AbortSignal | undefined;
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  let markAborted!: () => void;
  const aborted = new Promise<void>(resolve => { markAborted = resolve; });
  const app = buildS3Service({
    modelModeEnabled: true,
    modelTimeoutMs: 1_000,
    modelGenerator: {
      async generate(_candidate, context) {
        signal = context?.signal;
        markStarted();
        return await new Promise((_resolve, reject) => {
          context?.signal.addEventListener('abort', () => {
            markAborted();
            reject(new Error('synthetic cancellation'));
          }, { once: true });
        });
      },
    },
  });
  let address: string;
  try {
    address = await app.listen({ host: '127.0.0.1', port: 0 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('This sandbox does not permit opening a real loopback HTTP socket.');
      return;
    }
    throw error;
  }
  t.after(() => app.close());
  const url = new URL('/learning/contextualize', address);
  const body = JSON.stringify(request());
  const clientError = new Promise<Error>(resolve => {
    const clientRequest = httpRequest(url, {
      method: 'POST',
      headers: {
        ...authorizedModelHeaders,
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    });
    clientRequest.once('error', resolve);
    clientRequest.end(body);
    void started.then(() => clientRequest.destroy(new Error('synthetic client disconnect')));
  });
  await started;
  await aborted;
  assert.equal(signal?.aborted, true);
  assert.match((await clientError).message, /synthetic client disconnect/u);
  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(health.statusCode, 200);
});

test('does not start model work or leave an unhandled rejection for a pre-closed response', async t => {
  let modelCalls = 0;
  let markHandlerEntered!: () => void;
  const handlerEntered = new Promise<void>(resolve => { markHandlerEntered = resolve; });
  let markCancellationHandled!: () => void;
  const cancellationHandled = new Promise<void>(resolve => { markCancellationHandled = resolve; });
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const app = buildS3Service({
    modelModeEnabled: true,
    modelTimeoutMs: 1_000,
    modelGenerator: {
      async generate(candidate) {
        modelCalls += 1;
        return modelResult(candidate);
      },
    },
  });
  app.addHook('preHandler', async (incoming, reply) => {
    if (incoming.url !== '/learning/contextualize') return;
    markHandlerEntered();
    if (reply.raw.destroyed) return;
    await new Promise<void>(resolve => { reply.raw.once('close', resolve); });
  });
  app.addHook('onSend', async (incoming, reply, payload) => {
    if (incoming.url === '/learning/contextualize') {
      assert.equal(reply.statusCode, 503);
      assert.equal(reply.getHeader('x-knowledge-s3-mode'), 'model');
      assert.equal(JSON.parse(String(payload)).error.code, 'MODEL_GENERATION_CANCELLED');
      markCancellationHandled();
    }
    return payload;
  });

  let address: string;
  try {
    address = await app.listen({ host: '127.0.0.1', port: 0 });
  } catch (error) {
    process.off('unhandledRejection', onUnhandled);
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('This sandbox does not permit opening a real loopback HTTP socket.');
      return;
    }
    throw error;
  }
  t.after(() => app.close());

  const url = new URL('/learning/contextualize', address);
  const body = JSON.stringify(request());
  const clientRequest = httpRequest(url, {
    method: 'POST',
    headers: {
      ...authorizedModelHeaders,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    },
  });
  const clientError = new Promise<Error>(resolve => { clientRequest.once('error', resolve); });
  clientRequest.end(body);
  await handlerEntered;
  clientRequest.destroy(new Error('synthetic pre-generation disconnect'));

  assert.match((await clientError).message, /synthetic pre-generation disconnect/u);
  await cancellationHandled;
  await new Promise<void>(resolve => { setImmediate(resolve); });
  assert.equal(modelCalls, 0);
  assert.deepEqual(unhandled, []);
  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(health.statusCode, 200);
});

test('cleans the deadline after a normal model response without treating response close as cancellation', async t => {
  let signal: AbortSignal | undefined;
  const app = await fixture(t, {
    modelModeEnabled: true,
    modelTimeoutMs: 20,
    modelGenerator: { async generate(candidate, context) {
      signal = context?.signal;
      return modelResult(candidate);
    } },
  });
  const response = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: authorizedModelHeaders, payload: request(),
  });
  assert.equal(response.statusCode, 200);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(signal?.aborted, false);
});

test('rejects invalid modes and unsafe model deadlines at configuration boundaries', async t => {
  const app = await fixture(t);
  const response = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: { 'x-knowledge-s3-mode': 'automatic' }, payload: request(),
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.headers['x-knowledge-s3-mode'], 'mock');
  assert.equal(response.json().error.code, 'INVALID_GENERATION_MODE');
  assert.throws(() => buildS3Service({ modelTimeoutMs: maximumS3ModelTimeoutMs + 1 }), RangeError);
});

test('rejects invalid requests before generator invocation with bounded, value-free issues', async t => {
  let calls = 0;
  const app = await fixture(t, { mockGenerator: { async generate() { calls += 1; return {}; } } });
  const invalid = { ...request(), targetLevel: 'wizard', secretField: 'do-not-return' };
  const response = await app.inject({
    method: 'POST', url: '/learning/contextualize',
    headers: { 'x-knowledge-s3-mode': 'model' }, payload: invalid,
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(calls, 0);
  assert.equal(response.json().error.code, 'INVALID_LEARNING_PLAN_REQUEST');
  assert(response.json().error.issues.some((issue: { code: string }) => issue.code === 'UNKNOWN_FIELD'));
  assert(response.json().error.issues.some((issue: { code: string }) => issue.code === 'ENUM'));
  assert.doesNotMatch(response.body, /do-not-return|wizard|secretField/);
});

test('does not expose generator exceptions or invalid provenance details', async t => {
  await t.test('exception', async t => {
    const app = await fixture(t, { mockGenerator: { async generate() { throw new Error('provider-key-sensitive-detail'); } } });
    const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, 'GENERATION_FAILED');
    assert.doesNotMatch(response.body, /provider-key-sensitive-detail/);
  });
  await t.test('bad reference', async t => {
    const app = await fixture(t, { mockGenerator: { async generate(candidate) {
      return {
        contractVersion: '1', kind: 'learning_plan', targetLevel: candidate.targetLevel, title: 'Invalid fixture',
        modules: [{ moduleId: 'module-1', title: 'Module', blocks: [{
          blockId: 'plan-1', title: 'Block', learningObjective: 'Objective',
          provenance: { kind: 'source', references: [{ sourceId: 'private-source', blockIds: ['private-block'] }] },
        }] }],
        warnings: candidate.sources.map(source => ({ code: 'SOURCE_UNUSED', sourceId: source.sourceId, message: 'Unused.' })),
        unusableSources: [],
      };
    } } });
    const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, 'INVALID_GENERATOR_RESULT');
    assert.doesNotMatch(response.body, /private-source|private-block/);
  });
});

test('maps HTTP framing errors to stable JSON responses tagged with the selected mode', async t => {
  const app = await fixture(t);
  const wrongType = await app.inject({
    method: 'POST', url: '/learning/contextualize',
    headers: { 'content-type': 'text/plain', 'x-knowledge-s3-mode': 'model' }, payload: '{}',
  });
  assert.equal(wrongType.statusCode, 415);
  assert.equal(wrongType.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(wrongType.json().error.code, 'JSON_REQUIRED');

  const malformed = await app.inject({
    method: 'POST', url: '/learning/contextualize',
    headers: { 'content-type': 'application/json', 'x-knowledge-s3-mode': 'model' }, payload: '{',
  });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(malformed.json().error.code, 'INVALID_JSON');

  const oversized = await app.inject({
    method: 'POST', url: '/learning/contextualize',
    headers: { 'content-type': 'application/json', 'x-knowledge-s3-mode': 'model' },
    payload: JSON.stringify({ padding: 'x'.repeat(learningPlanLimitsV1.requestBytes) }),
  });
  assert.equal(oversized.statusCode, 413);
  assert.equal(oversized.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(oversized.json().error.code, 'REQUEST_TOO_LARGE');
});

test('listener always requests the explicit IPv4 loopback address', async () => {
  let options: unknown;
  const address = await listenOnLoopback({
    async listen(candidate) {
      options = candidate;
      return 'http://127.0.0.1:4333';
    },
  }, 4333);
  assert.equal(address, 'http://127.0.0.1:4333');
  assert.deepEqual(options, { host: '127.0.0.1', port: 4333 });
});

test('rejects non-local HTTP before reading mode and uses the closed mock tag', async t => {
  let mockInvoked = false;
  let modelInvoked = false;
  const app = await fixture(t, {
    modelModeEnabled: true,
    mockGenerator: { generate: async () => { mockInvoked = true; throw Error('Should not run'); } },
    modelGenerator: { generate: async () => { modelInvoked = true; throw Error('Should not run'); } },
  });
  for (const headers of [{host:'example.test'}, {host:'127.0.0.1:4333',origin:'https://example.test'}]) {
    const response = await app.inject({
      method:'POST', url:'/learning/contextualize',
      headers: { ...headers, ...authorizedModelHeaders }, payload:request(),
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.headers['x-knowledge-s3-mode'], 'mock');
    assert.equal(response.json().error.code, 'LOCAL_SERVER_REQUIRED');
  }
  assert.equal(mockInvoked, false);
  assert.equal(modelInvoked, false);
});

test('topic-only mock request returns a level-bound plan declared generated without source', async t => {
  const app = await fixture(t);
  const topicRequest: TopicLearningPlanRequestV2 = {
    contractVersion: topicLearningPlanContractVersion,
    task: 'learning_plan',
    targetLevel: 'intermediate',
    topic: 'Synthetic tide cycles',
    objective: 'Explain a synthetic cycle without external facts.',
    sources: [],
  };
  const first = await app.inject({ method: 'POST', url: '/learning/topic-preview', payload: topicRequest });
  const second = await app.inject({ method: 'POST', url: '/learning/topic-preview', payload: topicRequest });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.headers['x-knowledge-s3-mode'], 'mock');
  assert.equal(first.body, second.body, 'mock output is deterministic');
  const result = first.json();
  assert.equal(result.contractVersion, '2');
  const denied = await app.inject({method:'POST',url:'/learning/topic-preview',headers:authorizedModelHeaders,payload:topicRequest});
  assert.equal(denied.statusCode, 403);
  const old = await app.inject({method:'POST',url:'/learning/contextualize',payload:{...topicRequest,contractVersion:'1'}});
  assert.equal(old.statusCode, 400, 'v1 still rejects an empty corpus even with a topic');
  assert.equal(result.targetLevel, 'intermediate');
  assert.match(result.title, /Synthetic tide cycles/u);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.unusableSources, []);
  const blocks = result.modules.flatMap((module: { blocks: unknown[] }) => module.blocks);
  assert.ok(blocks.length > 0);
  for (const block of blocks as Array<{ learningObjective: string; provenance: unknown }>) {
    assert.deepEqual(block.provenance, { kind: 'generated', disclosure: 'generated_without_source' });
    assert.match(block.learningObjective, /intermediate/u);
  }

  const { topic: _omitted, ...withoutTopic } = topicRequest;
  const noTopic = await app.inject({ method: 'POST', url: '/learning/topic-preview', payload: withoutTopic });
  assert.equal(noTopic.statusCode, 400, 'an empty corpus still needs an explicit topic');
});
