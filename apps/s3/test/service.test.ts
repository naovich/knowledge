import assert from 'node:assert/strict';
import test from 'node:test';

import {
  learningPlanContractVersion,
  learningPlanLimitsV1,
  type LearningPlanGeneratorV1,
  type LearningPlanRequestV1,
} from '@knowledge/s3-learning-plan-contract';

import { DeterministicMockLearningPlanGenerator } from '../src/mock-generator.ts';
import { buildS3Service, listenOnLoopback } from '../src/server.ts';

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

async function fixture(t: test.TestContext, generator: LearningPlanGeneratorV1 = new DeterministicMockLearningPlanGenerator()) {
  const app = buildS3Service(generator);
  await app.ready();
  t.after(() => app.close());
  return app;
}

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

test('accepts an injected generator only when unused and unusable sources are honestly accounted for', async t => {
  const app = await fixture(t, { async generate(candidate) {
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
  } });
  const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().warnings.map((warning: { code: string; sourceId: string }) => [warning.code, warning.sourceId]), [
    ['SOURCE_UNUSED', 'source-beta'],
    ['SOURCE_UNUSABLE', 'source-empty'],
  ]);
});

test('rejects invalid requests before generator invocation with bounded, value-free issues', async t => {
  let calls = 0;
  const app = await fixture(t, { async generate() { calls += 1; return {}; } });
  const invalid = { ...request(), targetLevel: 'wizard', secretField: 'do-not-return' };
  const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: invalid });
  assert.equal(response.statusCode, 400);
  assert.equal(calls, 0);
  assert.equal(response.json().error.code, 'INVALID_LEARNING_PLAN_REQUEST');
  assert(response.json().error.issues.some((issue: { code: string }) => issue.code === 'UNKNOWN_FIELD'));
  assert(response.json().error.issues.some((issue: { code: string }) => issue.code === 'ENUM'));
  assert.doesNotMatch(response.body, /do-not-return|wizard|secretField/);
});

test('does not expose generator exceptions or invalid provenance details', async t => {
  await t.test('exception', async t => {
    const app = await fixture(t, { async generate() { throw new Error('provider-key-sensitive-detail'); } });
    const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, 'GENERATION_FAILED');
    assert.doesNotMatch(response.body, /provider-key-sensitive-detail/);
  });
  await t.test('bad reference', async t => {
    const app = await fixture(t, { async generate(candidate) {
      return {
        contractVersion: '1', kind: 'learning_plan', targetLevel: candidate.targetLevel, title: 'Invalid fixture',
        modules: [{ moduleId: 'module-1', title: 'Module', blocks: [{
          blockId: 'plan-1', title: 'Block', learningObjective: 'Objective',
          provenance: { kind: 'source', references: [{ sourceId: 'private-source', blockIds: ['private-block'] }] },
        }] }],
        warnings: candidate.sources.map(source => ({ code: 'SOURCE_UNUSED', sourceId: source.sourceId, message: 'Unused.' })),
        unusableSources: [],
      };
    } });
    const response = await app.inject({ method: 'POST', url: '/learning/contextualize', payload: request() });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, 'INVALID_GENERATOR_RESULT');
    assert.doesNotMatch(response.body, /private-source|private-block/);
  });
});

test('maps HTTP framing errors to stable JSON responses', async t => {
  const app = await fixture(t);
  const wrongType = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: { 'content-type': 'text/plain' }, payload: '{}',
  });
  assert.equal(wrongType.statusCode, 415);
  assert.equal(wrongType.json().error.code, 'JSON_REQUIRED');

  const malformed = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: { 'content-type': 'application/json' }, payload: '{',
  });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.json().error.code, 'INVALID_JSON');

  const oversized = await app.inject({
    method: 'POST', url: '/learning/contextualize', headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ padding: 'x'.repeat(learningPlanLimitsV1.requestBytes) }),
  });
  assert.equal(oversized.statusCode, 413);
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

test('accepts only local server-to-server HTTP requests before invoking generation', async t => {
  let invoked = false;
  const app = await fixture(t, { generate: async () => { invoked = true; throw Error('Should not run'); } });
  for (const headers of [{host:'example.test'}, {host:'127.0.0.1:4333',origin:'https://example.test'}]) {
    const response = await app.inject({method:'POST',url:'/learning/contextualize',headers,payload:request()});
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'LOCAL_SERVER_REQUIRED');
  }
  assert.equal(invoked, false);
});
