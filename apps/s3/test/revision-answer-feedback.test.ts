import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { checkAnswerFeedback, readAnswerFeedbackInput } from '../src/revision-answer-feedback.ts';
import { makeModelAnswerFeedback } from '../src/revision-quiz-model.ts';
import { buildS3Service } from '../src/server.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (text: string) => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
});
const input = { question: 'Explique la réfraction.', reference: 'La lumière change de direction en changeant de milieu.', answer: 'La lumière est déviée.' };
const reply = { verdict: 'partial', correctPoints: ['Tu dis que  la lumière est déviée.'], errors: [], missing: ['Le changement de milieu.'], nextStep: 'Relis la définition.' };

test('the model correction is normalized and checked strictly', async () => {
  const feedback = await makeModelAnswerFeedback(model(JSON.stringify(reply)), undefined, () => {})(input, new AbortController().signal);
  assert.deepEqual(feedback, { ...reply, correctPoints: ['Tu dis que la lumière est déviée.'] });
  assert.equal(checkAnswerFeedback({ ...reply, verdict: 'excellent' }), null);
  assert.equal(checkAnswerFeedback({ ...reply, score: 12 }), null);
  assert.equal(checkAnswerFeedback({ ...reply, errors: Array(6).fill('x') }), null);
  assert.equal(readAnswerFeedbackInput({ ...input, answer: ' ' }), null);
  await assert.rejects(makeModelAnswerFeedback(model('Bien joué !'), undefined, () => {})(input, new AbortController().signal));
});

test('an over-long list or item is trimmed instead of losing the whole correction', async () => {
  const long = { ...reply, missing: Array.from({ length: 7 }, (_, index) => 'Idée ' + index), nextStep: 'mot '.repeat(300) };
  const feedback = await makeModelAnswerFeedback(model(JSON.stringify(long)), undefined, () => {})(input, new AbortController().signal);
  assert.equal(feedback.missing.length, 5);
  assert.ok(feedback.nextStep.length <= 600 && feedback.nextStep.endsWith('…'));
});

test('the route exists only with a model and answers only in model mode', async t => {
  const request = { method: 'POST' as const, url: '/revision/answer-feedback', payload: input };
  const absent = buildS3Service({});
  t.after(() => absent.close());
  assert.equal((await absent.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } })).statusCode, 404);
  const app = buildS3Service({ answerFeedbackModel: makeModelAnswerFeedback(model(JSON.stringify(reply)), undefined, () => {}) });
  t.after(() => app.close());
  assert.equal((await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'mock' } })).statusCode, 400);
  const response = await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().feedback.verdict, 'partial');
});

test('a short-answer correction judges only the asked fact', async () => {
  const short = { ...input, style: 'short' as const };
  assert.deepEqual(readAnswerFeedbackInput(short), short);
  assert.equal(readAnswerFeedbackInput({ ...input, style: 'long' }), null);
  let system = '';
  const spy = new MockLanguageModelV3({ doGenerate: async options => {
    system = JSON.stringify(options.prompt);
    return { content: [{ type: 'text', text: JSON.stringify(reply) }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] };
  } });
  await makeModelAnswerFeedback(spy, undefined, () => {})(short, new AbortController().signal);
  assert.match(system, /SHORT-ANSWER/u);
  await makeModelAnswerFeedback(spy, undefined, () => {})(input, new AbortController().signal);
  assert.doesNotMatch(system, /SHORT-ANSWER/u);
});
