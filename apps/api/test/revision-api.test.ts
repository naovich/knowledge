import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildApi } from '../src/server.ts';

const localHeaders = { host: '127.0.0.1:undefined' };

async function fixture(t: test.TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-revision-api-'));
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await app.ready();
  t.after(async () => { try { await app.close(); } catch {} await rm(dataDir, { recursive: true, force: true }); });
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
  return { app, call, dataDir, domain, course, section, empty, first, second };
}

test('serves only usable stored notion cards and keeps the dashboard passive', async t => {
  const { call, course, empty, first, second } = await fixture(t);
  const materials = await call('GET', '/api/revision/materials');
  assert.equal(materials.statusCode, 200);
  assert.deepEqual(materials.json().courses[0].notions.map((notion: { id: string }) => notion.id).sort(),
    [first.id, second.id].sort());
  assert.equal(materials.json().courses[0].notions.some((notion: { id: string }) => notion.id === empty.id), false);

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
  t.after(async () => { try { await reopened.close(); } catch {} });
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
