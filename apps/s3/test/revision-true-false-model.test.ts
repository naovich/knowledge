import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { correctMockTrueFalse } from '../src/revision-true-false-mock.ts';
import { makeModelTrueFalse } from '../src/revision-true-false-model.ts';
import { buildS3Service, s3RevisionTrueFalseRoute, s3TrueFalseAuthorizationHeader } from '../src/server.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (text: string) => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
});
const target = { notionId: 'cache', label: 'Cache' };
const support = [{ sourceId: 'fiction', blocks: [
  { blockId: 'a', text: 'Le cache conserve temporairement un résultat.' },
  { blockId: 'b', text: 'L’invalidation retire une entrée devenue obsolète.' },
] }];
const answer = { statement: 'Le cache garde un résultat pour toujours.', explanation: 'Le passage dit « temporairement ».', sourceId: 'fiction', blockId: 'a' };

test('the model writes the statement, S3 keeps the answer key and the cited passage excerpt', async () => {
  const prepared = await makeModelTrueFalse(model(JSON.stringify(answer)), undefined, () => {})(target, support, new AbortController().signal);
  assert(prepared);
  assert.equal(prepared.generation, 'model');
  assert.equal(prepared.prompt.assertion, answer.statement);
  assert.equal(typeof prepared.expected, 'boolean');
  assert.deepEqual(prepared.prompt.passage, { sourceId: 'fiction', blockId: 'a' });
  assert.equal(prepared.primaryQuote, 'Le cache conserve temporairement un résultat.');
  const feedback = correctMockTrueFalse(prepared, { choice: prepared.expected, justification: 'Parce que.' });
  assert.equal(feedback.kind, 'revision_true_false_feedback');
  if (feedback.kind === 'revision_true_false_feedback') {
    assert.equal(feedback.correct, true);
    assert.equal(feedback.explanation, answer.explanation);
  }
});

test('the exact deciding sentence becomes the quote, tabs are normalized and control characters refused', async () => {
  const longSupport = [{ sourceId: 'fiction', blocks: [{ blockId: 'a', text: 'Introduction. '.repeat(30) + 'Le cache conserve temporairement un résultat.' }] }];
  const run = (value: object) => makeModelTrueFalse(model(JSON.stringify(value)), undefined, () => {})(target, longSupport, new AbortController().signal);
  const prepared = await run({ ...answer, statement: 'Le cache\tgarde tout.', evidence: 'Le cache conserve temporairement un résultat.' });
  assert.equal(prepared?.primaryQuote, 'Le cache conserve temporairement un résultat.');
  assert.equal(prepared?.prompt.assertion, 'Le cache garde tout.');
  assert.equal((await run({ ...answer, evidence: 'Une phrase inventée par le modèle.' }))?.primaryQuote.startsWith('Introduction.'), true);
  await assert.rejects(run({ ...answer, statement: 'Le cache\u0007 garde tout.' }));
});

test('an unknown passage, a multi-line statement or prose is refused', async () => {
  for (const text of [JSON.stringify({ ...answer, blockId: 'zz' }), JSON.stringify({ ...answer, statement: 'a\nb' }), 'Vrai.'])
    await assert.rejects(makeModelTrueFalse(model(text), undefined, () => {})(target, support, new AbortController().signal));
});

test('the route serves model mode only when a model is injected, and tags the response', async t => {
  const app = buildS3Service({ trueFalseModel: makeModelTrueFalse(model(JSON.stringify(answer)), undefined, () => {}) });
  t.after(() => app.close());
  const request = { method: 'POST' as const, url: s3RevisionTrueFalseRoute,
    payload: { contractVersion: '1.0', task: 'revision_true_false', target, support } };
  const model200 = await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model', [s3TrueFalseAuthorizationHeader]: 'true' } });
  assert.equal(model200.statusCode, 200);
  assert.equal(model200.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(model200.json().prepared.generation, 'model');
  const mock = await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'mock', [s3TrueFalseAuthorizationHeader]: 'true' } });
  assert.equal(mock.statusCode, 400);
});
