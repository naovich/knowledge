import assert from 'node:assert/strict';
import test from 'node:test';
import { buildS3Service, s3RevisionTrueFalseRoute, s3TrueFalseAuthorizationHeader } from '../src/server.ts';

const payload = {
  contractVersion: '1.0', task: 'revision_true_false',
  target: { notionId: 'cache', label: 'Cache' },
  support: [{ sourceId: 'fiction', blocks: [
    { blockId: 'a', text: 'Le cache conserve temporairement un résultat.' },
    { blockId: 'b', text: 'L’invalidation retire une entrée devenue obsolète.' },
  ] }],
};
const headers = { 'x-knowledge-s3-mode': 'mock', [s3TrueFalseAuthorizationHeader]: 'true' };
const request = { method: 'POST' as const, url: s3RevisionTrueFalseRoute, payload, headers };

test('true/false is absent by default and isolated from QCM', async t => {
  const app = buildS3Service({ revisionQuizEnabled: true });
  t.after(() => app.close());
  assert.equal((await app.inject(request)).statusCode, 404);
});

test('rejects browser and requests missing explicit authorization or mock mode', async t => {
  const app = buildS3Service({ revisionTrueFalseMockEnabled: true });
  t.after(() => app.close());
  for (const h of [{ ...headers, origin: 'https://example.test' }, { ...headers, 'sec-fetch-site': 'same-origin' },
    { ...headers, [s3TrueFalseAuthorizationHeader]: 'false' }, { ...headers, host: 'example.test' }]) {
    const response = await app.inject({ ...request, headers: h });
    assert.equal(response.statusCode, 403);
    assert.doesNotMatch(response.body, /expected|primaryQuote/u);
  }
  assert.equal((await app.inject({ ...request, headers: { ...headers, 'x-knowledge-s3-mode': 'model' } })).statusCode, 400);
});

test('validates material and returns no answer when there is too little content', async t => {
  const app = buildS3Service({ revisionTrueFalseMockEnabled: true });
  t.after(() => app.close());
  const insufficient = await app.inject({ ...request, payload: { ...payload, support: [{ ...payload.support[0], blocks: payload.support[0]!.blocks.slice(0, 1) }] } });
  assert.equal(insufficient.statusCode, 200);
  assert.deepEqual(insufficient.json(), { status: 'insufficient_support' });
  const invalid = await app.inject({ ...request, payload: { ...payload, unexpected: 'do-not-echo' } });
  assert.equal(invalid.statusCode, 400);
  assert.doesNotMatch(invalid.body, /do-not-echo/u);
  assert.equal((await app.inject({ ...request, payload: { ...payload, task: 'revision_quiz_single_choice' } })).statusCode, 400);
});

test('offers a source-grounded mock question to the authorized local server only', async t => {
  const app = buildS3Service({ revisionTrueFalseMockEnabled: true });
  t.after(() => app.close());
  const res = await app.inject(request);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-knowledge-s3-mode'], 'mock');
  const body = res.json();
  assert.equal(body.status, 'prepared');
  const { prompt, expected, quotedFrom } = body.prepared;
  assert.equal(prompt.target.notionId, payload.target.notionId);
  assert.equal(prompt.passage.blockId, 'a');
  assert.equal(quotedFrom.blockId, expected ? 'a' : 'b');
  assert(!('expected' in prompt));
});
