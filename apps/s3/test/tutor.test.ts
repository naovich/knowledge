import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { makeModelTutor } from '../src/revision-quiz-model.ts';
import { buildS3Service } from '../src/server.ts';
import { readTutorInput, tutorInstructions } from '../src/tutor.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const context = { domain: 'Biologie', course: 'Photosynthèse', section: 'Phase claire', notion: 'Phase claire', text: 'La lumière coupe l’eau.' };
const input = { context, level: 'beginner', mode: 'socratic', messages: [{ role: 'user', content: 'Guide-moi.' }] };

test('tutor input: known mode and level, alternating messages ending with the learner', () => {
  assert.ok(readTutorInput(input));
  assert.equal(readTutorInput({ ...input, mode: 'oracle' }), null);
  assert.equal(readTutorInput({ ...input, level: 'genius' }), null);
  assert.equal(readTutorInput({ ...input, messages: [] }), null);
  assert.equal(readTutorInput({ ...input, messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }] }), null);
  assert.ok(readTutorInput({ ...input, messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] }));
  assert.match(tutorInstructions(readTutorInput(input)!), /ONE question at a time/u);
  assert.match(tutorInstructions(readTutorInput({ ...input, mode: 'diagnose' })!), /Suite conseillée/u);
});

test('the model reply is cleaned of headings, and the route answers only in model mode', async t => {
  const model = new MockLanguageModelV3({ doGenerate: async () => ({
    content: [{ type: 'text', text: '## Titre\r\nQue capte la plante ?\n\n\n\nRéponds.' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }) });
  const tutor = makeModelTutor(model, undefined, () => {});
  assert.equal(await tutor(readTutorInput(input)!, new AbortController().signal), 'Titre\nQue capte la plante ?\n\nRéponds.');
  const app = buildS3Service({ tutorModel: tutor });
  t.after(() => app.close());
  const request = { method: 'POST' as const, url: '/tutor/reply', payload: input };
  assert.equal((await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'mock' } })).statusCode, 400);
  const response = await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().mode, 'model');
});
