import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { checkBossQuestions, readBossInput } from '../src/chapter-boss.ts';
import { makeModelChapterBoss } from '../src/revision-quiz-model.ts';
import { buildS3Service } from '../src/server.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (...texts: string[]) => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text: texts.shift() ?? '' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
});
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const input = { course: 'Photosynthèse', chapter: 'Phase claire', level: 'beginner', notions: ids.map((id, index) => ({ id, name: 'Notion ' + index, text: 'Texte ' + index })) };
const question = (index: number) => ({ notionId: ids[index % 3], prompt: 'Question  ' + index + ' ?', choices: ['A', 'B', 'C', 'D ' + index], answerIndex: index % 4, explanation: 'Parce que.' });
const questions = Array.from({ length: 6 }, (_, index) => question(index));

test('the boss input and questions are checked strictly', () => {
  assert.ok(readBossInput(input));
  assert.ok(readBossInput({ ...input, notions: input.notions.slice(0, 1) }), 'a chapter with one notion still gets a boss');
  assert.equal(readBossInput({ ...input, notions: [] }), null);
  assert.equal(readBossInput({ ...input, notions: [input.notions[0], input.notions[0]] }), null, 'distinct notions');
  assert.equal(readBossInput({ ...input, level: 'genius' }), null);
  const boss = readBossInput(input)!;
  assert.equal(checkBossQuestions(questions, boss)?.length, 6);
  assert.equal(checkBossQuestions(questions.slice(0, 4), boss), null, 'five questions at least');
  assert.equal(checkBossQuestions(questions.map(item => ({ ...item, notionId: ids[0] })), boss), null, 'three notions covered');
  assert.equal(checkBossQuestions([{ ...questions[0], choices: ['A', 'a', 'B', 'C'] }, ...questions.slice(1)], boss), null, 'distinct choices');
  assert.equal(checkBossQuestions([{ ...questions[0], answerIndex: 4 }, ...questions.slice(1)], boss), null);
  assert.equal(checkBossQuestions([{ ...questions[0], notionId: '44444444-4444-4444-8444-444444444444' }, ...questions.slice(1)], boss), null, 'known notions only');
});

test('the model boss is tidied, retried once on a broken rule, and served only in model mode', async t => {
  const boss = readBossInput(input)!;
  const result = await makeModelChapterBoss(model('{"questions": []}', JSON.stringify({ questions })), undefined, () => {})(boss, new AbortController().signal);
  assert.equal(result[0]!.prompt, 'Question 0 ?');
  const app = buildS3Service({ chapterBossModel: async () => questions });
  t.after(() => app.close());
  const request = { method: 'POST' as const, url: '/chapter/boss', payload: input };
  assert.equal((await app.inject(request)).statusCode, 400);
  const res = await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().questions.length, 6);
  assert.equal((await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' }, payload: { ...input, level: 'x' } })).statusCode, 400);
});
