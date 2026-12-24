import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeRevisionMaterialService, numberedSteps } from '../src/revision-api.ts';
import { makeRevisionSessionStore } from '../src/revision-sessions.ts';
import { buildApi } from '../src/server.ts';
import type { NotionBlock } from '../src/notions.ts';

const localHeaders = { host: '127.0.0.1:undefined' };

async function fixture(t: test.TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-revision-api-'));
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await app.ready();
  t.after(async () => { try { await app.close(); } catch { /* Already closed. */ } await rm(dataDir, { recursive: true, force: true }); });
  const call = (method: string, url: string, payload?: unknown) => app.inject({
    method, url,
    headers: { ...localHeaders, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
  const createdDomain = await call('POST', '/api/domains', { name: 'Sciences synthétiques' });
  const domain = createdDomain.json().domain;
  const createdCourse = await call('POST', `/api/domains/${domain.id}/courses`, { name: 'Optique locale', level: 'beginner' });
  const course = createdCourse.json().course;
  const structure = `/api/domains/${domain.id}/courses/${course.id}/structure`;
  const module = (await call('POST', structure, { kind: 'module', parentId: course.id, name: 'Lumière' })).json().node;
  const chapter = (await call('POST', structure, { kind: 'chapter', parentId: module.id, name: 'Trajets' })).json().node;
  const section = (await call('POST', structure, { kind: 'section', parentId: chapter.id, name: 'Lois' })).json().node;
  const notions = `/api/domains/${domain.id}/courses/${course.id}/sections/${section.id}/notions`;
  const empty = (await call('POST', notions, { name: 'Carte vide' })).json().notion;
  const firstBare = (await call('POST', notions, { name: 'Réflexion' })).json().notion;
  const first = (await call('PATCH', `${notions}/${firstBare.id}`, {
    expectedRevision: firstBare.revision,
    title: 'Loi de la réflexion',
    definition: 'L’angle réfléchi est égal à l’angle incident.',
  })).json().notion;
  const secondBare = (await call('POST', notions, { name: 'Réfraction' })).json().notion;
  const second = (await call('PATCH', `${notions}/${secondBare.id}`, {
    expectedRevision: secondBare.revision,
    blocks: [{ kind: 'paragraph', text: 'La lumière change de direction entre deux milieux.' }],
  })).json().notion;
  const orderedBare = (await call('POST', notions, { name: 'Réglage du microscope' })).json().notion;
  const ordered = (await call('PATCH', `${notions}/${orderedBare.id}`, {
    expectedRevision: orderedBare.revision,
    definition: 'Procédure enregistrée de réglage du microscope.',
    blocks: [{ kind: 'list', items: [
      '1. Placer l’objectif de faible grossissement',
      '2. Faire la mise au point avec la vis macrométrique',
      '3. Affiner avec la vis micrométrique',
    ] }],
  })).json().notion;
  const unorderedBare = (await call('POST', notions, { name: 'Couleurs primaires' })).json().notion;
  const unordered = (await call('PATCH', `${notions}/${unorderedBare.id}`, {
    expectedRevision: unorderedBare.revision,
    blocks: [{ kind: 'list', items: ['Rouge', 'Vert', 'Bleu'] }],
  })).json().notion;
  return { app, call, dataDir, domain, course, section, empty, first, second, ordered, unordered };
}

test('serves only usable stored notion cards and keeps the dashboard passive', async t => {
  const { call, course, empty, first, second, ordered, unordered } = await fixture(t);
  const materials = await call('GET', '/api/revision/materials');
  assert.equal(materials.statusCode, 200);
  assert.deepEqual(materials.json().courses[0].notions.map((notion: { id: string }) => notion.id).sort(),
    [first.id, second.id, ordered.id, unordered.id].sort());
  assert.equal(materials.json().courses[0].notions.some((notion: { id: string }) => notion.id === empty.id), false);
  const catalog = materials.json().courses[0].notions;
  assert.deepEqual(catalog.find((notion: { id: string }) => notion.id === ordered.id).formats,
    ['flashcard', 'ordered_steps']);
  assert.deepEqual(catalog.find((notion: { id: string }) => notion.id === unordered.id).formats, ['flashcard']);

  const dashboard = await call('GET', '/api/revision/dashboard');
  assert.equal(dashboard.statusCode, 200);
  assert.deepEqual(dashboard.json(), { openSessions: [], completedSessions: [] });

  const sessionId = randomUUID();
  const prepared = await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [first.id, second.id],
  });
  assert.equal(prepared.statusCode, 201);
  assert.equal(prepared.json().session.status, 'preparation');
  assert.equal('exercise' in prepared.json(), false);
  assert.equal('exercises' in prepared.json().session, false);

  const replay = await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [first.id, second.id],
  });
  assert.equal(replay.statusCode, 201);
  assert.equal(replay.json().session.id, sessionId);
  assert.equal((await call('GET', '/api/revision/dashboard')).json().openSessions.length, 1);

  const mismatch = await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [second.id, first.id],
  });
  assert.equal(mismatch.statusCode, 409);
  assert.equal(mismatch.json().error.code, 'SESSION_ID_MISMATCH');
});

test('selects ordering only from explicit numbered steps, persists the filter and never falls back silently', async t => {
  const { call, course, first, ordered, unordered } = await fixture(t);
  const unavailableId = randomUUID();
  const unavailable = await call('POST', '/api/revision/sessions', {
    sessionId: unavailableId,
    courseId: course.id,
    notionIds: [ordered.id, unordered.id],
    formatPreference: 'ordered_steps',
  });
  assert.equal(unavailable.statusCode, 422);
  assert.equal(unavailable.json().error.code, 'REVISION_FORMAT_UNAVAILABLE');
  assert.match(unavailable.json().error.message, /Couleurs primaires/);
  assert.equal((await call('GET', '/api/revision/dashboard')).json().openSessions.length, 0);

  const adaptiveId = randomUUID();
  const adaptive = (await call('POST', '/api/revision/sessions', {
    sessionId: adaptiveId,
    courseId: course.id,
    notionIds: [ordered.id, first.id],
    formatPreference: 'adaptive',
  })).json().session;
  assert.equal(adaptive.formatPreference, 'adaptive');
  const firstTurn = (await call('POST', `/api/revision/sessions/${adaptiveId}/start`, {
    expectedRevision: adaptive.revision,
  })).json();
  assert.equal(firstTurn.exercise.kind, 'ordered_steps');
  assert.equal('correctOrder' in firstTurn.exercise, false);
  const correctTexts = [
    'Placer l’objectif de faible grossissement',
    'Faire la mise au point avec la vis macrométrique',
    'Affiner avec la vis micrométrique',
  ];
  const presentedTexts = firstTurn.exercise.steps.map((step: { text: string }) => step.text);
  assert.deepEqual(new Set(presentedTexts), new Set(correctTexts));
  assert.notDeepEqual(presentedTexts, correctTexts, 'the presented permutation must never equal the answer');
  const paused = (await call('POST', `/api/revision/sessions/${adaptiveId}/pause`, {
    expectedRevision: firstTurn.session.revision,
  })).json().session;
  const resumed = (await call('POST', `/api/revision/sessions/${adaptiveId}/resume`, {
    expectedRevision: paused.revision,
  })).json();
  assert.equal(resumed.session.formatPreference, 'adaptive');
  assert.deepEqual(resumed.exercise, firstTurn.exercise);

  const orderingSubmission = {
    submissionId: randomUUID(),
    exerciseId: resumed.exercise.id,
    orderedStepIds: resumed.exercise.steps.map((step: { id: string }) => step.id),
    expectedRevision: resumed.session.revision,
  };
  const submitted = await call('POST', `/api/revision/sessions/${adaptiveId}/attempts`, orderingSubmission);
  assert.equal(submitted.statusCode, 200);
  assert.equal(submitted.json().attempt.correct, false);
  assert.deepEqual(submitted.json().feedback.correctSteps, correctTexts);
  assert.equal(submitted.json().nextExercise.kind, 'flashcard');
  const retry = await call('POST', `/api/revision/sessions/${adaptiveId}/attempts`, orderingSubmission);
  assert.equal(retry.json().replayed, true);
  assert.deepEqual(retry.json().feedback, submitted.json().feedback);
  const history=await call('GET', `/api/revision/sessions/${adaptiveId}/history`);
  assert.equal(history.statusCode,200);
  assert.deepEqual(history.json(),{sessionId:adaptiveId,status:'active',entries:[{
    attemptId:submitted.json().attempt.id, notionId:ordered.id, notionName:ordered.name, format:'ordered_steps',
    submittedAt:submitted.json().attempt.submittedAt,outcome:'incorrect',
  }]});
  assert.equal((await call('GET', `/api/revision/sessions/${randomUUID()}/history`)).statusCode,404);
  assert.equal((await call('POST', `/api/revision/sessions/${adaptiveId}/history`, {})).statusCode,404);

  const changedRetry = await call('POST', `/api/revision/sessions/${adaptiveId}/attempts`, {
    ...orderingSubmission,
    orderedStepIds: [...orderingSubmission.orderedStepIds].reverse(),
  });
  assert.equal(changedRetry.statusCode, 409);
  assert.equal(changedRetry.json().error.code, 'SUBMISSION_ID_MISMATCH');

  const flashcardId = randomUUID();
  const flashcard = (await call('POST', '/api/revision/sessions', {
    sessionId: flashcardId,
    courseId: course.id,
    notionIds: [ordered.id],
    formatPreference: 'flashcard',
  })).json().session;
  const flashcardTurn = (await call('POST', `/api/revision/sessions/${flashcardId}/start`, {
    expectedRevision: flashcard.revision,
  })).json();
  assert.equal(flashcardTurn.exercise.kind, 'flashcard');
  assert.equal(flashcardTurn.exercise.answer, 'Procédure enregistrée de réglage du microscope.');

  const oldClientId = randomUUID();
  const oldClientSession = (await call('POST', '/api/revision/sessions', {
    sessionId: oldClientId, courseId: course.id, notionIds: [ordered.id],
  })).json().session;
  assert.equal(oldClientSession.formatPreference, 'flashcard');
  const oldClientTurn = (await call('POST', `/api/revision/sessions/${oldClientId}/start`, {
    expectedRevision: oldClientSession.revision,
  })).json();
  assert.equal(oldClientTurn.exercise.kind, 'flashcard', 'omitting the new field preserves old API behavior');

  const correctId = randomUUID();
  const correctSession = (await call('POST', '/api/revision/sessions', {
    sessionId: correctId, courseId: course.id, notionIds: [ordered.id], formatPreference: 'ordered_steps',
  })).json().session;
  const correctTurn = (await call('POST', `/api/revision/sessions/${correctId}/start`, {
    expectedRevision: correctSession.revision,
  })).json();
  const idByText = new Map(correctTurn.exercise.steps.map((step: { id: string; text: string }) => [step.text, step.id]));
  const correctResult = await call('POST', `/api/revision/sessions/${correctId}/attempts`, {
    submissionId: randomUUID(), exerciseId: correctTurn.exercise.id,
    orderedStepIds: correctTexts.map(text => idByText.get(text)), expectedRevision: correctTurn.session.revision,
  });
  assert.equal(correctResult.statusCode, 200);
  assert.equal(correctResult.json().attempt.correct, true);
});

test('uses the persisted ordered-step limits for eligibility and adaptive preparation never crashes at boundaries', async () => {
  const notion = (items: string[], extraBlocks: NotionBlock[] = []) => ({
    id: randomUUID(), sectionId: randomUUID(), revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    name: 'Procédure', title: '', definition: 'Carte de secours', explanation: '', example: '', caution: '',
    blocks: [{ kind: 'list' as const, items }, ...extraBlocks], sources: [],
  });
  const steps = (count: number, text = (index: number) => `Étape ${index + 1}`) =>
    Array.from({ length: count }, (_, index) => `${index + 1}. ${text(index)}`);

  assert.equal(numberedSteps(notion(steps(1))), null);
  assert.equal(numberedSteps(notion(steps(41))), null);
  assert.equal(numberedSteps(notion(['1. Première', '3. Troisième'])), null);
  assert.equal(numberedSteps(notion(['0. Zéro', '2. Deux'])), null);
  assert.equal(numberedSteps(notion(['1.   ', '2. Deux'])), null);
  assert.equal(numberedSteps(notion(steps(2), [{ kind: 'list', items: ['1. Autre', '2. Liste'] }])), null);
  assert.deepEqual(numberedSteps(notion(['1) Première', '2) Deuxième'])), ['Première', 'Deuxième']);
  assert.equal(numberedSteps(notion([`1. ${'a'.repeat(1000)}`, '2. Deuxième']))?.[0]?.length, 1000);
  assert.equal(numberedSteps(notion([`1. ${'a'.repeat(1001)}`, '2. Deuxième'])), null);
  assert.equal(numberedSteps(notion(['1. Première\u0000', '2. Deuxième'])), null);
  assert.equal(numberedSteps(notion(steps(40)))?.length, 40);

  const invalidForOrdering = notion(steps(41));
  const domain = { id: randomUUID(), name: 'Domaine' };
  const course = { id: randomUUID(), name: 'Cours' };
  const section = { id: invalidForOrdering.sectionId, name: 'Section', kind: 'section' };
  const material = makeRevisionMaterialService({
    domains: { list: async () => [domain] },
    courses: { list: async () => [course] },
    structure: { list: async () => [section] },
    notions: { list: async () => [invalidForOrdering] },
  } as never);
  const root = await mkdtemp(join(tmpdir(), 'knowledge-revision-boundary-'));
  try {
    const store = await makeRevisionSessionStore(root, material);
    const prepared = await store.prepare({
      courseId: course.id, notionIds: [invalidForOrdering.id], formatPreference: 'adaptive',
    });
    const turn = await store.start(prepared.id, prepared.revision);
    assert.equal(turn.exercise.kind, 'flashcard');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('builds a passive civil-date planning and links only validated flashcard attempts', async t => {
  const { call, course, empty, first, second, ordered, unordered } = await fixture(t);
  const before = await call('GET', '/api/revision/planning?timeZone=Europe%2FParis');
  assert.equal(before.statusCode, 200);
  assert.equal(before.headers['cache-control'], 'no-store');
  const initial = before.json();
  assert.equal(initial.timeZone, 'Europe/Paris');
  assert.match(initial.referenceDate, /^\d{4}-\d{2}-\d{2}$/);
  const plannedCourse = initial.courses.find((item: { id: string }) => item.id === course.id);
  assert(plannedCourse);
  assert.deepEqual(new Set(plannedCourse.dueSuggestions.map((item: { notion: { id: string } }) => item.notion.id)),
    new Set([empty.id, first.id, second.id, ordered.id, unordered.id]));
  assert(plannedCourse.dueSuggestions.every((item: { reason: { kind: string } }) => item.reason.kind === 'new-notion'));
  assert.equal(initial.coverage.linkedValidatedAttemptCount, 0);
  assert.equal('mastery' in initial, false);
  assert.equal('score' in initial, false);
  assert.deepEqual((await call('GET', '/api/revision/dashboard')).json(), { openSessions: [], completedSessions: [] });

  const sessionId = randomUUID();
  const prepared = (await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [first.id],
  })).json().session;
  const started = (await call('POST', `/api/revision/sessions/${sessionId}/start`, {
    expectedRevision: prepared.revision,
  })).json();
  await call('POST', `/api/revision/sessions/${sessionId}/attempts`, {
    submissionId: randomUUID(), exerciseId: first.id, selfAssessment: 'remembered',
    expectedRevision: started.session.revision,
  });

  const after = (await call('GET', '/api/revision/planning?timeZone=Europe%2FParis')).json();
  const suggestions = after.courses.find((item: { id: string }) => item.id === course.id);
  const linked = [...suggestions.dueSuggestions, ...suggestions.upcomingSuggestions]
    .find((item: { notion: { id: string } }) => item.notion.id === first.id);
  assert.equal(linked.reason.kind, 'spaced-after-validated-attempt');
  assert.equal(linked.result.outcome, 'remembered');
  assert.equal(after.coverage.linkedValidatedAttemptCount, 1);

  assert.equal((await call('GET', '/api/revision/planning')).statusCode, 400);
  assert.equal((await call('GET', '/api/revision/planning?timeZone=Inconnue')).statusCode, 400);
});

test('starts explicitly, resumes the next card and completes once with idempotent attempts', async t => {
  const { call, course, first, second } = await fixture(t);
  const sessionId = randomUUID();
  const prepared = (await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [first.id, second.id],
  })).json().session;

  const started = await call('POST', `/api/revision/sessions/${sessionId}/start`, { expectedRevision: prepared.revision });
  assert.equal(started.statusCode, 200);
  assert.deepEqual(started.json().exercise, {
    id: first.id, notionId: first.id, kind: 'flashcard',
    prompt: 'Loi de la réflexion', answer: 'L’angle réfléchi est égal à l’angle incident.',
  });
  const firstSubmission = {
    submissionId: randomUUID(), exerciseId: first.id, selfAssessment: 'remembered',
    expectedRevision: started.json().session.revision,
  };
  const submitted = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, firstSubmission);
  assert.equal(submitted.statusCode, 200);
  assert.equal(submitted.json().session.attempts.length, 1);
  assert.equal(submitted.json().nextExercise.id, second.id);
  assert.equal(submitted.json().nextExercise.answer, 'La lumière change de direction entre deux milieux.');
  const retry = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, firstSubmission);
  assert.equal(retry.json().replayed, true);
  assert.equal(retry.json().session.attempts.length, 1);

  const paused = await call('POST', `/api/revision/sessions/${sessionId}/pause`, {
    expectedRevision: submitted.json().session.revision,
  });
  assert.equal(paused.json().session.status, 'paused');
  assert.equal(paused.json().session.nextExerciseIndex, 1);
  const passiveDashboard = await call('GET', '/api/revision/dashboard');
  assert.equal(passiveDashboard.json().openSessions[0].status, 'paused');
  assert.equal(passiveDashboard.json().openSessions[0].nextExerciseIndex, 1);

  const resumed = await call('POST', `/api/revision/sessions/${sessionId}/resume`, {
    expectedRevision: paused.json().session.revision,
  });
  assert.equal(resumed.json().exercise.id, second.id);
  const finalInput = {
    submissionId: randomUUID(), exerciseId: second.id, selfAssessment: 'missed',
    expectedRevision: resumed.json().session.revision,
  };
  const completed = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, finalInput);
  assert.equal(completed.json().session.status, 'completed');
  const finalRetry = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, finalInput);
  assert.equal(finalRetry.json().replayed, true);
  assert.equal(finalRetry.json().session.attempts.length, 2);
  const history = (await call('GET', '/api/revision/dashboard')).json();
  assert.deepEqual(history.openSessions, []);
  assert.equal(history.completedSessions.length, 1);
  assert.equal(history.completedSessions[0].id, sessionId);
});

test('persists open progress and idempotent attempt history across an actual Fastify restart', async t => {
  const { app, call, dataDir, course, first, second } = await fixture(t);
  const sessionId = randomUUID();
  const prepared = (await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [first.id, second.id],
  })).json().session;
  const started = (await call('POST', `/api/revision/sessions/${sessionId}/start`, {
    expectedRevision: prepared.revision,
  })).json();
  const submission = {
    submissionId: randomUUID(), exerciseId: first.id, selfAssessment: 'remembered',
    expectedRevision: started.session.revision,
  };
  const saved = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, submission);
  assert.equal(saved.statusCode, 200);
  await app.close();

  const reopened = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await reopened.ready();
  t.after(async () => { try { await reopened.close(); } catch { /* Already closed. */ } });
  const replay = await reopened.inject({
    method: 'POST', url: `/api/revision/sessions/${sessionId}/attempts`,
    headers: { ...localHeaders, 'content-type': 'application/json' }, payload: JSON.stringify(submission),
  });
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.json().replayed, true);
  assert.equal(replay.json().session.attempts.length, 1);
  assert.equal(replay.json().nextExercise.id, second.id);
  const current = await reopened.inject({ method: 'GET', url: `/api/revision/sessions/${sessionId}`, headers: localHeaders });
  assert.equal(current.statusCode, 200);
  assert.equal(current.json().session.nextExerciseIndex, 1);
});

test('keeps selection course-scoped and exposes read, query, validation and conflict edges', async t => {
  const { call, domain, course, first, second } = await fixture(t);
  const otherCourse = (await call('POST', `/api/domains/${domain.id}/courses`, {
    name: 'Mécanique locale', level: 'beginner',
  })).json().course;
  const otherStructure = `/api/domains/${domain.id}/courses/${otherCourse.id}/structure`;
  const otherModule = (await call('POST', otherStructure, { kind: 'module', parentId: otherCourse.id, name: 'Mouvement' })).json().node;
  const otherChapter = (await call('POST', otherStructure, { kind: 'chapter', parentId: otherModule.id, name: 'Vitesses' })).json().node;
  const otherSection = (await call('POST', otherStructure, { kind: 'section', parentId: otherChapter.id, name: 'Repères' })).json().node;
  const otherNotions = `/api/domains/${domain.id}/courses/${otherCourse.id}/sections/${otherSection.id}/notions`;
  const otherBare = (await call('POST', otherNotions, { name: 'Vitesse' })).json().notion;
  const other = (await call('PATCH', `${otherNotions}/${otherBare.id}`, {
    expectedRevision: otherBare.revision, definition: 'Variation de position par unité de temps.',
  })).json().notion;

  assert.equal((await call('GET', '/api/revision/materials?fresh=1')).statusCode, 200);
  for (const payload of [
    { sessionId: randomUUID(), courseId: randomUUID(), notionIds: [first.id] },
    { sessionId: randomUUID(), courseId: course.id, notionIds: [other.id] },
  ]) {
    const unavailable = await call('POST', '/api/revision/sessions', payload);
    assert.equal(unavailable.statusCode, 404);
    assert.equal(unavailable.json().error.code, 'REVISION_MATERIAL_NOT_FOUND');
  }

  const sessionId = randomUUID();
  const prepared = (await call('POST', '/api/revision/sessions', {
    sessionId, courseId: course.id, notionIds: [first.id, second.id],
  })).json().session;
  const current = await call('GET', `/api/revision/sessions/${sessionId}?fresh=1`);
  assert.equal(current.statusCode, 200);
  assert.equal(current.json().session.id, sessionId);
  const missingRevision = await call('POST', `/api/revision/sessions/${sessionId}/start`, {});
  assert.equal(missingRevision.statusCode, 400);
  assert.equal(missingRevision.json().error.code, 'INVALID_REVISION_SESSION');

  const started = await call('POST', `/api/revision/sessions/${sessionId}/start`, { expectedRevision: prepared.revision });
  assert.equal(started.statusCode, 200);
  const startRetry = await call('POST', `/api/revision/sessions/${sessionId}/start`, { expectedRevision: prepared.revision });
  assert.equal(startRetry.statusCode, 409);
  assert.equal(startRetry.json().error.code, 'STALE_REVISION');
  const paused = await call('POST', `/api/revision/sessions/${sessionId}/pause`, {
    expectedRevision: started.json().session.revision,
  });
  assert.equal(paused.statusCode, 200);
  const pauseRetry = await call('POST', `/api/revision/sessions/${sessionId}/pause`, {
    expectedRevision: started.json().session.revision,
  });
  assert.equal(pauseRetry.statusCode, 409);
  assert.equal(pauseRetry.json().error.code, 'STALE_REVISION');
  const resumed = await call('POST', `/api/revision/sessions/${sessionId}/resume`, {
    expectedRevision: paused.json().session.revision,
  });
  assert.equal(resumed.statusCode, 200);
  const resumeRetry = await call('POST', `/api/revision/sessions/${sessionId}/resume`, {
    expectedRevision: paused.json().session.revision,
  });
  assert.equal(resumeRetry.statusCode, 409);
  assert.equal(resumeRetry.json().error.code, 'STALE_REVISION');
  const lost = await call('GET', `/api/revision/sessions/${randomUUID()}`);
  assert.equal(lost.statusCode, 404);
  assert.equal(lost.json().error.code, 'REVISION_SESSION_NOT_FOUND');
});

test('notion learning evidence scores self-assessment with the mastery model', async t=>{
  const {call,domain,course,section,first,second}=await fixture(t);
  const scope='/api/domains/'+domain.id+'/courses/'+course.id+'/sections/'+section.id+'/notions/';
  const path=(id:string)=>scope+id+'/learning-evidence';
  const empty=await call('GET',path(first.id));
  assert.equal(empty.statusCode,200,empty.body);
  assert.equal(empty.json().mastery.state,'not-started');
  assert.equal(empty.json().mastery.score,null);
  const sessionId=randomUUID();
  const prepared=(await call('POST','/api/revision/sessions',{sessionId,courseId:course.id,notionIds:[first.id]})).json().session;
  const started=(await call('POST','/api/revision/sessions/'+sessionId+'/start',{expectedRevision:prepared.revision})).json();
  const attempt=await call('POST','/api/revision/sessions/'+sessionId+'/attempts',{
    submissionId:randomUUID(),exerciseId:first.id,selfAssessment:'hesitated',expectedRevision:started.session.revision,
  });
  assert.equal(attempt.statusCode,200,attempt.body);
  const recorded=(await call('GET',path(first.id))).json();
  assert.equal(recorded.targetLevel,'beginner');
  assert.equal(recorded.recall.total,1);
  assert.equal(recorded.recall.recent[0].outcome,'hesitated');
  assert.equal(recorded.mastery.state,'discovery');
  assert.equal(recorded.mastery.score,50);
  assert.equal(recorded.mastery.evidenceCount,1);
  assert.deepEqual(recorded.mastery.history,[{at:recorded.recall.recent[0].occurredAt,score:50,state:'discovery'}]);
  assert.equal((await call('GET',path(second.id))).json().recall.total,0);
  assert.equal((await call('GET',path(randomUUID()))).statusCode,404);
});
