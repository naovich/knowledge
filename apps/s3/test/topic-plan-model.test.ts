import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';
import { topicLearningPlanContractVersion, type TopicLearningPlanRequestV2 } from '@knowledge/s3-learning-plan-contract';

import { buildS3Service } from '../src/server.ts';
import { makeModelTopicPlan, readModelTopicPlan } from '../src/topic-plan-model.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const replies = (...texts: string[]) => {
  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () => ({ content: [{ type: 'text', text: texts[Math.min(calls++, texts.length - 1)]! }],
      finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
  });
  return { model, calls: () => calls };
};
const request: TopicLearningPlanRequestV2 = {
  contractVersion: topicLearningPlanContractVersion, task: 'learning_plan', targetLevel: 'beginner',
  topic: 'La photosynthèse', objective: 'Expliquer comment une plante fabrique son sucre.', sources: [],
};
const chapter = (title: string) => ({ title, objective: 'Décrire  ' + title.toLowerCase() + '.' });
const outline = {
  title: 'Comprendre la photosynthèse',
  modules: [
    { title: 'Module 1 : Les bases', chapters: [chapter('La lumière'), chapter('La chlorophylle')] },
    { title: 'Les deux phases', chapters: [chapter('Chapitre 1. La phase claire'), chapter('Le cycle de Calvin')] },
  ],
  assumption: null,
};

test('a model outline becomes a topic-only v2 plan generated without source, with numbering removed', () => {
  const plan = readModelTopicPlan(outline, request)!;
  assert.equal(plan.contractVersion, '2');
  assert.equal(plan.targetLevel, 'beginner');
  assert.deepEqual(plan.modules.map(module => module.title), ['Les bases', 'Les deux phases']);
  assert.equal(plan.modules[1]!.blocks[0]!.title, 'La phase claire');
  assert.equal(plan.modules[0]!.blocks[0]!.learningObjective, 'Décrire la lumière.');
  assert.ok(plan.modules.every(module => module.blocks.every(block =>
    block.provenance.kind === 'generated' && block.provenance.disclosure === 'generated_without_source')));
  assert.deepEqual(plan.warnings, []);
  const kept = readModelTopicPlan({ ...outline, modules: [
    { title: '14-18 : la Grande Guerre', chapters: [chapter('2.0 du Web'), chapter('Synthèse')] },
    { title: '3) Le Web', chapters: [chapter('Les usages'), chapter('Synthèse')] },
  ] }, request)!;
  assert.deepEqual(kept.modules.map(module => module.title), ['14-18 : la Grande Guerre', 'Le Web']);
  assert.equal(kept.modules[0]!.blocks[0]!.title, '2.0 du Web', 'a closing "Synthèse" may repeat across modules');
  const vague = readModelTopicPlan({ ...outline, assumption: 'J’ai supposé un niveau collège. Veux-tu aussi la chimie ?' }, request)!;
  assert.deepEqual(vague.warnings, [{ code: 'OTHER', message: 'Sujet large : J’ai supposé un niveau collège. Veux-tu aussi la chimie ?' }]);
});

test('an outline outside the bounds is refused', () => {
  assert.equal(readModelTopicPlan({ ...outline, modules: [outline.modules[0]] }, request), null, 'one module');
  assert.equal(readModelTopicPlan({ ...outline, modules: [outline.modules[0], { title: 'Seul', chapters: [chapter('Un')] }] }, request), null);
  assert.equal(readModelTopicPlan({ ...outline, modules: [outline.modules[0], { title: 'Doublon', chapters: [chapter('Un'), chapter('Un')] }] }, request), null, 'duplicate chapters');
  assert.equal(readModelTopicPlan({ ...outline, title: '' }, request), null);
  assert.equal(readModelTopicPlan({ ...outline, title: 'x'.repeat(151) }, request), null);
  assert.equal(readModelTopicPlan({ ...outline, assumption: 42 }, request), null);
  assert.equal(readModelTopicPlan([], request), null);
});

test('the model gets one more attempt after a broken outline, and the route answers model mode only with the opt-in', async t => {
  const broken = replies(JSON.stringify({ ...outline, modules: [] }), JSON.stringify(outline));
  const plan = await makeModelTopicPlan(broken.model, undefined, () => {})(request, new AbortController().signal);
  assert.equal(broken.calls(), 2);
  assert.equal(plan.title, 'Comprendre la photosynthèse');

  const headers = { 'x-knowledge-s3-mode': 'model' };
  const off = buildS3Service({ modelModeEnabled: true });
  t.after(() => off.close());
  assert.equal((await off.inject({ method: 'POST', url: '/learning/topic-preview', headers, payload: request })).statusCode, 403);

  const app = buildS3Service({ modelModeEnabled: true, topicPlanModel: makeModelTopicPlan(replies(JSON.stringify(outline)).model, undefined, () => {}) });
  t.after(() => app.close());
  const answered = await app.inject({ method: 'POST', url: '/learning/topic-preview', headers, payload: request });
  assert.equal(answered.statusCode, 200, answered.body);
  assert.equal(answered.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(answered.json().modules.length, 2);
  const mock = await app.inject({ method: 'POST', url: '/learning/topic-preview', payload: request });
  assert.equal(mock.headers['x-knowledge-s3-mode'], 'mock');

  const failing = buildS3Service({ modelModeEnabled: true, topicPlanModel: makeModelTopicPlan(replies('pas du JSON').model, undefined, () => {}) });
  t.after(() => failing.close());
  const failed = await failing.inject({ method: 'POST', url: '/learning/topic-preview', headers, payload: request });
  assert.equal(failed.statusCode, 500);
  assert.equal(failed.json().error.code, 'INVALID_GENERATOR_RESULT');
  assert.deepEqual((await failing.inject({ method: 'GET', url: '/learning/topic-model' })).json(), { enabled: true });
  assert.deepEqual((await off.inject({ method: 'GET', url: '/learning/topic-model' })).json(), { enabled: false });

  const provider = buildS3Service({ modelModeEnabled: true, topicPlanModel: async () => { throw new TypeError('fetch failed'); } });
  t.after(() => provider.close());
  const down = await provider.inject({ method: 'POST', url: '/learning/topic-preview', headers, payload: request });
  assert.equal(down.json().error.code, 'GENERATION_FAILED', 'a provider failure is not a bad outline');
});
