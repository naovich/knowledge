import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { buildS3Service, listenOnLoopback } from '../../s3/src/server.ts';
import { makeLoopbackS3OpenQuestionTransport, parseS3OpenQuestionResult, S3OpenQuestionTransportError } from '../src/s3-revision-open-question-transport.ts';

const request = { notionId: randomUUID(), notionName: 'Réfraction', support: 'La lumière change de direction en passant d’un milieu à un autre.' };

test('a model question that repeats a clause of a multi-sentence support is rejected', () => {
  const support = 'La lumière change de direction en passant d’un milieu à un autre. Ce phénomène explique le bâton brisé.';
  const leak = 'Pourquoi la lumière   change de direction en passant d’un milieu à un autre ?';
  assert.throws(() => parseS3OpenQuestionResult({ mode: 'model', notionId: request.notionId, prompt: leak, support }, { ...request, support }, 'model'), S3OpenQuestionTransportError);
});

test('a model open question is accepted only as model output that keeps the support private', () => {
  const prompt = 'Explique pourquoi un bâton semble brisé dans l’eau.';
  assert.equal(parseS3OpenQuestionResult({ mode: 'model', notionId: request.notionId, prompt, support: request.support }, request, 'model').prompt, prompt);
  for (const value of [
    { mode: 'mock', notionId: request.notionId, prompt, support: request.support },
    { mode: 'model', notionId: request.notionId, prompt: 'Rappel : ' + request.support, support: request.support },
    { mode: 'model', notionId: request.notionId, prompt: 'a\nb', support: request.support },
  ]) assert.throws(() => parseS3OpenQuestionResult(value, request, 'model'), S3OpenQuestionTransportError);
});

test('the model transport talks to the real S3 route and the mock transport still gets the mock', async t => {
  const app = buildS3Service({ openQuestionModel: async () => 'Explique pourquoi un bâton semble brisé dans l’eau.' });
  t.after(() => app.close());
  const address = new URL(await listenOnLoopback(app, 0));
  const port = Number(address.port);
  const model = await makeLoopbackS3OpenQuestionTransport({ port, deadlineMs: 5_000, mode: 'model' }).generate(request);
  assert.equal(model.mode, 'model');
  const mock = await makeLoopbackS3OpenQuestionTransport({ port, deadlineMs: 5_000 }).generate(request);
  assert.deepEqual(mock, { mode: 'mock', notionId: request.notionId, prompt: 'Explique « Réfraction » avec tes propres mots.', support: request.support });
});

test('a short-answer request goes through the model transport only', async t => {
  const seen: unknown[] = [];
  const app = buildS3Service({ openQuestionModel: async input => { seen.push(input); return 'Quel pigment capte la lumière ?'; } });
  t.after(() => app.close());
  const port = Number(new URL(await listenOnLoopback(app, 0)).port);
  const short = { ...request, style: 'short' as const };
  assert.equal((await makeLoopbackS3OpenQuestionTransport({ port, deadlineMs: 5_000, mode: 'model' }).generate(short)).prompt, 'Quel pigment capte la lumière ?');
  assert.deepEqual(seen, [short]);
  await assert.rejects(makeLoopbackS3OpenQuestionTransport({ port, deadlineMs: 5_000 }).generate(short), S3OpenQuestionTransportError);
});
