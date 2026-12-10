import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { checkModelFlashcards, readFlashcardInput } from '../src/revision-flashcards.ts';
import { makeModelFlashcards } from '../src/revision-quiz-model.ts';
import { buildS3Service } from '../src/server.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (text: string) => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
});
const cards = [{ notionId: randomUUID(), notionName: 'Réfraction', support: 'La lumière change de direction en passant d’un milieu à un autre.' }];
const answer = { cards: [{ notionId: cards[0]!.notionId, question: 'Que fait la lumière quand\telle change de milieu ?', answer: 'Elle change de direction.' }] };

test('the model writes one question and short answer per card, spacing normalized', async () => {
  const result = await makeModelFlashcards(model(JSON.stringify(answer)), undefined, () => {})(cards, new AbortController().signal);
  assert.deepEqual(result, [{ notionId: cards[0]!.notionId, question: 'Que fait la lumière quand elle change de milieu ?', answer: 'Elle change de direction.' }]);
});

test('a question that quotes the saved text, a missing card or a wrong notion is refused', () => {
  const card = answer.cards[0]!;
  assert.equal(checkModelFlashcards([{ ...card, question: 'Vrai ? La lumière change de direction en passant d’un milieu à un autre.' }], cards), null);
  assert.equal(checkModelFlashcards([], cards), null);
  assert.equal(checkModelFlashcards([{ ...card, notionId: randomUUID(), question: 'Q ?' }], cards), null);
  assert.equal(readFlashcardInput({ cards: [...cards, ...cards] }), null);
});

test('the route exists only with a model and only in model mode', async t => {
  const absent = buildS3Service({});
  t.after(() => absent.close());
  const request = { method: 'POST' as const, url: '/revision/flashcards', payload: { cards } };
  assert.equal((await absent.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } })).statusCode, 404);
  const app = buildS3Service({ flashcardModel: makeModelFlashcards(model(JSON.stringify(answer)), undefined, () => {}) });
  t.after(() => app.close());
  assert.equal((await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'mock' } })).statusCode, 400);
  const response = await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(response.json().cards.length, 1);
});
