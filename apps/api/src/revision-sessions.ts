import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import {
  correctRevisionQuizSubmissionV1,
  createRevisionQuizPromptV1,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizCorrectionV1,
  type RevisionQuizRequestV1,
} from '../../s3/src/revision-quiz.ts';

export type RevisionCourse = { id: string; name: string };
export type RevisionNotion = { id: string; name: string };
export type FlashcardExercise = {
  id: string;
  notionId: string;
  kind: 'flashcard';
  prompt: string;
  answer: string;
};
export type OrderedStepsExercise = {
  id: string;
  notionId: string;
  kind: 'ordered_steps';
  prompt: string;
  steps: Array<{ id: string; text: string }>;
};
export type QuizSingleChoiceExercise = {
  id: string;
  notionId: string;
  kind: 'quiz_single_choice';
  prompt: string;
  choices: Array<{ id: string; text: string }>;
};
export type RevisionExercise = FlashcardExercise | OrderedStepsExercise | QuizSingleChoiceExercise;
export type StoredOrderedStepsExercise = OrderedStepsExercise & { correctOrder: string[] };
export type StoredQuizExercise = {
  id: string;
  notionId: string;
  kind: 'quiz_single_choice';
  prompt: string;
  request: RevisionQuizRequestV1;
  question: PreparedRevisionQuizQuestionV1;
};
export type StoredRevisionExercise = FlashcardExercise | StoredOrderedStepsExercise | StoredQuizExercise;
export type RevisionFormatPreference = 'adaptive' | 'flashcard' | 'ordered_steps' | 'quiz_single_choice';
export type RevisionMaterial = {
  course: RevisionCourse;
  notions: RevisionNotion[];
  exercises: StoredRevisionExercise[];
};
export type RevisionQuizPick = { sourceId: string; blockId: string };
export type RevisionMaterialBoundary = {
  validateSelection(
    courseId: string,
    notionIds: readonly string[],
    formatPreference?: RevisionFormatPreference,
    quizPick?: RevisionQuizPick,
  ): Promise<RevisionMaterial>;
};
export type FlashcardAttempt = {
  id: string;
  exerciseId: string;
  selfAssessment: 'remembered' | 'hesitated' | 'missed';
  submittedAt: string;
};
export type OrderedStepsAttempt = {
  id: string;
  exerciseId: string;
  kind: 'ordered_steps';
  orderedStepIds: string[];
  correct: boolean;
  submittedAt: string;
};
export type QuizAttempt = {
  id: string;
  exerciseId: string;
  kind: 'quiz_single_choice';
  selectedChoiceId: string;
  correct: boolean;
  submittedAt: string;
};
export type RevisionAttempt = FlashcardAttempt | OrderedStepsAttempt | QuizAttempt;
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
  /** Missing on sessions created before format selection existed; those are legacy flashcard sessions. */
  formatPreference?: RevisionFormatPreference;
};
export type RevisionExerciseTurn = { session: RevisionSession; exercise: RevisionExercise };
export type RevisionSubmissionResult = {
  session: RevisionSession;
  attempt: RevisionAttempt;
  nextExercise?: RevisionExercise;
  feedback?: { correct: boolean; correctSteps: string[] };
  quizFeedback?: RevisionQuizCorrectionV1;
  replayed: boolean;
};

export type RevisionReviewOutcome = 'remembered' | 'hesitated' | 'missed' | 'correct' | 'incorrect';
export type RevisionReviewHistoryEntry = {
  attemptId: string;
  notionId: string;
  notionName: string;
  format: 'flashcard' | 'ordered_steps' | 'quiz_single_choice';
  submittedAt: string;
  outcome: RevisionReviewOutcome;
};
export type RevisionSessionHistory = {
  sessionId: string;
  status: RevisionSessionStatus;
  entries: RevisionReviewHistoryEntry[];
};

type StoredSession = RevisionSession & { exercises: StoredRevisionExercise[] };
type Snapshot = { openSessions: StoredSession[]; completedSessions: StoredSession[] };

export function collectPlanningEvidence(
  sessions: readonly Pick<StoredSession, 'course' | 'exercises' | 'attempts'>[],
) {
  return sessions.flatMap(session => session.attempts.flatMap(attempt => {
    if ('kind' in attempt) return [];
    const matches = session.exercises.filter(exercise =>
      exercise.kind === 'flashcard' && exercise.id === attempt.exerciseId,
    );
    if (matches.length !== 1) return [];
    return [{
      courseId: session.course.id,
      notionId: matches[0]!.notionId,
      occurredAt: attempt.submittedAt,
      outcome: attempt.selfAssessment,
    }];
  }));
}

function collectSessionHistory(
  session: Pick<StoredSession, 'id' | 'status' | 'notions' | 'exercises' | 'attempts'>,
): RevisionSessionHistory {
  const seenAttemptIds = new Set<string>();
  const entries = session.attempts.flatMap<RevisionReviewHistoryEntry>(attempt => {
    if (seenAttemptIds.has(attempt.id)) return [];
    const expectedKind = 'kind' in attempt ? attempt.kind : 'flashcard';
    const matches = session.exercises.filter(exercise =>
      exercise.kind === expectedKind && exercise.id === attempt.exerciseId,
    );
    if (matches.length !== 1) return [];
    const notion = session.notions.find(candidate => candidate.id === matches[0]!.notionId);
    if (!notion) return [];
    seenAttemptIds.add(attempt.id);
    return [{
      attemptId: attempt.id,
      notionId: notion.id,
      notionName: notion.name,
      format: expectedKind,
      submittedAt: attempt.submittedAt,
      outcome: 'kind' in attempt
        ? (attempt.correct ? 'correct' : 'incorrect')
        : attempt.selfAssessment,
    }];
  });
  return {
    sessionId: session.id,
    status: session.status,
    entries,
  };
}

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const writes = new Map<string, Promise<void>>();
const maxSnapshotBytes = 16 * 1024 * 1024;
const maxNotionsPerSession = 64;
const maxExercisesPerSession = 128;
export const orderedStepsLimits = { minimum: 2, maximum: 40, textMaximum: 1000 } as const;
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

export function isOrderedStepText(value: unknown): value is string {
  return safeText(value, orderedStepsLimits.textMaximum);
}

function isCourse(value: unknown): value is RevisionCourse {
  return record(value) && Object.keys(value).length === 2 && uuid(value.id) && safeText(value.name, 160);
}

function isNotion(value: unknown): value is RevisionNotion {
  return record(value) && Object.keys(value).length === 2 && uuid(value.id) && safeText(value.name, 160);
}

function gradeQuizChoice(exercise: StoredQuizExercise, selectedChoiceId: string): RevisionQuizCorrectionV1 {
  return correctRevisionQuizSubmissionV1(exercise.question, exercise.request, {
    contractVersion: exercise.question.contractVersion,
    questionId: exercise.question.questionId,
    selectedChoiceId,
  });
}

function isExercise(value: unknown): value is StoredRevisionExercise {
  if (!record(value) || !uuid(value.id) || !uuid(value.notionId) || !safeText(value.prompt, 4000)) return false;
  if (value.kind === 'flashcard')
    return Object.keys(value).length === 5 && safeText(value.answer, 50000);
  if (value.kind === 'quiz_single_choice') {
    if (Object.keys(value).length !== 6 || !record(value.request) || !record(value.question)) return false;
    try {
      const quizPrompt = createRevisionQuizPromptV1(
        value.question as PreparedRevisionQuizQuestionV1,
        value.request,
      );
      return quizPrompt.target.notionId === value.notionId &&
        (value.question as PreparedRevisionQuizQuestionV1).targetNotionId === value.notionId;
    } catch {
      return false;
    }
  }
  if (value.kind !== 'ordered_steps' || Object.keys(value).length !== 6 || !Array.isArray(value.steps) ||
    value.steps.length < orderedStepsLimits.minimum || value.steps.length > orderedStepsLimits.maximum || !Array.isArray(value.correctOrder) ||
    value.correctOrder.length !== value.steps.length) return false;
  const steps = value.steps as unknown[];
  const correctOrder = value.correctOrder as unknown[];
  const ids = steps.map(step => record(step) && Object.keys(step).length === 2 && uuid(step.id) &&
    isOrderedStepText(step.text) ? step.id : null);
  return ids.every((id): id is string => id !== null) && new Set(ids).size === ids.length &&
    correctOrder.every(uuid) && new Set(correctOrder).size === ids.length &&
    correctOrder.every(id => typeof id === 'string' && ids.includes(id)) &&
    ids.some((id, index) => id !== correctOrder[index]);
}

function isAttempt(value: unknown): value is RevisionAttempt {
  if (!record(value) || !uuid(value.id) || !uuid(value.exerciseId) ||
    typeof value.submittedAt !== 'string' || !Number.isFinite(Date.parse(value.submittedAt))) return false;
  if (value.kind === 'ordered_steps')
    return Object.keys(value).length === 6 && Array.isArray(value.orderedStepIds) &&
      value.orderedStepIds.length >= orderedStepsLimits.minimum && value.orderedStepIds.length <= orderedStepsLimits.maximum && value.orderedStepIds.every(uuid) &&
      new Set(value.orderedStepIds).size === value.orderedStepIds.length && typeof value.correct === 'boolean';
  if (value.kind === 'quiz_single_choice')
    return Object.keys(value).length === 6 && safeText(value.selectedChoiceId, 256) &&
      typeof value.correct === 'boolean';
  return Object.keys(value).length === 4 &&
    (value.selfAssessment === 'remembered' || value.selfAssessment === 'hesitated' || value.selfAssessment === 'missed');
}

function isStoredSession(value: unknown, completed: boolean): value is StoredSession {
  if (!record(value) || !uuid(value.id) || !isCourse(value.course) ||
    !Array.isArray(value.notions) || !value.notions.every(isNotion) ||
    !Array.isArray(value.exercises) || !value.exercises.every(isExercise) ||
    !Array.isArray(value.attempts) || !value.attempts.every(isAttempt)) return false;
  const notions: RevisionNotion[] = value.notions;
  const exercises: StoredRevisionExercise[] = value.exercises;
  const attempts: RevisionAttempt[] = value.attempts;
  const attemptsMatch = attempts.every((attempt, index) => {
    const exercise = exercises[index];
    if (!exercise || attempt.exerciseId !== exercise.id) return false;
    if (exercise.kind === 'flashcard') return !('kind' in attempt);
    if (exercise.kind === 'quiz_single_choice') {
      if (!('kind' in attempt) || attempt.kind !== 'quiz_single_choice') return false;
      try {
        return attempt.correct === gradeQuizChoice(exercise, attempt.selectedChoiceId).correct;
      } catch {
        return false;
      }
    }
    return 'kind' in attempt && attempt.kind === 'ordered_steps' && attempt.orderedStepIds.length === exercise.steps.length &&
      attempt.orderedStepIds.every(id => exercise.correctOrder.includes(id)) &&
      attempt.correct === exercise.correctOrder.every((id, stepIndex) => id === attempt.orderedStepIds[stepIndex]);
  });
  if (new Set(notions.map(notion => notion.id)).size !== notions.length || !exercises.length ||
    new Set(exercises.map(exercise => exercise.id)).size !== exercises.length ||
    exercises.some(exercise => !notions.some(notion => notion.id === exercise.notionId)) ||
    value.exerciseCount !== exercises.length || !Number.isSafeInteger(value.nextExerciseIndex) ||
    Number(value.nextExerciseIndex) < 0 || Number(value.nextExerciseIndex) > exercises.length ||
    new Set(attempts.map(attempt => attempt.id)).size !== attempts.length ||
    new Set(attempts.map(attempt => attempt.exerciseId)).size !== attempts.length ||
    !attemptsMatch ||
    attempts.length !== value.nextExerciseIndex || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 ||
    typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) ||
    (value.formatPreference !== undefined && value.formatPreference !== 'adaptive' &&
      value.formatPreference !== 'flashcard' && value.formatPreference !== 'ordered_steps' &&
      value.formatPreference !== 'quiz_single_choice') ||
    (value.formatPreference === undefined && exercises.some(exercise => exercise.kind !== 'flashcard')) ||
    (value.formatPreference === 'adaptive' && exercises.some(exercise => exercise.kind === 'quiz_single_choice')) ||
    (value.formatPreference === 'flashcard' && exercises.some(exercise => exercise.kind !== 'flashcard')) ||
    (value.formatPreference === 'ordered_steps' && exercises.some(exercise => exercise.kind !== 'ordered_steps')) ||
    (value.formatPreference === 'quiz_single_choice' && exercises.some(exercise => exercise.kind !== 'quiz_single_choice'))) return false;
  if (completed) {
    return value.status === 'completed' && value.nextExerciseIndex === exercises.length &&
      typeof value.completedAt === 'string' && Number.isFinite(Date.parse(value.completedAt));
  }
  return ((value.status === 'preparation' && value.nextExerciseIndex === 0 && attempts.length === 0) ||
    ((value.status === 'active' || value.status === 'paused') && Number(value.nextExerciseIndex) < exercises.length)) &&
    value.completedAt === undefined;
}

function validateMaterial(
  material: unknown,
  courseId: string,
  notionIds: readonly string[],
  formatPreference: RevisionFormatPreference,
): RevisionMaterial {
  if (!record(material) || Object.keys(material).some(key => !['course', 'notions', 'exercises'].includes(key)) ||
    !isCourse(material.course) || material.course.id !== courseId || !Array.isArray(material.notions) ||
    !material.notions.length || material.notions.length > maxNotionsPerSession || !material.notions.every(isNotion) ||
    new Set(material.notions.map(notion => notion.id)).size !== material.notions.length ||
    material.notions.length !== notionIds.length || material.notions.some((notion, index) => notion.id !== notionIds[index]) ||
    !Array.isArray(material.exercises) || !material.exercises.length || material.exercises.length > maxExercisesPerSession || !material.exercises.every(isExercise) ||
    new Set(material.exercises.map(exercise => exercise.id)).size !== material.exercises.length ||
    material.exercises.some(exercise => !notionIds.includes(exercise.notionId)) ||
    (formatPreference === 'adaptive' && material.exercises.some(exercise => exercise.kind === 'quiz_single_choice')) ||
    (formatPreference === 'flashcard' && material.exercises.some(exercise => exercise.kind !== 'flashcard')) ||
    (formatPreference === 'ordered_steps' && material.exercises.some(exercise => exercise.kind !== 'ordered_steps')) ||
    (formatPreference === 'quiz_single_choice' && material.exercises.some(exercise => exercise.kind !== 'quiz_single_choice')))
    throw new Error('La frontière de validation a renvoyé un matériel de révision invalide.');
  return material as RevisionMaterial;
}

function publicExercise(exercise: StoredRevisionExercise): RevisionExercise {
  if (exercise.kind === 'flashcard') return structuredClone(exercise);
  if (exercise.kind === 'quiz_single_choice') {
    const safePrompt = createRevisionQuizPromptV1(exercise.question, exercise.request);
    return {
      id: exercise.id,
      notionId: exercise.notionId,
      kind: 'quiz_single_choice',
      prompt: exercise.prompt,
      choices: safePrompt.choices.map(choice => ({ id: choice.choiceId, text: choice.text })),
    };
  }
  const { correctOrder: _correctOrder, ...visible } = exercise;
  return structuredClone(visible);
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
      if (!record(input) || Object.keys(input).some(key => !['sessionId', 'courseId', 'notionIds', 'formatPreference', 'quizPick'].includes(key)) ||
        (input.sessionId !== undefined && !uuid(input.sessionId)) ||
        !uuid(input.courseId) || !Array.isArray(input.notionIds) || !input.notionIds.length || input.notionIds.length > maxNotionsPerSession ||
        !input.notionIds.every(uuid) || new Set(input.notionIds).size !== input.notionIds.length ||
        (input.formatPreference !== undefined && input.formatPreference !== 'adaptive' &&
          input.formatPreference !== 'flashcard' && input.formatPreference !== 'ordered_steps' &&
          input.formatPreference !== 'quiz_single_choice'))
        throw invalid('Un cours connu et une liste de notions connues et distinctes sont nécessaires.');
      const courseId = input.courseId;
      const notionIds = [...input.notionIds];
      const sessionId = typeof input.sessionId === 'string' ? input.sessionId : randomUUID();
      // Requests predating format selection omitted this field and must keep their flashcard-only behavior.
      const formatPreference = input.formatPreference ?? 'flashcard';
      const rawPick = input.quizPick;
      let quizPick: RevisionQuizPick | undefined;
      if (formatPreference === 'quiz_single_choice') {
        if (notionIds.length !== 1 || !record(rawPick) || Object.keys(rawPick).length !== 2 ||
          !uuid(rawPick.sourceId) || typeof rawPick.blockId !== 'string' || !/^b[0-9]{4,30}$/u.test(rawPick.blockId))
          throw invalid('Choisis une notion et un passage attesté pour ce QCM simulé.');
        quizPick = { sourceId: rawPick.sourceId, blockId: rawPick.blockId };
      } else if (rawPick !== undefined) throw invalid('Un passage peut être sélectionné uniquement pour le QCM.');
      const matchesPick = (session: StoredSession) => {
        if (!quizPick) return true;
        const exercise = session.exercises[0];
        if (exercise?.kind !== 'quiz_single_choice') return false;
        const [{sourceId, blocks} = {sourceId:'',blocks:[]}] = exercise.request.support;
        return exercise.request.support.length === 1 && blocks.length === 1 &&
          sourceId === quizPick.sourceId && blocks[0]?.blockId === quizPick.blockId;
      };

      const current = await read();
      const existing = [...current.openSessions, ...current.completedSessions]
        .find(session => session.id === sessionId);
      if (existing) {
        if (existing.course.id !== courseId || existing.notions.length !== notionIds.length ||
          existing.notions.some((notion, index) => notion.id !== notionIds[index]) || !matchesPick(existing) ||
          (existing.formatPreference === undefined
            ? input.formatPreference !== undefined && input.formatPreference !== 'flashcard'
            : existing.formatPreference !== formatPreference))
          throw new ApiError(409, 'SESSION_ID_MISMATCH', 'Cet identifiant de session a déjà servi pour une autre sélection.');
        return publicSession(existing);
      }
      const material = validateMaterial(
        await materialBoundary.validateSelection(courseId, [...notionIds], formatPreference, quizPick),
        courseId, notionIds, formatPreference,
      );
      if (quizPick) {
        const exercise = material.exercises[0];
        if (material.exercises.length !== 1 || exercise?.kind !== 'quiz_single_choice' ||
          exercise.request.support.length !== 1 || exercise.request.support[0]?.sourceId !== quizPick.sourceId ||
          exercise.request.support[0]?.blocks.length !== 1 || exercise.request.support[0]?.blocks[0]?.blockId !== quizPick.blockId)
          throw new Error('Le support QCM renvoyé ne correspond pas à la sélection.');
      }
      return await write(snapshot => {
        const replay = [...snapshot.openSessions, ...snapshot.completedSessions].find(session => session.id === sessionId);
        if (replay) {
          if (replay.course.id !== courseId || replay.notions.length !== notionIds.length ||
            replay.notions.some((notion, index) => notion.id !== notionIds[index]) || !matchesPick(replay) ||
            (replay.formatPreference === undefined
              ? input.formatPreference !== undefined && input.formatPreference !== 'flashcard'
              : replay.formatPreference !== formatPreference))
            throw new ApiError(409, 'SESSION_ID_MISMATCH', 'Cet identifiant de session a déjà servi pour une autre sélection.');
          return { value: publicSession(replay), changed: false };
        }
        const now = clock().toISOString();
        const session: StoredSession = {
          id: sessionId, course: structuredClone(material.course), notions: structuredClone(material.notions),
          exercises: structuredClone(material.exercises), status: 'preparation', exerciseCount: material.exercises.length,
          nextExerciseIndex: 0, attempts: [], revision: 1, createdAt: now, updatedAt: now, formatPreference,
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

    /** Read-only evidence for planning. Only a stored flashcard can link an assessment to a notion. */
    async listPlanningEvidence() {
      const snapshot = await read();
      return collectPlanningEvidence([...snapshot.openSessions, ...snapshot.completedSessions]);
    },

    async history(sessionId: string): Promise<RevisionSessionHistory> {
      if (!uuid(sessionId)) throw missing();
      const snapshot = await read();
      const session = [...snapshot.openSessions, ...snapshot.completedSessions].find(candidate => candidate.id === sessionId);
      if (!session) throw missing();
      return collectSessionHistory(session);
    },

    async start(sessionId: string, revision: unknown): Promise<RevisionExerciseTurn> {
      const expected = expectedRevision(revision);
      return await write(snapshot => {
        const { session } = findOpen(snapshot, sessionId);
        if (session.revision !== expected) throw stale();
        if (session.status !== 'preparation') throw invalidState();
        session.status = 'active';
        touch(session);
        return { value: { session: publicSession(session), exercise: publicExercise(session.exercises[0]!) }, changed: true };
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
          value: { session: publicSession(session), exercise: publicExercise(session.exercises[session.nextExerciseIndex]!) },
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
      if (!record(input) || Object.keys(input).some(key =>
        !['submissionId', 'exerciseId', 'selfAssessment', 'orderedStepIds', 'selectedChoiceId', 'expectedRevision'].includes(key)) ||
        !uuid(input.submissionId) || !uuid(input.exerciseId))
        throw invalid('La soumission de révision est invalide.');
      const expected = expectedRevision(input.expectedRevision);
      const submissionId = input.submissionId;
      const exerciseId = input.exerciseId;
      return await write<RevisionSubmissionResult>(snapshot => {
        const knownSession = [...snapshot.openSessions, ...snapshot.completedSessions]
          .find(candidate => uuid(sessionId) && candidate.id === sessionId);
        if (!knownSession) throw missing();
        const existing = knownSession.attempts.find(attempt => attempt.id === submissionId);
        if (existing) {
          const knownExercise = knownSession.exercises.find(exercise => exercise.id === existing.exerciseId);
          const replayOrder = Array.isArray(input.orderedStepIds) ? input.orderedStepIds : null;
          const replayMatches = existing.exerciseId === exerciseId &&
            ('kind' in existing
              ? existing.kind === 'ordered_steps'
                ? replayOrder !== null && input.selfAssessment === undefined && input.selectedChoiceId === undefined &&
                  existing.orderedStepIds.length === replayOrder.length &&
                  existing.orderedStepIds.every((id, index) => id === replayOrder[index])
                : typeof input.selectedChoiceId === 'string' && input.selfAssessment === undefined &&
                  input.orderedStepIds === undefined && existing.selectedChoiceId === input.selectedChoiceId
              : input.orderedStepIds === undefined && input.selectedChoiceId === undefined &&
                existing.selfAssessment === input.selfAssessment);
          if (!replayMatches || !knownExercise)
            throw submissionMismatch();
          const quizFeedback = knownExercise.kind === 'quiz_single_choice' && 'kind' in existing && existing.kind === 'quiz_single_choice'
            ? gradeQuizChoice(knownExercise, existing.selectedChoiceId)
            : undefined;
          return {
            value: { session: publicSession(knownSession), attempt: structuredClone(existing),
              ...(knownSession.status === 'active' ? { nextExercise: publicExercise(knownSession.exercises[knownSession.nextExerciseIndex]!) } : {}),
              ...(knownExercise.kind === 'ordered_steps' && 'kind' in existing && existing.kind === 'ordered_steps' ? {
                feedback: { correct: existing.correct,
                  correctSteps: knownExercise.correctOrder.map(id => knownExercise.steps.find(step => step.id === id)!.text) },
              } : {}),
              ...(quizFeedback ? { quizFeedback } : {}),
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
        const orderedStepIds = input.orderedStepIds;
        let quizFeedback: RevisionQuizCorrectionV1 | undefined;
        if (exercise.kind === 'flashcard') {
          if (orderedStepIds !== undefined || input.selectedChoiceId !== undefined ||
            (input.selfAssessment !== 'remembered' && input.selfAssessment !== 'hesitated' && input.selfAssessment !== 'missed'))
            throw invalid('Cette flashcard attend une auto-évaluation après affichage de la réponse.');
        } else if (exercise.kind === 'ordered_steps') {
          if (input.selfAssessment !== undefined || input.selectedChoiceId !== undefined || !Array.isArray(orderedStepIds) ||
            orderedStepIds.length !== exercise.steps.length || !orderedStepIds.every(uuid) ||
            new Set(orderedStepIds).size !== orderedStepIds.length ||
            orderedStepIds.some(id => !exercise.correctOrder.includes(id)))
            throw invalid('Cet exercice attend chaque étape une seule fois dans l’ordre choisi.');
        } else {
          if (input.selfAssessment !== undefined || orderedStepIds !== undefined || typeof input.selectedChoiceId !== 'string')
            throw invalid('Ce quiz attend le choix sélectionné parmi les propositions.');
          try {
            quizFeedback = gradeQuizChoice(exercise, input.selectedChoiceId);
          } catch {
            throw invalid('Ce quiz attend le choix sélectionné parmi les propositions.');
          }
        }
        const submittedAt = clock().toISOString();
        const acceptedOrderedStepIds = Array.isArray(orderedStepIds) ? orderedStepIds as string[] : undefined;
        const attempt: RevisionAttempt = exercise.kind === 'flashcard' ? {
          id: submissionId, exerciseId, selfAssessment: input.selfAssessment as 'remembered' | 'hesitated' | 'missed', submittedAt,
        } : exercise.kind === 'ordered_steps' ? {
          id: submissionId, exerciseId, kind: 'ordered_steps', orderedStepIds: [...acceptedOrderedStepIds!],
          correct: exercise.correctOrder.every((id, stepIndex) => id === acceptedOrderedStepIds![stepIndex]), submittedAt,
        } : {
          id: submissionId, exerciseId, kind: 'quiz_single_choice',
          selectedChoiceId: input.selectedChoiceId as string, correct: quizFeedback!.correct, submittedAt,
        };
        session.attempts.push(attempt);
        session.nextExerciseIndex++;
        touch(session);
        let nextExercise: RevisionExercise | undefined;
        if (session.nextExerciseIndex === session.exercises.length) {
          session.status = 'completed';
          session.completedAt = submittedAt;
          snapshot.openSessions.splice(index, 1);
          snapshot.completedSessions.unshift(session);
        } else {
          nextExercise = publicExercise(session.exercises[session.nextExerciseIndex]!);
        }
        return {
          value: { session: publicSession(session), attempt: structuredClone(attempt),
            ...(nextExercise ? { nextExercise } : {}),
            ...(exercise.kind === 'ordered_steps' && 'kind' in attempt && attempt.kind === 'ordered_steps' ? {
              feedback: { correct: attempt.correct,
                correctSteps: exercise.correctOrder.map(id => exercise.steps.find(step => step.id === id)!.text) },
            } : {}),
            ...(quizFeedback ? { quizFeedback } : {}),
            replayed: false },
          changed: true,
        };
      });
    },
  };
}

export type RevisionSessionStore = Awaited<ReturnType<typeof makeRevisionSessionStore>>;
