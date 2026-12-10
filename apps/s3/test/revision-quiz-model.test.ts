import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { generateRevisionQuizQuestionV1, type RevisionQuizRequestV1 } from '../src/revision-quiz.ts';
import { makeModelRevisionQuizGenerator, RevisionQuizModelError } from '../src/revision-quiz-model.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (text: string, finish: 'stop' | 'length' = 'stop') => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: finish, raw: finish }, usage, warnings: [] }),
});
const request: RevisionQuizRequestV1 = {
  contractVersion: '1.0', task: 'revision_quiz_single_choice', target: { notionId: 'n1', label: 'Réfraction' },
  support: [{ sourceId: 's1', blocks: [{ blockId: 'b0001', text: 'La lumière change de direction en changeant de milieu.' }] }],
};
const answer = {
  stem: 'Que se passe-t-il quand la lumière change de milieu ?',
  choices: [
    { text: 'Elle change de direction.', correct: true, explanation: 'C’est la réfraction décrite par le passage.' },
    { text: 'Elle s’arrête.', correct: false, explanation: 'Le passage dit qu’elle continue en changeant de direction.' },
    { text: 'Elle change de couleur.', correct: false, explanation: 'Le passage ne parle pas de couleur.' },
  ],
  improvementHint: 'Relis ce qui arrive à la direction de la lumière.',
  references: [{ sourceId: 's1', blockIds: ['b0001'] }],
};
const run = (text: string, finish?: 'stop' | 'length') => {
  const generator = makeModelRevisionQuizGenerator(model(text, finish), undefined, () => {});
  return generateRevisionQuizQuestionV1({ generate: candidate => generator.generate(candidate as RevisionQuizRequestV1, { signal: new AbortController().signal }) }, request);
};

test('turns the model answer into a valid prepared QCM with S3-assigned identifiers and the right answer key', async () => {
  const question = await run('```json\n' + JSON.stringify(answer) + '\n```');
  assert.equal(question.targetNotionId, 'n1');
  assert.equal(question.choices.length, 3);
  assert.deepEqual(question.choices.map(choice => choice.choiceId), ['c1', 'c2', 'c3']);
  const correct = question.choices.find(choice => choice.choiceId === question.correctChoiceId);
  assert.equal(correct?.text, 'Elle change de direction.');
  assert.equal(question.choiceExplanations.find(item => item.choiceId === question.correctChoiceId)?.explanation, 'C’est la réfraction décrite par le passage.');
  assert.deepEqual(question.references, [{ sourceId: 's1', blockIds: ['b0001'] }]);
});

test('rejects prose, several correct choices, unknown passages and truncated answers', async () => {
  await assert.rejects(run('Voici une question.'), (error: unknown) => error instanceof RevisionQuizModelError && error.code === 'MODEL_RESPONSE_NOT_JSON');
  const twoCorrect = { ...answer, choices: answer.choices.map(choice => ({ ...choice, correct: true })) };
  await assert.rejects(run(JSON.stringify(twoCorrect)), (error: unknown) => error instanceof RevisionQuizModelError && error.code === 'MODEL_RESPONSE_SHAPE');
  await assert.rejects(run(JSON.stringify({ ...answer, references: [{ sourceId: 's1', blockIds: ['b9999'] }] })), /UNKNOWN_BLOCK|Invalid|revision/iu);
  await assert.rejects(run(JSON.stringify(answer), 'length'), (error: unknown) => error instanceof RevisionQuizModelError && error.code === 'MODEL_RESPONSE_TRUNCATED');
});
