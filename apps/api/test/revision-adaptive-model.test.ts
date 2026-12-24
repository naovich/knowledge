import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { RevisionQuizRequestV1 } from '../../s3/src/revision-quiz.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';

/* The daily revision uses the real AI: varied formats, QCM on notions without a document, and answers that count. */

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };

async function setup(t: test.TestContext, options: { quizFails?: boolean; badStem?: string } = {}) {
  const asked: RevisionQuizRequestV1[] = [];
  const s3 = buildS3Service({
    revisionQuizEnabled: true, revisionQuizGeneration: 'model',
    revisionQuizGenerator: { generate: async request => {
      asked.push(request);
      if (options.quizFails) throw new Error('model down');
      const [source] = request.support;
      return { contractVersion: '1.0' as const, kind: 'revision_quiz_single_choice' as const, questionId: randomUUID(), targetNotionId: request.target.notionId,
        stem: options.badStem === request.target.label ? 'Que vaut \frac ?' : 'Que fait ' + request.target.label + ' ?', choices: [{ choiceId: 'c1', text: 'Bon choix' }, { choiceId: 'c2', text: 'Autre choix' }], correctChoiceId: 'c1',
        choiceExplanations: [{ choiceId: 'c1', explanation: 'Oui.' }, { choiceId: 'c2', explanation: 'Non.' }], improvementHint: 'Relis la notion.',
        references: [{ sourceId: source!.sourceId, blockIds: source!.blocks.map(block => block.blockId) }] };
    } },
    openQuestionModel: async input => 'Explique le rôle de cette notion (' + input.notionName + ').',
    flashcardModel: async cards => cards.map(card => ({ notionId: card.notionId, question: 'Quel est le rôle visé ?', answer: 'Réponse courte.' })),
    answerFeedbackModel: async () => ({ verdict: 'complete' as const, correctPoints: ['Le rôle.'], errors: [], missing: [], nextStep: 'Continue.' }),
  });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-adaptive-model-'));
  const app = await buildApi({ dataDir, s1Port: 1, s3Port, webPort: 5173, s2Mode: 'off', s3QuizModelEnabled: true, s3OpenQuestionModelEnabled: true,
    s3FlashcardModelEnabled: true, s3AnswerFeedbackModelEnabled: true });
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const send = async (method: 'POST' | 'GET', url: string, payload?: unknown, status?: number) => {
    const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
    if (status !== undefined) assert.equal(res.statusCode, status, res.body);
    else assert([200, 201].includes(res.statusCode), res.body);
    return res.json();
  };
  const { domain } = await send('POST', '/api/domains', { name: 'Biologie' });
  const { course } = await send('POST', '/api/domains/' + domain.id + '/courses', { name: 'Photosynthèse', level: 'beginner' });
  const root = '/api/domains/' + domain.id + '/courses/' + course.id;
  const { node: module } = await send('POST', root + '/structure', { kind: 'module', parentId: course.id, name: 'Module' });
  const { node: chapter } = await send('POST', root + '/structure', { kind: 'chapter', parentId: module.id, name: 'Chapitre' });
  const { node: section } = await send('POST', root + '/structure', { kind: 'section', parentId: chapter.id, name: 'Section' });
  const notions: Array<{ id: string }> = [];
  for (const name of ['Chlorophylle', 'Stroma', 'Thylakoïde'])
    notions.push((await send('POST', root + '/sections/' + section.id + '/notions', { name, definition: 'La notion ' + name + ' joue un rôle précis dans la cellule verte.' })).notion);
  const prepare = (formatPreference: string, status?: number) => send('POST', '/api/revision/sessions',
    { sessionId: randomUUID(), courseId: course.id, notionIds: notions.map(notion => notion.id), formatPreference }, status);
  return { send, root, course, notions, prepare, asked };
}

test('an adaptive session varies the formats with the model, and checked answers feed the mastery', async t => {
  const { send, root, notions, prepare, asked } = await setup(t);
  const { courses } = await send('GET', '/api/revision/materials');
  assert.equal(courses[0].adaptiveGeneration, 'model');
  assert(courses[0].notions[0].formats.includes('quiz_single_choice'), 'a notion without a document can still have a QCM');
  const { session } = await prepare('adaptive');
  assert.equal(asked[0]!.support[0]!.sourceId, notions[0]!.id, 'the QCM is based on the notion itself');
  const base = '/api/revision/sessions/' + session.id;
  let turn = await send('POST', base + '/start', { expectedRevision: session.revision });
  const answer = async (body: Record<string, unknown>) => {
    const result = await send('POST', base + '/attempts', { submissionId: randomUUID(), exerciseId: turn.exercise.id, expectedRevision: turn.session.revision, ...body });
    turn = { session: result.session, exercise: result.nextExercise };
    return result;
  };
  assert.equal(turn.exercise.kind, 'quiz_single_choice');
  await answer({ selectedChoiceId: 'c1' });
  assert.equal(turn.exercise.kind, 'flashcard');
  assert.equal(turn.exercise.generation, 'model');
  await answer({ selfAssessment: 'remembered' });
  assert.equal(turn.exercise.kind, 'open_question');
  const written = await answer({ responseText: 'Elle capte la lumière.' });
  const planning = async () => (await send('GET', '/api/revision/planning?timeZone=Europe%2FParis')) as unknown;
  const before = JSON.stringify(await planning());
  const feedback = await send('POST', base + '/attempts/' + written.attempt.id + '/answer-feedback', {});
  assert.equal(feedback.counted, true);
  assert.notEqual(JSON.stringify(await planning()), before, 'the corrected answer moves the next date');
  const history = await send('GET', base + '/history');
  assert.equal(history.entries[2].aiVerdict, 'complete');
  const map = await send('GET', '/api/progress/map');
  const states = map.domains[0].courses[0].chapters[0].notions.map((notion: { state: string }) => notion.state);
  assert.deepEqual(states, ['discovery', 'discovery', 'discovery'], JSON.stringify(states));
});

test('a QCM session covers several notions without choosing a passage', async t => {
  const { prepare } = await setup(t);
  assert.equal((await prepare('quiz_single_choice')).session.exerciseCount, 3);
});

test('when the model fails, the daily revision keeps the flashcards and the QCM session says so', async t => {
  const { send, prepare } = await setup(t, { quizFails: true });
  const { session } = await prepare('adaptive');
  assert.equal(session.exerciseCount, 3);
  assert.equal((await send('POST', '/api/revision/sessions/' + session.id + '/start', { expectedRevision: session.revision })).exercise.kind, 'flashcard');
  assert.equal((await prepare('quiz_single_choice', 422)).error.code, 'REVISION_QUIZ_UNAVAILABLE');
});

test('one badly escaped question is left out without cancelling the others', async t => {
  const { prepare } = await setup(t, { badStem: 'Stroma' });
  assert.equal((await prepare('quiz_single_choice', 201)).session.exerciseCount, 2);
  assert.equal((await prepare('adaptive', 201)).session.exerciseCount, 3);
});
