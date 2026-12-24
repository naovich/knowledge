import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { ApiError } from '../src/model.ts';
import {
  collectPlanningEvidence,
  makeRevisionSessionStore,
  type RevisionMaterial,
  type RevisionMaterialBoundary,
} from '../src/revision-sessions.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-revision-session-test-'));
  try { await fn(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

const expectedError = (status: number, code: string) =>
  (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

function fixture(exerciseCount = 2) {
  const course = { id: randomUUID(), name: 'Optique géométrique' };
  const notions = [
    { id: randomUUID(), name: 'Réflexion' },
    { id: randomUUID(), name: 'Réfraction' },
  ];
  const exercises = Array.from({ length: exerciseCount }, (_, index) => ({
    id: randomUUID(), notionId: notions[index % notions.length]!.id, kind: 'flashcard' as const,
    prompt: `Question synthétique ${index + 1}`,
    answer: `Réponse synthétique ${index + 1}`,
  }));
  const material: RevisionMaterial = { course, notions, exercises };
  let calls = 0;
  const boundary: RevisionMaterialBoundary = {
    async validateSelection(courseId, notionIds) {
      calls++;
      if (courseId !== course.id || notionIds.length !== notions.length ||
        notionIds.some((id, index) => id !== notions[index]!.id))
        throw new ApiError(404, 'REVISION_MATERIAL_NOT_FOUND', 'Cours ou notion inconnu.');
      return structuredClone(material);
    },
  };
  return { material, boundary, calls: () => calls };
}

test('prepares from validated known IDs without revealing an exercise or seeding a user session', async () => {
  await tempRoot(async root => {
    const data = fixture();
    const store = await makeRevisionSessionStore(root, data.boundary);
    assert.deepEqual(await store.listOpen(), []);
    assert.deepEqual(await store.listCompleted(), []);

    await assert.rejects(
      store.prepare({ courseId: randomUUID(), notionIds: data.material.notions.map(notion => notion.id) }),
      expectedError(404, 'REVISION_MATERIAL_NOT_FOUND'),
    );
    assert.deepEqual(await store.listOpen(), []);

    const prepared = await store.prepare({
      courseId: data.material.course.id,
      notionIds: data.material.notions.map(notion => notion.id),
    });
    assert.equal(data.calls(), 2);
    assert.deepEqual(prepared, {
      id: prepared.id, course: data.material.course, notions: data.material.notions,
      status: 'preparation', exerciseCount: 2, nextExerciseIndex: 0, attempts: [],
      revision: 1, createdAt: prepared.createdAt, updatedAt: prepared.createdAt, formatPreference: 'flashcard',
    });
    assert.equal('exercise' in prepared, false);
    assert.equal('exercises' in prepared, false);
    assert.deepEqual(await store.get(prepared.id), prepared);
    assert.equal('exercises' in (await store.listOpen())[0]!, false);

    const file = join(root, 'revision-sessions', 'sessions.json');
    assert.equal((await lstat(join(root, 'revision-sessions'))).mode & 0o777, 0o700);
    assert.equal((await lstat(file)).mode & 0o777, 0o600);
    const persisted = JSON.parse(await readFile(file, 'utf8')) as { openSessions: { exercises: unknown[] }[] };
    assert.equal(persisted.openSessions[0]?.exercises.length, 2);
  });
});

test('only explicit start or resume returns a flashcard and pause/reload preserves the next exercise', async () => {
  await tempRoot(async root => {
    const data = fixture();
    const store = await makeRevisionSessionStore(root, data.boundary);
    const prepared = await store.prepare({
      courseId: data.material.course.id, notionIds: data.material.notions.map(notion => notion.id),
    });
    const started = await store.start(prepared.id, prepared.revision);
    assert.deepEqual(started.exercise, data.material.exercises[0]);
    assert.equal(started.session.status, 'active');
    assert.equal(started.session.revision, 2);

    const firstInput = {
      submissionId: randomUUID(), exerciseId: started.exercise.id,
      selfAssessment: 'remembered' as const, expectedRevision: started.session.revision,
    };
    const first = await store.submit(prepared.id, firstInput);
    assert.deepEqual(first.nextExercise, data.material.exercises[1]);
    assert.deepEqual(await store.listPlanningEvidence(), [{
      courseId: data.material.course.id,
      notionId: data.material.exercises[0]!.notionId,
      occurredAt: first.attempt.submittedAt,
      outcome: 'remembered', selfAssessed: true,
    }]);
    const paused = await store.pause(prepared.id, first.session.revision);
    assert.equal(paused.status, 'paused');
    assert.equal(paused.nextExerciseIndex, 1);

    const restored = await makeRevisionSessionStore(root, data.boundary);
    const safeRead = await restored.get(prepared.id);
    assert.equal(safeRead.status, 'paused');
    assert.equal(safeRead.nextExerciseIndex, 1);
    assert.equal('exercise' in safeRead, false);
    const replayWhilePaused=await restored.submit(prepared.id,firstInput);
    assert.equal(replayWhilePaused.replayed,true);
    assert.equal(replayWhilePaused.nextExercise,undefined);
    assert.equal(replayWhilePaused.session.status,'paused');
    const resumed = await restored.resume(prepared.id, safeRead.revision);
    assert.deepEqual(resumed.exercise, data.material.exercises[1]);
    assert.equal(resumed.session.status, 'active');
  });
});

test('lists flashcard attempts from completed and open sessions without losing their timestamps', async () => {
  await tempRoot(async root => {
    const data = fixture();
    let instant = '2026-03-30T07:00:00.000Z';
    const store = await makeRevisionSessionStore(root, data.boundary, () => new Date(instant));
    const notionIds = data.material.notions.map(notion => notion.id);

    const completedDraft = await store.prepare({ courseId: data.material.course.id, notionIds });
    const completedTurn = await store.start(completedDraft.id, completedDraft.revision);
    instant = '2026-03-30T08:00:00.000Z';
    const completedFirst = await store.submit(completedDraft.id, {
      submissionId: randomUUID(), exerciseId: completedTurn.exercise.id,
      selfAssessment: 'missed', expectedRevision: completedTurn.session.revision,
    });
    instant = '2026-03-30T08:05:00.000Z';
    await store.submit(completedDraft.id, {
      submissionId: randomUUID(), exerciseId: completedFirst.nextExercise!.id,
      selfAssessment: 'remembered', expectedRevision: completedFirst.session.revision,
    });

    instant = '2026-03-30T14:00:00.000Z';
    const openDraft = await store.prepare({ courseId: data.material.course.id, notionIds });
    const openTurn = await store.start(openDraft.id, openDraft.revision);
    instant = '2026-03-30T16:00:00.000Z';
    await store.submit(openDraft.id, {
      submissionId: randomUUID(), exerciseId: openTurn.exercise.id,
      selfAssessment: 'remembered', expectedRevision: openTurn.session.revision,
    });

    assert.equal((await store.listOpen()).length, 1);
    assert.equal((await store.listCompleted()).length, 1);
    assert.deepEqual(await store.listPlanningEvidence(), [
      { courseId: data.material.course.id, notionId: data.material.exercises[0]!.notionId,
        occurredAt: '2026-03-30T16:00:00.000Z', outcome: 'remembered', selfAssessed: true },
      { courseId: data.material.course.id, notionId: data.material.exercises[0]!.notionId,
        occurredAt: '2026-03-30T08:00:00.000Z', outcome: 'missed', selfAssessed: true },
      { courseId: data.material.course.id, notionId: data.material.exercises[1]!.notionId,
        occurredAt: '2026-03-30T08:05:00.000Z', outcome: 'remembered', selfAssessed: true },
    ]);
  });
});

test('excludes ordered-step attempts and ambiguous flashcard matches from planning evidence', async () => {
  await tempRoot(async root => {
    const data = fixture(1);
    const stepIds = [randomUUID(), randomUUID()];
    const orderedExercise = {
      id: randomUUID(), notionId: data.material.notions[0]!.id, kind: 'ordered_steps' as const,
      prompt: 'Remets les étapes dans l’ordre',
      steps: [{ id: stepIds[1]!, text: 'Deuxième' }, { id: stepIds[0]!, text: 'Première' }],
      correctOrder: stepIds,
    };
    const boundary: RevisionMaterialBoundary = {
      async validateSelection() { return { ...data.material, exercises: [orderedExercise] }; },
    };
    const store = await makeRevisionSessionStore(root, boundary);
    const prepared = await store.prepare({
      courseId: data.material.course.id, notionIds: data.material.notions.map(item => item.id),
      formatPreference: 'ordered_steps',
    });
    const started = await store.start(prepared.id, prepared.revision);
    await store.submit(prepared.id, {
      submissionId: randomUUID(), exerciseId: started.exercise.id,
      orderedStepIds: stepIds, expectedRevision: started.session.revision,
    });
    assert.deepEqual(await store.listPlanningEvidence(), []);

    const duplicateId = randomUUID();
    const attemptId = randomUUID();
    assert.deepEqual(collectPlanningEvidence([{
      course: data.material.course,
      exercises: [
        { ...data.material.exercises[0]!, id: duplicateId },
        { ...data.material.exercises[0]!, id: duplicateId, notionId: data.material.notions[1]!.id },
      ],
      attempts: [{ id: attemptId, exerciseId: duplicateId, selfAssessment: 'remembered', submittedAt: '2026-03-30T16:00:00.000Z' }],
    }]), []);
  });
});

test('reads legacy flashcard sessions without a format preference and keeps their history usable', async () => {
  await tempRoot(async root => {
    const data = fixture(1);
    const store = await makeRevisionSessionStore(root, data.boundary);
    const prepared = await store.prepare({
      courseId: data.material.course.id, notionIds: data.material.notions.map(notion => notion.id),
      formatPreference: 'flashcard',
    });
    const snapshotPath = join(root, 'revision-sessions', 'sessions.json');
    const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8')) as {
      openSessions: Array<{ formatPreference?: string }>;
    };
    delete snapshot.openSessions[0]!.formatPreference;
    await writeFile(snapshotPath, JSON.stringify(snapshot));

    const restored = await makeRevisionSessionStore(root, data.boundary);
    const legacy = await restored.get(prepared.id);
    assert.equal(legacy.formatPreference, undefined);
    const started = await restored.start(legacy.id, legacy.revision);
    assert.equal(started.exercise.kind, 'flashcard');
    const completed = await restored.submit(legacy.id, {
      submissionId: randomUUID(), exerciseId: started.exercise.id,
      selfAssessment: 'remembered', expectedRevision: started.session.revision,
    });
    assert.equal(completed.session.status, 'completed');
    assert.equal((await restored.listCompleted())[0]?.formatPreference, undefined);
  });
});

test('submission retries are idempotent and a submission ID cannot be reused with different content', async () => {
  await tempRoot(async root => {
    const data = fixture();
    const store = await makeRevisionSessionStore(root, data.boundary);
    const prepared = await store.prepare({
      courseId: data.material.course.id, notionIds: data.material.notions.map(notion => notion.id),
    });
    const started = await store.start(prepared.id, prepared.revision);
    const submissionId = randomUUID();
    const input = {
      submissionId, exerciseId: started.exercise.id,
      selfAssessment: 'missed' as const, expectedRevision: started.session.revision,
    };
    const [one, two] = await Promise.all([
      store.submit(prepared.id, input),
      store.submit(prepared.id, input),
    ]);
    assert.equal(one.replayed, false);
    assert.equal(two.replayed, true);
    assert.deepEqual(two.attempt, one.attempt);
    assert.equal(two.session.attempts.length, 1);
    assert.equal(two.session.nextExerciseIndex, 1);
    assert.equal(two.session.revision, one.session.revision);

    await assert.rejects(store.submit(prepared.id, { ...input, selfAssessment: 'remembered' }),
      expectedError(409, 'SUBMISSION_ID_MISMATCH'));
    await assert.rejects(store.submit(prepared.id, {
      ...input, submissionId: randomUUID(), expectedRevision: one.session.revision,
    }), expectedError(409, 'EXERCISE_ALREADY_ATTEMPTED'));
    assert.equal((await store.get(prepared.id)).attempts.length, 1);
  });
});

test('completion moves the session to distinct history and the final submission remains retry-safe', async () => {
  await tempRoot(async root => {
    const data = fixture(1);
    const store = await makeRevisionSessionStore(root, data.boundary);
    const prepared = await store.prepare({
      courseId: data.material.course.id, notionIds: data.material.notions.map(notion => notion.id),
    });
    const started = await store.start(prepared.id, prepared.revision);
    const input = {
      submissionId: randomUUID(), exerciseId: started.exercise.id,
      selfAssessment: 'remembered' as const, expectedRevision: started.session.revision,
    };
    const completed = await store.submit(prepared.id, input);
    assert.equal(completed.session.status, 'completed');
    assert.equal(completed.session.nextExerciseIndex, 1);
    assert.equal(completed.nextExercise, undefined);
    assert.ok(completed.session.completedAt);
    assert.deepEqual(await store.listOpen(), []);
    assert.deepEqual(await store.listCompleted(), [completed.session]);

    const replay = await store.submit(prepared.id, input);
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.session, completed.session);
    assert.deepEqual(replay.attempt, completed.attempt);
    assert.equal((await store.listCompleted())[0]?.attempts.length, 1);
    await assert.rejects(store.resume(prepared.id, completed.session.revision),
      expectedError(404, 'REVISION_SESSION_NOT_FOUND'));
  });
});

test('optimistic revisions serialize concurrent commands across store instances', async () => {
  await tempRoot(async root => {
    const data = fixture();
    const firstStore = await makeRevisionSessionStore(root, data.boundary);
    const secondStore = await makeRevisionSessionStore(root, data.boundary);
    const prepared = await firstStore.prepare({
      courseId: data.material.course.id, notionIds: data.material.notions.map(notion => notion.id),
    });
    const started = await firstStore.start(prepared.id, prepared.revision);
    const submissions = await Promise.allSettled([
      firstStore.submit(prepared.id, { submissionId: randomUUID(), exerciseId: started.exercise.id,
        selfAssessment: 'remembered', expectedRevision: started.session.revision }),
      secondStore.submit(prepared.id, { submissionId: randomUUID(), exerciseId: started.exercise.id,
        selfAssessment: 'missed', expectedRevision: started.session.revision }),
    ]);
    assert.equal(submissions.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = submissions.find(result => result.status === 'rejected');
    assert(rejected && expectedError(409, 'STALE_REVISION')(rejected.reason));
    const restored = await secondStore.get(prepared.id);
    assert.equal(restored.attempts.length, 1);
    assert.equal(restored.nextExerciseIndex, 1);
    assert.equal(restored.revision, 3);
  });
});

test('rejects invalid selections and invalid material returned by the validation boundary', async () => {
  await tempRoot(async root => {
    const data = fixture();
    const store = await makeRevisionSessionStore(root, data.boundary);
    await assert.rejects(store.prepare({ courseId: data.material.course.id, notionIds: [] }),
      expectedError(400, 'INVALID_REVISION_SESSION'));
    await assert.rejects(store.prepare({ courseId: data.material.course.id,
      notionIds: [data.material.notions[0]!.id, data.material.notions[0]!.id] }),
    expectedError(400, 'INVALID_REVISION_SESSION'));

    const invalidBoundary: RevisionMaterialBoundary = {
      async validateSelection() {
        return { ...data.material, course: { ...data.material.course, id: randomUUID() } };
      },
    };
    const invalidStore = await makeRevisionSessionStore(root, invalidBoundary);
    await assert.rejects(invalidStore.prepare({ courseId: data.material.course.id,
      notionIds: data.material.notions.map(notion => notion.id) }),
    /frontière de validation/);
    assert.deepEqual(await invalidStore.listOpen(), []);
  });
});
