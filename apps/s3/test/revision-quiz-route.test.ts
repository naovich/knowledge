import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import test from 'node:test';

import {
  buildS3Service,
  maximumS3RevisionQuizTimeoutMs,
  revisionQuizPublicIssues,
  s3RevisionQuizRoute,
  type S3RevisionQuizGenerator,
  type S3ServiceOptions,
} from '../src/server.ts';
import {
  parseRevisionQuizRequestV1,
  revisionQuizContractVersion,
  revisionQuizLimitsV1,
  RevisionQuizValidationError,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizRequestV1,
} from '../src/revision-quiz.ts';

const route = s3RevisionQuizRoute;
const authorization = { 'x-knowledge-s3-authorize-revision-quiz': 'true' };

function quizRequest(): RevisionQuizRequestV1 {
  return {
    contractVersion: revisionQuizContractVersion,
    task: 'revision_quiz_single_choice',
    target: { notionId: 'notion-fictional', label: 'Fictional reversible systems' },
    support: [{
      sourceId: 'source-fictional',
      blocks: [
        { blockId: 'block-a', text: 'A fictional operation records enough state to be reversed.' },
        { blockId: 'block-b', text: 'A fictional irreversible operation discards that state.' },
      ],
    }],
  };
}

function preparedQuiz(): PreparedRevisionQuizQuestionV1 {
  return {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_single_choice',
    questionId: 'question-fictional-1',
    targetNotionId: 'notion-fictional',
    stem: 'Which fictional operation preserves enough state to be reversed?',
    choices: [
      { choiceId: 'choice-a', text: 'The operation that records state.' },
      { choiceId: 'choice-b', text: 'The operation that discards state.' },
    ],
    correctChoiceId: 'choice-a',
    choiceExplanations: [
      { choiceId: 'choice-a', explanation: 'The cited fictional support says that recorded state permits reversal.' },
      { choiceId: 'choice-b', explanation: 'The cited fictional support says discarded state prevents reversal.' },
    ],
    improvementHint: 'Compare what state each fictional operation retains.',
    references: [{ sourceId: 'source-fictional', blockIds: ['block-a', 'block-b'] }],
  };
}

async function fixture(t: test.TestContext, options: S3ServiceOptions = {}) {
  const app = buildS3Service(options);
  await app.ready();
  t.after(() => app.close());
  return app;
}

test('keeps the internal quiz route absent unless the server explicitly opts in', async t => {
  let calls = 0;
  const generator: S3RevisionQuizGenerator = {
    async generate() { calls += 1; return preparedQuiz(); },
  };
  for (const options of [{}, { revisionQuizGenerator: generator }]) {
    const app = await fixture(t, options);
    assert.equal(app.hasRoute({ method: 'POST', url: route }), false);
    const response = await app.inject({ method: 'POST', url: route, headers: authorization, payload: quizRequest() });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error.code, 'NOT_FOUND');
  }
  assert.equal(calls, 0);
});

test('requires exact per-request opt-in and an injected generator', async t => {
  let calls = 0;
  const generator: S3RevisionQuizGenerator = {
    async generate() { calls += 1; return preparedQuiz(); },
  };
  const app = await fixture(t, { revisionQuizEnabled: true, revisionQuizGenerator: generator });
  assert(app.hasRoute({ method: 'POST', url: route }));
  for (const value of [undefined, 'false', 'TRUE']) {
    const headers = value === undefined ? {} : { 'x-knowledge-s3-authorize-revision-quiz': value };
    const response = await app.inject({ method: 'POST', url: route, headers, payload: quizRequest() });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'REVISION_QUIZ_AUTHORIZATION_REQUIRED');
  }
  assert.equal(calls, 0);

  const unavailable = await fixture(t, { revisionQuizEnabled: true });
  const response = await unavailable.inject({ method: 'POST', url: route, headers: authorization, payload: quizRequest() });
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, 'REVISION_QUIZ_GENERATOR_UNAVAILABLE');
});

test('uses only the injected fake and returns the server-only prepared object after both opt-ins', async t => {
  const calls: RevisionQuizRequestV1[] = [];
  const app = await fixture(t, {
    revisionQuizEnabled: true,
    revisionQuizGenerator: {
      async generate(candidate, context) {
        calls.push(candidate);
        assert(context.signal instanceof AbortSignal);
        return preparedQuiz();
      },
    },
  });
  const response = await app.inject({ method: 'POST', url: route, headers: authorization, payload: quizRequest() });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), preparedQuiz());
  assert.equal(response.headers['x-knowledge-s3-mode'], 'mock', 'an undeclared generator is announced as mock');
  assert.deepEqual(calls, [quizRequest()]);
});

test('announces a real model quiz generator as model on every quiz response', async t => {
  const app = await fixture(t, {
    revisionQuizEnabled: true, revisionQuizGeneration: 'model',
    revisionQuizGenerator: { async generate() { return preparedQuiz(); } },
  });
  const response = await app.inject({ method: 'POST', url: route, headers: authorization, payload: quizRequest() });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
});

test('rejects invalid and oversized quiz bodies before invoking the generator', async t => {
  let calls = 0;
  const app = await fixture(t, {
    revisionQuizEnabled: true,
    revisionQuizGenerator: { async generate() { calls += 1; return preparedQuiz(); } },
  });
  const invalid = { ...quizRequest(), support: [], privateValue: 'must-not-echo' };
  const response = await app.inject({ method: 'POST', url: route, headers: authorization, payload: invalid });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, 'INVALID_REVISION_QUIZ_REQUEST');
  assert.doesNotMatch(response.body, /must-not-echo|privateValue/u);
  // Stable codes are kept; the unapproved key is replaced by its approved parent.
  assert.deepEqual(response.json().error.issues, [
    { path: '$', code: 'UNKNOWN_FIELD', message: 'A request field does not satisfy the v1 contract.' },
    { path: '$.support', code: 'BOUNDS', message: 'A request field does not satisfy the v1 contract.' },
  ]);

  const wrongType = await app.inject({
    method: 'POST', url: route, headers: { ...authorization, 'content-type': 'text/plain' }, payload: '{}',
  });
  assert.equal(wrongType.statusCode, 415);
  assert.equal(wrongType.json().error.code, 'JSON_REQUIRED');

  const malformed = await app.inject({
    method: 'POST', url: route, headers: { ...authorization, 'content-type': 'application/json' }, payload: '{',
  });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.json().error.code, 'INVALID_JSON');

  const oversized = await app.inject({
    method: 'POST',
    url: route,
    headers: { ...authorization, 'content-type': 'application/json' },
    payload: JSON.stringify({ padding: 'x'.repeat(revisionQuizLimitsV1.requestBytes) }),
  });
  assert.equal(oversized.statusCode, 413);
  assert.equal(oversized.json().error.code, 'REQUEST_TOO_LARGE');
  assert.match(oversized.json().error.message, new RegExp(String(revisionQuizLimitsV1.requestBytes), 'u'));
  assert.equal(calls, 0);
});

test('never echoes unapproved nested, quoted or prototype-like keys in quiz issue paths', async t => {
  let calls = 0;
  const app = await fixture(t, {
    revisionQuizEnabled: true,
    revisionQuizGenerator: { async generate() { calls += 1; return preparedQuiz(); } },
  });
  const base = quizRequest();
  const payload = JSON.stringify({
    ...base,
    target: { ...base.target, privateNested: 'must-not-echo-1' },
    support: [{
      ...base.support[0],
      privateSource: 'must-not-echo-2',
      blocks: [{ ...base.support[0]!.blocks[0], 'private key "quoted"': 'must-not-echo-3' }],
    }],
    'private top-level key': { privateDeeper: 'must-not-echo-4' },
    constructor: 'must-not-echo-5',
    label: 'must-not-echo-6',
  });
  const response = await app.inject({
    method: 'POST', url: route, headers: { ...authorization, 'content-type': 'application/json' }, payload,
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, 'INVALID_REVISION_QUIZ_REQUEST');
  assert.doesNotMatch(response.body, /must-not-echo|private|constructor|quoted/u);
  const paths = (response.json().error.issues as Array<{ path: string; code: string }>)
    .map(issue => `${issue.code} ${issue.path}`).sort();
  // `label` is a contract name, but not at the top level, so it is also cut back to `$`.
  assert.deepEqual(paths, [
    'UNKNOWN_FIELD $',
    'UNKNOWN_FIELD $.support[0]',
    'UNKNOWN_FIELD $.support[0].blocks[0]',
    'UNKNOWN_FIELD $.target',
  ]);

  const deep: Record<string, unknown> = {};
  let cursor = deep;
  for (let depth = 0; depth < revisionQuizLimitsV1.parseDepth + 2; depth += 1) {
    const child: Record<string, unknown> = {};
    cursor[`privateLevel${depth}`] = child;
    cursor = child;
  }
  const tooDeep = await app.inject({
    method: 'POST', url: route, headers: authorization, payload: { ...quizRequest(), privateValue: deep },
  });
  assert.equal(tooDeep.statusCode, 400);
  assert.equal(tooDeep.json().error.code, 'INVALID_REVISION_QUIZ_REQUEST');
  assert.deepEqual(tooDeep.json().error.issues.map((issue: { path: string }) => issue.path), ['$']);
  assert.doesNotMatch(tooDeep.body, /private/u);

  const poisoned = await app.inject({
    method: 'POST',
    url: route,
    headers: { ...authorization, 'content-type': 'application/json' },
    payload: `{"__proto__":{"privateValue":"must-not-echo"},${JSON.stringify(quizRequest()).slice(1)}`,
  });
  assert.equal(poisoned.statusCode, 400);
  assert.doesNotMatch(poisoned.body, /must-not-echo|privateValue|__proto__/u);
  assert.equal(calls, 0);
});

test('projects non-data validator paths to approved contract prefixes only', () => {
  const base = quizRequest();
  const cases: Array<[unknown, string[]]> = [
    [{ ...base, target: Object.defineProperty({ ...base.target }, 'privateAccessor', {
      enumerable: true, get: () => 'must-not-echo',
    }) }, ['$.target']],
    [{ ...base, 'private map key': new Map([['privateValue', 'must-not-echo']]) }, ['$']],
    [{ ...base, support: [{ ...base.support[0], privateProxy: new Proxy({}, {}) }] }, ['$.support[0]']],
    [{ ...base, support: [{ ...base.support[0], blocks: [new (class PrivateBlock {})()] }] }, ['$.support[0].blocks[0]']],
    [JSON.parse(`{"__proto__":1,${JSON.stringify(base).slice(1)}`), ['$']],
  ];
  for (const [candidate, expected] of cases) {
    let issues: readonly { path: string; code: string }[] | undefined;
    try {
      parseRevisionQuizRequestV1(candidate);
    } catch (error) {
      assert(error instanceof RevisionQuizValidationError);
      issues = error.issues;
    }
    assert(issues !== undefined, 'the candidate must be rejected');
    const projected = revisionQuizPublicIssues(issues);
    assert.deepEqual(projected.map(issue => issue.path), expected);
    assert.deepEqual(projected.map(issue => issue.code), issues.slice(0, projected.length).map(issue => issue.code));
    assert.doesNotMatch(JSON.stringify(projected), /must-not-echo|private|Private|__proto__/u);
  }

  assert.deepEqual(revisionQuizPublicIssues([
    { path: '$.support[8].sourceId', code: 'TYPE' },
    { path: '$.support[0].blocks[64]', code: 'TYPE' },
    { path: '$.target["label"]', code: 'TYPE' },
    { path: 'privateValue', code: 'TYPE' },
    { path: '$.support[01]', code: 'TYPE' },
  ]).map(issue => issue.path), ['$.support', '$.support[0].blocks', '$.target', '$']);
});

test('never fabricates or falls back after generator failure or invalid output', async t => {
  for (const [generator, code] of [
    [{ async generate() { throw new Error('fictional-sensitive-provider-detail'); } }, 'REVISION_QUIZ_GENERATION_FAILED'],
    [{ async generate() { return { ...preparedQuiz(), correctChoiceId: 'unknown-secret-choice' }; } }, 'INVALID_REVISION_QUIZ_GENERATOR_RESULT'],
  ] as const) {
    const app = await fixture(t, { revisionQuizEnabled: true, revisionQuizGenerator: generator });
    const response = await app.inject({ method: 'POST', url: route, headers: authorization, payload: quizRequest() });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, code);
    assert.doesNotMatch(response.body, /fictional-sensitive-provider-detail|unknown-secret-choice/u);
  }
});

test('bounds quiz generation time and aborts the fake generator', async t => {
  let signal: AbortSignal | undefined;
  const app = await fixture(t, {
    revisionQuizEnabled: true,
    revisionQuizTimeoutMs: 10,
    revisionQuizGenerator: {
      async generate(_candidate, context) {
        signal = context.signal;
        return await new Promise(() => {});
      },
    },
  });
  const response = await app.inject({ method: 'POST', url: route, headers: authorization, payload: quizRequest() });
  assert.equal(response.statusCode, 504);
  assert.equal(response.json().error.code, 'REVISION_QUIZ_GENERATION_TIMEOUT');
  assert.equal(signal?.aborted, true);
  assert.throws(
    () => buildS3Service({ revisionQuizTimeoutMs: maximumS3RevisionQuizTimeoutMs + 1 }),
    RangeError,
  );
});

test('cancels quiz generation when the server-to-server client disconnects', async t => {
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  let markAborted!: () => void;
  const aborted = new Promise<void>(resolve => { markAborted = resolve; });
  const app = buildS3Service({
    revisionQuizEnabled: true,
    revisionQuizTimeoutMs: 1_000,
    revisionQuizGenerator: {
      async generate(_candidate, context) {
        markStarted();
        return await new Promise((_resolve, reject) => context.signal.addEventListener('abort', () => {
          markAborted();
          reject(new Error('synthetic quiz cancellation'));
        }, { once: true }));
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
  const body = JSON.stringify(quizRequest());
  const clientError = new Promise<Error>(resolve => {
    const outgoing = httpRequest(new URL(route, address), {
      method: 'POST',
      headers: {
        ...authorization,
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    });
    outgoing.once('error', resolve);
    outgoing.end(body);
    void started.then(() => outgoing.destroy(new Error('synthetic quiz client disconnect')));
  });
  await started;
  await aborted;
  assert.match((await clientError).message, /synthetic quiz client disconnect/u);
});

test('retains the local-only no-browser guard before quiz authorization or generation', async t => {
  let calls = 0;
  const app = await fixture(t, {
    revisionQuizEnabled: true,
    revisionQuizGenerator: { async generate() { calls += 1; return preparedQuiz(); } },
  });
  for (const headers of [
    { ...authorization, host: 'example.test' },
    { ...authorization, host: '127.0.0.1:4333', origin: 'https://example.test' },
    { ...authorization, 'sec-fetch-site': 'same-origin' },
    { ...authorization, 'sec-fetch-mode': 'cors' },
    { ...authorization, 'sec-fetch-dest': 'empty' },
  ]) {
    const response = await app.inject({ method: 'POST', url: route, headers, payload: quizRequest() });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'LOCAL_SERVER_REQUIRED');
  }
  assert.equal(calls, 0);
});
