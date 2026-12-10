import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';

/* E6-US03: short-answer questions are open questions written by the model in a short style. */

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };

async function setup(t: test.TestContext, model: boolean) {
  const seen: unknown[] = [];
  const s3 = buildS3Service({
    openQuestionModel: async input => { seen.push(input); return 'Quel pigment capte la lumière ?'; },
    answerFeedbackModel: async input => { seen.push(input); return { verdict: 'complete', correctPoints: ['La chlorophylle.'], errors: [], missing: [], nextStep: 'Continue.' }; },
  });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-short-answer-'));
  const app = await buildApi({ dataDir, s1Port: 1, s3Port, webPort: 5173, s2Mode: 'off', ...(model ? { s3OpenQuestionModelEnabled: true, s3AnswerFeedbackModelEnabled: true } : {}) });
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const send = async (method: 'POST' | 'PATCH', url: string, payload: unknown, status?: number) => {
    const res = await app.inject({ method, url, headers, payload: JSON.stringify(payload) });
    if (status !== undefined) assert.equal(res.statusCode, status, res.body);
    else assert([200, 201].includes(res.statusCode), res.body);
    return res.json();
  };
  const { domain } = await send('POST', '/api/domains', { name: 'Biologie' });
  const root = '/api/domains/' + domain.id + '/courses';
  const { course } = await send('POST', root, { name: 'Photosynthèse', level: 'beginner' });
  const path = root + '/' + course.id + '/structure';
  const { node: module } = await send('POST', path, { kind: 'module', parentId: course.id, name: 'Module' });
  const { node: chapter } = await send('POST', path, { kind: 'chapter', parentId: module.id, name: 'Chapitre' });
  const { node: section } = await send('POST', path, { kind: 'section', parentId: chapter.id, name: 'Section' });
  const notions = root + '/' + course.id + '/sections/' + section.id + '/notions';
  const { notion } = await send('POST', notions, { name: 'Phase claire' });
  await send('PATCH', notions + '/' + notion.id, { definition: 'La chlorophylle capte la lumière dans les thylakoïdes.', expectedRevision: notion.revision });
  return { send, course, notion, seen };
}

test('a short-answer session asks the model for the short style and keeps it on the exercise', async t => {
  const { send, course, notion, seen } = await setup(t, true);
  const body = { courseId: course.id, notionIds: [notion.id], formatPreference: 'open_question', openQuestionStyle: 'short' };
  const sessionId = randomUUID();
  const { session } = await send('POST', '/api/revision/sessions', { ...body, sessionId });
  assert.equal((seen[0] as { style?: string }).style, 'short');
  const turn = await send('POST', '/api/revision/sessions/' + session.id + '/start', { expectedRevision: session.revision });
  assert.equal(turn.exercise.answerStyle, 'short');
  assert.equal(turn.exercise.generation, 'model');
  assert.equal(turn.exercise.prompt, 'Quel pigment capte la lumière ?');
  // The AI correction is told that the question expects a short answer.
  const result = await send('POST', '/api/revision/sessions/' + session.id + '/attempts',
    { submissionId: randomUUID(), exerciseId: turn.exercise.id, responseText: 'la chlorophylle', expectedRevision: turn.session.revision });
  const attemptId = result.attempt?.id ?? result.session?.attempts?.at(-1)?.id;
  assert.ok(attemptId, JSON.stringify(result));
  await send('POST', '/api/revision/sessions/' + session.id + '/attempts/' + attemptId + '/answer-feedback', {});
  assert.equal((seen.at(-1) as { style?: string; answer?: string }).style, 'short');
  // The same id with another style is another selection.
  await send('POST', '/api/revision/sessions', { ...body, sessionId, openQuestionStyle: undefined }, 409);
  await send('POST', '/api/revision/sessions', { ...body, sessionId: randomUUID(), formatPreference: 'flashcard' }, 400);
});

test('short answers are refused when the model does not write the questions', async t => {
  const { send, course, notion } = await setup(t, false);
  const refused = await send('POST', '/api/revision/sessions', { sessionId: randomUUID(), courseId: course.id, notionIds: [notion.id],
    formatPreference: 'open_question', openQuestionStyle: 'short' }, 422);
  assert.equal(refused.error.code, 'REVISION_FORMAT_UNAVAILABLE');
});
