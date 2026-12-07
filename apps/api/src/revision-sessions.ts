import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';

export type RevisionCourse = { id: string; name: string };
export type RevisionNotion = { id: string; name: string };
export type FlashcardExercise = {
  id: string;
  notionId: string;
  kind: 'flashcard';
  prompt: string;
  answer: string;
};
export type RevisionMaterial = {
  course: RevisionCourse;
  notions: RevisionNotion[];
  exercises: FlashcardExercise[];
};
export type RevisionMaterialBoundary = {
  validateSelection(courseId: string, notionIds: readonly string[]): Promise<RevisionMaterial>;
};
export type RevisionAttempt = {
  id: string;
  exerciseId: string;
  selfAssessment: 'remembered' | 'missed';
  submittedAt: string;
};
export type RevisionSessionStatus = 'preparation' | 'active' | 'paused' | 'completed';
export type RevisionSession = {
  id: string;
  course: RevisionCourse;
  notions: RevisionNotion[];
  status: RevisionSessionStatus;
  exerciseCount: number;
  nextExerciseIndex: number;
  attempts: RevisionAttempt[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
};
export type RevisionExerciseTurn = { session: RevisionSession; exercise: FlashcardExercise };
export type RevisionSubmissionResult = {
  session: RevisionSession;
  attempt: RevisionAttempt;
  nextExercise?: FlashcardExercise;
  replayed: boolean;
};

type StoredSession = RevisionSession & { exercises: FlashcardExercise[] };
type Snapshot = { openSessions: StoredSession[]; completedSessions: StoredSession[] };

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const writes = new Map<string, Promise<void>>();
const maxSnapshotBytes = 16 * 1024 * 1024;
const maxNotionsPerSession = 64;
const maxExercisesPerSession = 128;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);
const missing = () => new ApiError(404, 'REVISION_SESSION_NOT_FOUND', 'Cette session de révision n’existe pas.');
const stale = () => new ApiError(409, 'STALE_REVISION', 'Cette session a changé. Recharge-la avant de continuer.');
const invalid = (message: string) => new ApiError(400, 'INVALID_REVISION_SESSION', message);
const invalidState = () => new ApiError(409, 'INVALID_REVISION_SESSION_STATE', 'Cette action n’est pas possible dans l’état actuel de la session.');
const duplicateAttempt = () => new ApiError(409, 'EXERCISE_ALREADY_ATTEMPTED', 'Cet exercice a déjà une tentative enregistrée.');
const submissionMismatch = () => new ApiError(409, 'SUBMISSION_ID_MISMATCH', 'Cet identifiant de soumission a déjà servi pour une autre réponse.');

function safeText(value: unknown, maximum: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum && value.isWellFormed() &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
}

function isCourse(value: unknown): value is RevisionCourse {
  return record(value) && Object.keys(value).length === 2 && uuid(value.id) && safeText(value.name, 160);
}

function isNotion(value: unknown): value is RevisionNotion {
  return record(value) && Object.keys(value).length === 2 && uuid(value.id) && safeText(value.name, 160);
}

function isExercise(value: unknown): value is FlashcardExercise {
  return record(value) && Object.keys(value).length === 5 && uuid(value.id) && uuid(value.notionId) &&
    value.kind === 'flashcard' && safeText(value.prompt, 4000) && safeText(value.answer, 50000);
}

function isAttempt(value: unknown): value is RevisionAttempt {
  return record(value) && Object.keys(value).length === 4 && uuid(value.id) && uuid(value.exerciseId) &&
    (value.selfAssessment === 'remembered' || value.selfAssessment === 'missed') &&
    typeof value.submittedAt === 'string' && Number.isFinite(Date.parse(value.submittedAt));
}

function isStoredSession(value: unknown, completed: boolean): value is StoredSession {
  if (!record(value) || !uuid(value.id) || !isCourse(value.course) ||
    !Array.isArray(value.notions) || !value.notions.every(isNotion) ||
    !Array.isArray(value.exercises) || !value.exercises.every(isExercise) ||
    !Array.isArray(value.attempts) || !value.attempts.every(isAttempt)) return false;
  const notions: RevisionNotion[] = value.notions;
  const exercises: FlashcardExercise[] = value.exercises;
  const attempts: RevisionAttempt[] = value.attempts;
  if (new Set(notions.map(notion => notion.id)).size !== notions.length || !exercises.length ||
    new Set(exercises.map(exercise => exercise.id)).size !== exercises.length ||
    exercises.some(exercise => !notions.some(notion => notion.id === exercise.notionId)) ||
    value.exerciseCount !== exercises.length || !Number.isSafeInteger(value.nextExerciseIndex) ||
    Number(value.nextExerciseIndex) < 0 || Number(value.nextExerciseIndex) > exercises.length ||
    new Set(attempts.map(attempt => attempt.id)).size !== attempts.length ||
    new Set(attempts.map(attempt => attempt.exerciseId)).size !== attempts.length ||
    attempts.some((attempt, index) => attempt.exerciseId !== exercises[index]?.id) ||
    attempts.length !== value.nextExerciseIndex || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 ||
    typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt))) return false;
  if (completed) {
    return value.status === 'completed' && value.nextExerciseIndex === exercises.length &&
      typeof value.completedAt === 'string' && Number.isFinite(Date.parse(value.completedAt));
  }
  return ((value.status === 'preparation' && value.nextExerciseIndex === 0 && attempts.length === 0) ||
    ((value.status === 'active' || value.status === 'paused') && Number(value.nextExerciseIndex) < exercises.length)) &&
    value.completedAt === undefined;
}

function validateMaterial(material: unknown, courseId: string, notionIds: readonly string[]): RevisionMaterial {
  if (!record(material) || Object.keys(material).some(key => !['course', 'notions', 'exercises'].includes(key)) ||
    !isCourse(material.course) || material.course.id !== courseId || !Array.isArray(material.notions) ||
    !material.notions.length || material.notions.length > maxNotionsPerSession || !material.notions.every(isNotion) ||
    new Set(material.notions.map(notion => notion.id)).size !== material.notions.length ||
    material.notions.length !== notionIds.length || material.notions.some((notion, index) => notion.id !== notionIds[index]) ||
    !Array.isArray(material.exercises) || !material.exercises.length || material.exercises.length > maxExercisesPerSession || !material.exercises.every(isExercise) ||
    new Set(material.exercises.map(exercise => exercise.id)).size !== material.exercises.length ||
    material.exercises.some(exercise => !notionIds.includes(exercise.notionId)))
    throw new Error('La frontière de validation a renvoyé un matériel de révision invalide.');
  return material as RevisionMaterial;
}

function publicSession(session: StoredSession): RevisionSession {
  const { exercises: _exercises, ...visible } = session;
  return structuredClone(visible);
}

function expectedRevision(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) < 1)
    throw invalid('Une révision connue de la session est nécessaire.');
  return Number(value);
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

export async function makeRevisionSessionStore(
  dataDir: string,
  materialBoundary: RevisionMaterialBoundary,
  clock: () => Date = () => new Date(),
) {
  await ensurePrivateDir(dataDir);
  const directory = join(await realpath(dataDir), 'revision-sessions');
  await ensurePrivateDir(directory);
  const snapshotPath = join(directory, 'sessions.json');

  async function read(): Promise<Snapshot> {
    try {
      const file = await open(snapshotPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > maxSnapshotBytes || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier des sessions de révision Knowledge doit être privé et respecter la limite du stockage local.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.openSessions) ||
          !value.openSessions.every(session => isStoredSession(session, false)) ||
          !Array.isArray(value.completedSessions) || !value.completedSessions.every(session => isStoredSession(session, true)) ||
          new Set([...value.openSessions, ...value.completedSessions].map(session => session.id)).size !==
            value.openSessions.length + value.completedSessions.length)
          throw new Error('Le fichier des sessions de révision Knowledge est invalide.');
        return { openSessions: value.openSessions, completedSessions: value.completedSessions };
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return { openSessions: [], completedSessions: [] };
      throw error;
    }
  }

  async function persist(snapshot: Snapshot) {
    const encoded = JSON.stringify({ schemaVersion: 1, ...snapshot });
    if (Buffer.byteLength(encoded) > maxSnapshotBytes)
      throw new ApiError(413, 'REVISION_STORAGE_LIMIT', 'La limite du stockage local des sessions est atteinte. Aucune session n’a été supprimée.');
    const temporary = join(directory, '.sessions-' + randomUUID());
    try {
      const file = await open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(encoded);
        await file.sync();
      } finally { await file.close(); }
      await rename(temporary, snapshotPath);
    } finally { await rm(temporary, { force: true }); }
  }

  async function write<T>(mutate: (snapshot: Snapshot) => { value: T; changed: boolean }): Promise<T> {
    const pending = (writes.get(snapshotPath) ?? Promise.resolve()).then(async () => {
      const snapshot = await read();
      const result = mutate(snapshot);
      if (result.changed) await persist(snapshot);
      return result.value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshotPath, tail);
    try { return await pending; }
    finally { if (writes.get(snapshotPath) === tail) writes.delete(snapshotPath); }
  }

  function findOpen(snapshot: Snapshot, sessionId: string) {
    const index = uuid(sessionId) ? snapshot.openSessions.findIndex(session => session.id === sessionId) : -1;
    const session = snapshot.openSessions[index];
    if (!session) throw missing();
    return { session, index };
  }

  function touch(session: StoredSession) {
    session.revision++;
    session.updatedAt = clock().toISOString();
  }

  return {
    async prepare(input: unknown) {
      if (!record(input) || Object.keys(input).some(key => !['sessionId', 'courseId', 'notionIds'].includes(key)) ||
        (input.sessionId !== undefined && !uuid(input.sessionId)) ||
        !uuid(input.courseId) || !Array.isArray(input.notionIds) || !input.notionIds.length || input.notionIds.length > maxNotionsPerSession ||
        !input.notionIds.every(uuid) || new Set(input.notionIds).size !== input.notionIds.length)
        throw invalid('Un cours connu et une liste de notions connues et distinctes sont nécessaires.');
      const courseId = input.courseId;
      const notionIds = [...input.notionIds];
      const sessionId = typeof input.sessionId === 'string' ? input.sessionId : randomUUID();
      const current = await read();
      const existing = [...current.openSessions, ...current.completedSessions]
        .find(session => session.id === sessionId);
      if (existing) {
        if (existing.course.id !== courseId || existing.notions.length !== notionIds.length ||
          existing.notions.some((notion, index) => notion.id !== notionIds[index]))
          throw new ApiError(409, 'SESSION_ID_MISMATCH', 'Cet identifiant de session a déjà servi pour une autre sélection.');
        return publicSession(existing);
      }
      const material = validateMaterial(
        await materialBoundary.validateSelection(courseId, [...notionIds]), courseId, notionIds,
      );
      return await write(snapshot => {
        const replay = [...snapshot.openSessions, ...snapshot.completedSessions].find(session => session.id === sessionId);
        if (replay) {
          if (replay.course.id !== courseId || replay.notions.length !== notionIds.length ||
            replay.notions.some((notion, index) => notion.id !== notionIds[index]))
            throw new ApiError(409, 'SESSION_ID_MISMATCH', 'Cet identifiant de session a déjà servi pour une autre sélection.');
          return { value: publicSession(replay), changed: false };
        }
        const now = clock().toISOString();
        const session: StoredSession = {
          id: sessionId, course: structuredClone(material.course), notions: structuredClone(material.notions),
          exercises: structuredClone(material.exercises), status: 'preparation', exerciseCount: material.exercises.length,
          nextExerciseIndex: 0, attempts: [], revision: 1, createdAt: now, updatedAt: now,
        };
        snapshot.openSessions.unshift(session);
        return { value: publicSession(session), changed: true };
      });
    },

    async get(sessionId: string) {
      const snapshot = await read();
      const session = [...snapshot.openSessions, ...snapshot.completedSessions]
        .find(candidate => uuid(sessionId) && candidate.id === sessionId);
      if (!session) throw missing();
      return publicSession(session);
    },

    async listOpen() {
      return (await read()).openSessions.map(publicSession);
    },

    async listCompleted() {
      return (await read()).completedSessions.map(publicSession);
    },

    async start(sessionId: string, revision: unknown): Promise<RevisionExerciseTurn> {
      const expected = expectedRevision(revision);
      return await write(snapshot => {
        const { session } = findOpen(snapshot, sessionId);
        if (session.revision !== expected) throw stale();
        if (session.status !== 'preparation') throw invalidState();
        session.status = 'active';
        touch(session);
        return { value: { session: publicSession(session), exercise: structuredClone(session.exercises[0]!) }, changed: true };
      });
    },

    async resume(sessionId: string, revision: unknown): Promise<RevisionExerciseTurn> {
      const expected = expectedRevision(revision);
      return await write(snapshot => {
        const { session } = findOpen(snapshot, sessionId);
        if (session.revision !== expected) throw stale();
        if (session.status !== 'active' && session.status !== 'paused') throw invalidState();
        const wasPaused = session.status === 'paused';
        if (wasPaused) {
          session.status = 'active';
          touch(session);
        }
        return {
          value: { session: publicSession(session), exercise: structuredClone(session.exercises[session.nextExerciseIndex]!) },
          changed: wasPaused,
        };
      });
    },

    async pause(sessionId: string, revision: unknown) {
      const expected = expectedRevision(revision);
      return await write(snapshot => {
        const { session } = findOpen(snapshot, sessionId);
        if (session.revision !== expected) throw stale();
        if (session.status !== 'active') throw invalidState();
        session.status = 'paused';
        touch(session);
        return { value: publicSession(session), changed: true };
      });
    },

    async submit(sessionId: string, input: unknown): Promise<RevisionSubmissionResult> {
      if (!record(input) || Object.keys(input).some(key => !['submissionId', 'exerciseId', 'selfAssessment', 'expectedRevision'].includes(key)) ||
        !uuid(input.submissionId) || !uuid(input.exerciseId) ||
        (input.selfAssessment !== 'remembered' && input.selfAssessment !== 'missed'))
        throw invalid('La soumission de révision est invalide.');
      const expected = expectedRevision(input.expectedRevision);
      const submissionId = input.submissionId;
      const exerciseId = input.exerciseId;
      const selfAssessment = input.selfAssessment;
      return await write<RevisionSubmissionResult>(snapshot => {
        const knownSession = [...snapshot.openSessions, ...snapshot.completedSessions]
          .find(candidate => uuid(sessionId) && candidate.id === sessionId);
        if (!knownSession) throw missing();
        const existing = knownSession.attempts.find(attempt => attempt.id === submissionId);
        if (existing) {
          if (existing.exerciseId !== exerciseId || existing.selfAssessment !== selfAssessment)
            throw submissionMismatch();
          return {
            value: { session: publicSession(knownSession), attempt: structuredClone(existing),
              ...(knownSession.status === 'active' ? { nextExercise: structuredClone(knownSession.exercises[knownSession.nextExerciseIndex]!) } : {}),
              replayed: true },
            changed: false,
          };
        }
        const { session, index } = findOpen(snapshot, sessionId);
        if (session.revision !== expected) throw stale();
        if (session.status !== 'active') throw invalidState();
        const exercise = session.exercises[session.nextExerciseIndex];
        if (!exercise || exercise.id !== exerciseId) {
          if (session.attempts.some(attempt => attempt.exerciseId === exerciseId)) throw duplicateAttempt();
          throw invalid('La réponse ne correspond pas au prochain exercice de cette session.');
        }
        const submittedAt = clock().toISOString();
        const attempt: RevisionAttempt = {
          id: submissionId, exerciseId,
          selfAssessment, submittedAt,
        };
        session.attempts.push(attempt);
        session.nextExerciseIndex++;
        touch(session);
        let nextExercise: FlashcardExercise | undefined;
        if (session.nextExerciseIndex === session.exercises.length) {
          session.status = 'completed';
          session.completedAt = submittedAt;
          snapshot.openSessions.splice(index, 1);
          snapshot.completedSessions.unshift(session);
        } else {
          nextExercise = structuredClone(session.exercises[session.nextExerciseIndex]!);
        }
        return {
          value: { session: publicSession(session), attempt: structuredClone(attempt),
            ...(nextExercise ? { nextExercise } : {}), replayed: false },
          changed: true,
        };
      });
    },
  };
}

export type RevisionSessionStore = Awaited<ReturnType<typeof makeRevisionSessionStore>>;
