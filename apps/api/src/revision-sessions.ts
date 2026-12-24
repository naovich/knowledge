import { flashcardLimits, questionWithholdsSupport } from '../../s3/src/revision-flashcards.ts';
import type { AssessmentEntry, AssessmentMode } from './mastery.ts';
import {maxAdaptiveGenerated,maxOpenQuestionNotions,maxQuizNotions} from '../../../packages/revision-format-limits.mts';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { correctMockTrueFalse } from '../../s3/src/revision-true-false-mock.ts';
import { verifyStoredTrueFalse } from './s3-revision-true-false-transport.ts';
import { ApiError } from './model.ts';
import type { VisualCorrectionInput } from './s3-visual-feedback-contract.ts';
import { practicalCasePrompt, readPracticalCaseMaterial, type PracticalCaseMaterial } from './revision-practical-case.ts';
import {
  correctRevisionQuizSubmissionV1,
  createRevisionQuizPromptV1,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizCorrectionV1,
  type RevisionQuizRequestV1,
} from '../../s3/src/revision-quiz.ts';
import { isOpenQuestionText, openQuestionLimits, promptWithholdsSupport } from './s3-revision-open-question-transport.ts';

export type RevisionCourse = { id: string; name: string };
export type RevisionNotion = { id: string; name: string };
export type FlashcardExercise = {
  id: string;
  notionId: string;
  kind: 'flashcard';
  prompt: string;
  answer: string;
  /** Written by the real model from the saved card; savedAnswer keeps the notion's saved text as the reference. */
  generation?: 'model';
  savedAnswer?: string;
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
  /** Present when the question was written by the real model rather than the simulated pilot. */
  generation?: 'model';
};
/** Public DTO: the private support is withheld until a successful submission. */
export type OpenQuestionExercise = {
  kind: 'open_question';
  id: string;
  notionId: string;
  prompt: string;
  reviewReason: string;
  /** Present when the question was written by the real model. */
  generation?: 'model';
  /** A short-answer question (a word, a phrase or a short list), written by the model only (E6-US03). */
  answerStyle?: 'short';
};
type TrueFalsePrompt={id:string;notionId:string;kind:'true_false';prompt:string};
export type TrueFalseExercise=TrueFalsePrompt & {passage:{sourceId:string;blockId:string};generation?:'model'};
type TrueFalseAnswer={choice:boolean;justification:string};
type StoredTrueFalseExercise=TrueFalsePrompt & {
  request:RevisionQuizRequestV1;
  question:NonNullable<ReturnType<typeof verifyStoredTrueFalse>>;
};
export type TrueFalseFeedback=Extract<ReturnType<typeof correctMockTrueFalse>,{kind:'revision_true_false_feedback'}>;
type OpenQuestionSourceReference={domainId:string;courseId:string;sourceId:string;blockId:string;preparedVersion:string};
export type StoredOpenQuestionExercise = OpenQuestionExercise & { support: string; sourceReference?:OpenQuestionSourceReference; explicitSourcePick?:true };
type PracticalCaseExerciseBase={kind:'practical_case';id:string;notionId:string;prompt:string};
export type PracticalCaseExercise=PracticalCaseExerciseBase & ReturnType<typeof practicalCasePrompt>;
type StoredPracticalCaseExercise=PracticalCaseExerciseBase & {material:PracticalCaseMaterial};
export type RevisionExercise = PracticalCaseExercise | FlashcardExercise | OrderedStepsExercise | QuizSingleChoiceExercise | OpenQuestionExercise | TrueFalseExercise;
export type StoredOrderedStepsExercise = OrderedStepsExercise & { correctOrder: string[] };
export type StoredQuizExercise = {
  id: string;
  notionId: string;
  kind: 'quiz_single_choice';
  prompt: string;
  request: RevisionQuizRequestV1;
  question: PreparedRevisionQuizQuestionV1;
  generation?: 'model';
};
export type StoredRevisionExercise =
  | StoredPracticalCaseExercise | FlashcardExercise | StoredOrderedStepsExercise | StoredQuizExercise | StoredOpenQuestionExercise | StoredTrueFalseExercise;
export type RevisionFormatPreference = 'adaptive' | 'flashcard' | 'ordered_steps' | 'quiz_single_choice' | 'open_question' | 'practical_case' | 'true_false';
const formatPreferences: readonly unknown[] = ['adaptive', 'flashcard', 'ordered_steps', 'quiz_single_choice', 'open_question', 'practical_case', 'true_false'];
export const openQuestionResponseMaximum = 3000;
export const openQuestionNextAction =
  'Compare ta réponse au support enregistré, puis reprogramme cette notion dans une prochaine session de révision.';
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
    openQuestionPick?: RevisionQuizPick,
    /** 'short' asks the model for a short-answer question (E6-US03). */
    openQuestionStyle?: 'short',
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
/** What the real AI said of a written answer. An uncertain correction is not kept. */
export type AiVerdict = 'complete' | 'partial' | 'incorrect';
/** Saved exactly as typed. `submitted` is not a judgment: only a correction (`aiVerdict`) feeds the mastery and the planning. */
export type OpenQuestionAttempt = {
  id: string;
  exerciseId: string;
  kind: 'open_question';
  responseText: string;
  outcome: 'submitted';
  submittedAt: string;
  aiVerdict?: AiVerdict;
};
type PracticalCaseAttempt=Omit<OpenQuestionAttempt,'kind'> & {kind:'practical_case'};
export type OpenQuestionFeedback = { support: string; nextAction: string; mode: 'mock' | 'authored'; sourceReference?:OpenQuestionSourceReference };
export type TrueFalseAttempt = {id:string;exerciseId:string;kind:'true_false';answer:TrueFalseAnswer;correct:boolean;submittedAt:string};
export type RevisionAttempt = FlashcardAttempt | OrderedStepsAttempt | QuizAttempt | OpenQuestionAttempt | PracticalCaseAttempt | TrueFalseAttempt;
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
  /** E14-US06: survival mode, the session ends at the first error (or at its end). */
  survival?: true;
};
export type RevisionExerciseTurn = { session: RevisionSession; exercise: RevisionExercise };
export type RevisionSubmissionResult = {
  session: RevisionSession;
  attempt: RevisionAttempt;
  nextExercise?: RevisionExercise;
  feedback?: { correct: boolean; correctSteps: string[] };
  quizFeedback?: RevisionQuizCorrectionV1;
  trueFalseFeedback?:TrueFalseFeedback;
  openQuestionFeedback?: OpenQuestionFeedback;
  replayed: boolean;
};

export type RevisionReviewOutcome = 'remembered' | 'hesitated' | 'missed' | 'correct' | 'incorrect' | 'submitted';
export type RevisionReviewHistoryEntry = {
  attemptId: string;
  notionId: string;
  notionName: string;
  format: 'flashcard' | 'ordered_steps' | 'quiz_single_choice' | 'open_question' | 'practical_case' | 'true_false';
  submittedAt: string;
  outcome: RevisionReviewOutcome;
  /** Present once the real AI has corrected a written answer. */
  aiVerdict?: AiVerdict;
  /** Present only for simulated open questions and true/false: the prompt came from the local S3 mock. */
  origin?: 's3_mock';
  /** Present when the exercise (QCM, open question, true/false) was written by the real model. */
  generation?: 'model';
  sourceReference?:OpenQuestionSourceReference;
};
export type RevisionSessionHistory = {
  sessionId: string;
  status: RevisionSessionStatus;
  entries: RevisionReviewHistoryEntry[];
};

const modeByFormat={flashcard:'self-reported',ordered_steps:'recorded-order',quiz_single_choice:'simulated',open_question:'simulated',practical_case:'written',true_false:'simulated'} as const satisfies Record<RevisionReviewHistoryEntry['format'],AssessmentMode>;
type StoredSession = RevisionSession & { exercises: StoredRevisionExercise[] };
type Snapshot = { openSessions: StoredSession[]; completedSessions: StoredSession[] };

/** How an answer was judged: a question written by the real AI, or a written answer it corrected, is a real assessment. */
function assessed(entry:RevisionReviewHistoryEntry):{outcome:string;mode:AssessmentEntry['mode']}{
  if(entry.aiVerdict)return {outcome:entry.aiVerdict,mode:'ai-corrected'};
  if(entry.generation==='model'&&(entry.format==='quiz_single_choice'||entry.format==='true_false'))return {outcome:entry.outcome,mode:'ai-checked'};
  return {outcome:entry.outcome,mode:modeByFormat[entry.format]};
}

function assessmentEntries(snapshot:Snapshot):AssessmentEntry[]{
  return [...snapshot.openSessions,...snapshot.completedSessions].flatMap(session=>collectSessionHistory(session).entries
    .map(entry=>({attemptId:entry.attemptId,notionId:entry.notionId,format:entry.format,submittedAt:entry.submittedAt,...assessed(entry)})));
}

export function collectPlanningEvidence(
  sessions: readonly Pick<StoredSession, 'course' | 'exercises' | 'attempts'>[],
) {
  return sessions.flatMap(session => session.attempts.flatMap(attempt => {
    const kind='kind' in attempt?attempt.kind:'flashcard';
    const matches = session.exercises.filter(exercise => exercise.kind === kind && exercise.id === attempt.exerciseId);
    const exercise=matches[0];
    if (matches.length !== 1 || !exercise) return [];
    const outcome=recallOutcome(attempt,exercise);
    if(!outcome)return [];
    return [{
      courseId: session.course.id,
      notionId: exercise.notionId,
      occurredAt: attempt.submittedAt,
      outcome,
      selfAssessed: kind === 'flashcard',
    }];
  }));
}

/** What an answer says about recall: a self-assessed card, or an answer that the app or the real AI checked. */
function recallOutcome(attempt:RevisionAttempt,exercise:StoredRevisionExercise):'remembered'|'hesitated'|'missed'|null{
  if(!('kind' in attempt))return attempt.selfAssessment;
  if(attempt.kind==='open_question'||attempt.kind==='practical_case')
    return attempt.aiVerdict?({complete:'remembered',partial:'hesitated',incorrect:'missed'} as const)[attempt.aiVerdict]:null;
  const checked=exercise.kind==='quiz_single_choice'?exercise.generation==='model':
    exercise.kind==='true_false'&&exercise.question.generation==='model';
  return checked?attempt.correct?'remembered':'missed':null;
}

function collectSessionHistory(
  session: Pick<StoredSession, 'id' | 'status' | 'course' | 'notions' | 'exercises' | 'attempts'>,
  includeSources=false,
): RevisionSessionHistory {
  const seenAttemptIds = new Set<string>();
  const entries = session.attempts.flatMap<RevisionReviewHistoryEntry>(attempt => {
    if (seenAttemptIds.has(attempt.id)) return [];
    const expectedKind = 'kind' in attempt ? attempt.kind : 'flashcard';
    const matches = session.exercises.filter(exercise =>
      exercise.kind === expectedKind && exercise.id === attempt.exerciseId,
    );
    if (matches.length !== 1) return [];
    const exercise=matches[0]!;
    const notion = session.notions.find(candidate => candidate.id === exercise.notionId);
    const sourceReference=includeSources&&exercise.kind==='open_question'&&
      exercise.sourceReference?.courseId===session.course.id?exercise.sourceReference:undefined;
    if (!notion) return [];
    const model=exercise.kind==='true_false'?exercise.question.generation==='model':
      (exercise.kind==='open_question'||exercise.kind==='quiz_single_choice')&&exercise.generation==='model';
    seenAttemptIds.add(attempt.id);
    return [{
      attemptId: attempt.id,
      notionId: notion.id,
      notionName: notion.name,
      format: expectedKind,
      submittedAt: attempt.submittedAt,
      outcome: !('kind' in attempt) ? attempt.selfAssessment
        : (attempt.kind === 'open_question'||attempt.kind==='practical_case') ? attempt.outcome
          : attempt.correct ? 'correct' : 'incorrect',
      ...('kind' in attempt&&(attempt.kind==='open_question'||attempt.kind==='practical_case')&&attempt.aiVerdict?{aiVerdict:attempt.aiVerdict}:{}),
      ...(model ? { generation: 'model' as const } :
        'kind' in attempt && (attempt.kind === 'open_question'||attempt.kind==='true_false') ? { origin: 's3_mock' as const } : {}),
      ...(sourceReference?{sourceReference}:{}),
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

function isOpenQuestionSourceReference(value:unknown):value is OpenQuestionSourceReference {
  return record(value)&&Object.keys(value).length===5&&uuid(value.domainId)&&uuid(value.courseId)&&uuid(value.sourceId)&&
    typeof value.blockId==='string'&&/^b[0-9]{4,30}$/u.test(value.blockId)&&
    typeof value.preparedVersion==='string'&&/^[a-f0-9]{64}$/u.test(value.preparedVersion);
}

function isOpenQuestionResponse(value: unknown): value is string {
  return safeText(value, openQuestionResponseMaximum);
}

function openQuestionFeedback(exercise: StoredOpenQuestionExercise|StoredPracticalCaseExercise): OpenQuestionFeedback {
  if(exercise.kind==='practical_case')return {
    support:exercise.material.referenceAnswer,mode:'authored',
    nextAction:'Compare ta démarche au corrigé et vérifie chaque critère. Aucun score n’est attribué.',
  };
  return { support: exercise.support, nextAction: openQuestionNextAction, mode: 'mock',
    ...(exercise.sourceReference?{sourceReference:exercise.sourceReference}:{}) };
}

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

function isTrueFalseAnswer(value:unknown):value is TrueFalseAnswer{
  return record(value)&&Object.keys(value).length===2&&typeof value.choice==='boolean'&&isOpenQuestionResponse(value.justification);
}
function gradeTrueFalse(exercise:StoredTrueFalseExercise,answer:TrueFalseAnswer):TrueFalseFeedback{
  const result=correctMockTrueFalse(exercise.question,answer);
  if(result.kind==='unanswered')throw invalid('Le vrai/faux exige un choix et une justification.');
  return result;
}

function isExercise(value: unknown): value is StoredRevisionExercise {
  if (!record(value) || !uuid(value.id) || !uuid(value.notionId) || !safeText(value.prompt, 4000)) return false;
  if(value.kind==='true_false'){
    if(Object.keys(value).length!==6)return false;
    const question=verifyStoredTrueFalse(value.question,value.request);
    return !!question&&question.prompt.target.notionId===value.notionId&&question.prompt.assertion===value.prompt;
  }
  if(value.kind==='practical_case'){
    const material=readPracticalCaseMaterial(value.material);
    return Object.keys(value).length===5&&!!material&&value.prompt===material.instruction&&
      JSON.stringify(material)===JSON.stringify(value.material);
  }
  if (value.kind === 'flashcard')
    return Object.hasOwn(value,'generation')
      ? Object.keys(value).length === 7 && value.generation === 'model' && safeText(value.prompt, flashcardLimits.question) &&
        safeText(value.answer, flashcardLimits.answer) && safeText(value.savedAnswer, 50000) && questionWithholdsSupport(value.prompt as string, value.savedAnswer as string)
      : Object.keys(value).length === 5 && safeText(value.answer, 50000);
  if (value.kind === 'open_question') {
    // generation:'model' marks a question written by the real model; it adds one key to each stored shape.
    const short=Object.hasOwn(value,'answerStyle');
    if(short&&(value.answerStyle!=='short'||value.generation!=='model'))return false;
    const extra=(Object.hasOwn(value,'generation')?1:0)+(short?1:0);
    if(Object.hasOwn(value,'generation')&&value.generation!=='model')return false;
    return (Object.hasOwn(value,'explicitSourcePick')?Object.keys(value).length===8+extra&&value.explicitSourcePick===true&&isOpenQuestionSourceReference(value.sourceReference):
      Object.hasOwn(value,'sourceReference')?Object.keys(value).length===7+extra&&isOpenQuestionSourceReference(value.sourceReference):Object.keys(value).length===6+extra) &&
      safeText(value.prompt, openQuestionLimits.promptChars) &&
      safeText(value.reviewReason, 500) && isOpenQuestionText(value.support, openQuestionLimits.supportChars) &&
      promptWithholdsSupport(value.prompt as string, value.support);
  }
  if (value.kind === 'quiz_single_choice') {
    if (Object.keys(value).length !== (Object.hasOwn(value, 'generation') ? 7 : 6) || !record(value.request) || !record(value.question) ||
      (Object.hasOwn(value, 'generation') && value.generation !== 'model')) return false;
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
  if(value.kind==='true_false')
    return Object.keys(value).length===6&&isTrueFalseAnswer(value.answer)&&typeof value.correct==='boolean';
  if (value.kind === 'ordered_steps')
    return Object.keys(value).length === 6 && Array.isArray(value.orderedStepIds) &&
      value.orderedStepIds.length >= orderedStepsLimits.minimum && value.orderedStepIds.length <= orderedStepsLimits.maximum && value.orderedStepIds.every(uuid) &&
      new Set(value.orderedStepIds).size === value.orderedStepIds.length && typeof value.correct === 'boolean';
  if (value.kind === 'quiz_single_choice')
    return Object.keys(value).length === 6 && safeText(value.selectedChoiceId, 256) &&
      typeof value.correct === 'boolean';
  if (value.kind === 'open_question'||value.kind==='practical_case')
    return Object.keys(value).length === (Object.hasOwn(value,'aiVerdict') ? 7 : 6) && isOpenQuestionResponse(value.responseText) && value.outcome === 'submitted' &&
      (!Object.hasOwn(value,'aiVerdict') || value.aiVerdict === 'complete' || value.aiVerdict === 'partial' || value.aiVerdict === 'incorrect');
  return Object.keys(value).length === 4 &&
    (value.selfAssessment === 'remembered' || value.selfAssessment === 'hesitated' || value.selfAssessment === 'missed');
}

/** E14-US06: what ends a survival session: a missed card, or a wrong order, quiz choice or true/false answer. */
export function survivalFailure(attempt: RevisionAttempt) {
  if (!('kind' in attempt)) return attempt.selfAssessment === 'missed';
  return (attempt.kind === 'ordered_steps' || attempt.kind === 'quiz_single_choice' || attempt.kind === 'true_false') && !attempt.correct;
}

function isStoredSession(value: unknown, completed: boolean): value is StoredSession {
  if (!record(value) || !uuid(value.id) || !isCourse(value.course) ||
    !Array.isArray(value.notions) || !value.notions.every(isNotion) ||
    !Array.isArray(value.exercises) || !value.exercises.every(isExercise) ||
    !Array.isArray(value.attempts) || !value.attempts.every(isAttempt)) return false;
  const courseId = value.course.id;
  const notions: RevisionNotion[] = value.notions;
  const exercises: StoredRevisionExercise[] = value.exercises;
  const attempts: RevisionAttempt[] = value.attempts;
  const attemptsMatch = attempts.every((attempt, index) => {
    const exercise = exercises[index];
    if (!exercise || attempt.exerciseId !== exercise.id) return false;
    if (exercise.kind === 'flashcard') return !('kind' in attempt);
    if(exercise.kind==='true_false')return 'kind' in attempt&&attempt.kind==='true_false'&&attempt.correct===gradeTrueFalse(exercise,attempt.answer).correct;
    if (exercise.kind === 'open_question'||exercise.kind==='practical_case') return 'kind' in attempt && attempt.kind === exercise.kind;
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
    exercises.some(exercise => !notions.some(notion => notion.id === exercise.notionId) ||
      (exercise.kind==='open_question'&&exercise.sourceReference!==undefined&&exercise.sourceReference.courseId!==courseId)) ||
    value.exerciseCount !== exercises.length || !Number.isSafeInteger(value.nextExerciseIndex) ||
    Number(value.nextExerciseIndex) < 0 || Number(value.nextExerciseIndex) > exercises.length ||
    new Set(attempts.map(attempt => attempt.id)).size !== attempts.length ||
    new Set(attempts.map(attempt => attempt.exerciseId)).size !== attempts.length ||
    !attemptsMatch ||
    attempts.length !== value.nextExerciseIndex || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 ||
    typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) ||
    (value.formatPreference !== undefined && !formatPreferences.includes(value.formatPreference)) ||
    (value.survival !== undefined && value.survival !== true) ||
    !exercisesMatchFormat(exercises, (value.formatPreference ?? 'flashcard') as RevisionFormatPreference, notions.map(notion=>notion.id))) return false;
  if (completed) {
    // A survival session may end before its last exercise, right after a failed attempt.
    const endedBySurvival = value.survival === true && attempts.length > 0 && survivalFailure(attempts.at(-1)!);
    return value.status === 'completed' && (value.nextExerciseIndex === exercises.length || endedBySurvival) &&
      typeof value.completedAt === 'string' && Number.isFinite(Date.parse(value.completedAt));
  }
  return ((value.status === 'preparation' && value.nextExerciseIndex === 0 && attempts.length === 0) ||
    ((value.status === 'active' || value.status === 'paused') && Number(value.nextExerciseIndex) < exercises.length &&
      !(value.survival === true && attempts.length > 0 && survivalFailure(attempts.at(-1)!)))) &&
    value.completedAt === undefined;
}

/** Adaptive accepts local formats and a bounded mix of distinct simulated exercises. */
function exercisesMatchFormat(exercises: readonly StoredRevisionExercise[], formatPreference: RevisionFormatPreference, notionIds: readonly string[]) {
  if (formatPreference === 'adaptive') {
    const kinds=exercises.map(exercise=>exercise.kind)
      .filter(kind=>kind!=='flashcard'&&kind!=='ordered_steps'&&kind!=='practical_case');
    return kinds.length<=maxAdaptiveGenerated;
  }
  if (formatPreference==='practical_case')
    return exercises.length===notionIds.length&&exercises.every((exercise,index)=>exercise.kind==='practical_case'&&exercise.notionId===notionIds[index]);
  if (formatPreference==='open_question')
    return exercises.length<=maxOpenQuestionNotions&&exercises.length===notionIds.length&&exercises.every((exercise,index)=>
      exercise.kind==='open_question'&&exercise.notionId===notionIds[index]&&(exercises.length===1||!exercise.explicitSourcePick));
  if (formatPreference==='true_false' && exercises.length !== 1) return false;
  return exercises.every(exercise => exercise.kind === formatPreference);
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
    material.exercises.some(exercise => !notionIds.includes(exercise.notionId) ||
      (exercise.kind==='open_question'&&exercise.sourceReference!==undefined&&exercise.sourceReference.courseId!==courseId)) ||
    !exercisesMatchFormat(material.exercises, formatPreference, notionIds))
    throw new Error('La frontière de validation a renvoyé un matériel de révision invalide.');
  return material as RevisionMaterial;
}

function publicExercise(exercise: StoredRevisionExercise): RevisionExercise {
  if (exercise.kind === 'flashcard') return structuredClone(exercise);
  if(exercise.kind==='true_false'){
    const {sourceId,blockId}=exercise.question.prompt.passage;
    return {id:exercise.id,notionId:exercise.notionId,kind:exercise.kind,prompt:exercise.prompt,passage:{sourceId,blockId},
      ...(exercise.question.generation==='model'?{generation:'model' as const}:{})};
  }
  if(exercise.kind==='practical_case')return {id:exercise.id,notionId:exercise.notionId,kind:exercise.kind,prompt:exercise.prompt,...practicalCasePrompt(exercise.material)};
  if (exercise.kind === 'open_question') {
    // Explicit allow-list: the stored support must never reach a pre-answer DTO.
    return { kind: 'open_question', id: exercise.id, notionId: exercise.notionId,
      prompt: exercise.prompt, reviewReason: exercise.reviewReason, ...(exercise.generation === 'model' ? { generation: 'model' as const } : {}),
      ...(exercise.answerStyle === 'short' ? { answerStyle: 'short' as const } : {}) };
  }
  if (exercise.kind === 'quiz_single_choice') {
    const safePrompt = createRevisionQuizPromptV1(exercise.question, exercise.request);
    return {
      id: exercise.id,
      notionId: exercise.notionId,
      kind: 'quiz_single_choice',
      prompt: exercise.prompt,
      choices: safePrompt.choices.map(choice => ({ id: choice.choiceId, text: choice.text })),
      ...(exercise.generation === 'model' ? { generation: 'model' as const } : {}),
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
      if (!record(input) || Object.keys(input).some(key => !['sessionId', 'courseId', 'notionIds', 'formatPreference', 'quizPick', 'openQuestionPick', 'openQuestionStyle', 'survival'].includes(key)) ||
        (input.sessionId !== undefined && !uuid(input.sessionId)) ||
        !uuid(input.courseId) || !Array.isArray(input.notionIds) || !input.notionIds.length || input.notionIds.length > maxNotionsPerSession ||
        !input.notionIds.every(uuid) || new Set(input.notionIds).size !== input.notionIds.length ||
        (input.formatPreference !== undefined && !formatPreferences.includes(input.formatPreference)))
        throw invalid('Un cours connu et une liste de notions connues et distinctes sont nécessaires.');
      const courseId = input.courseId;
      const notionIds = [...input.notionIds];
      const sessionId = typeof input.sessionId === 'string' ? input.sessionId : randomUUID();
      // Requests predating format selection omitted this field and must keep their flashcard-only behavior.
      const formatPreference = (input.formatPreference ?? 'flashcard') as RevisionFormatPreference;
      if (formatPreference === 'open_question' && (notionIds.length > maxOpenQuestionNotions || input.quizPick !== undefined))
        throw invalid('Choisis jusqu’à '+maxOpenQuestionNotions+' notions, sans passage QCM.');
      if(formatPreference==='true_false'&&(notionIds.length!==1||input.quizPick!==undefined))
        throw invalid('Le vrai/faux simulé porte sur une seule notion enregistrée.');
      const rawPick = input.quizPick;
      let quizPick: RevisionQuizPick | undefined;
      if (formatPreference === 'quiz_single_choice') {
        // Without a chosen passage, the server picks the material of each notion itself.
        if (notionIds.length > maxQuizNotions || (rawPick !== undefined && (notionIds.length !== 1 || !record(rawPick) || Object.keys(rawPick).length !== 2 ||
          !uuid(rawPick.sourceId) || typeof rawPick.blockId !== 'string' || !/^b[0-9]{4,30}$/u.test(rawPick.blockId))))
          throw invalid('Choisis jusqu’à '+maxQuizNotions+' notions pour le QCM, ou une seule notion et un passage.');
        if (record(rawPick)) quizPick = { sourceId: rawPick.sourceId as string, blockId: rawPick.blockId as string };
      } else if (rawPick !== undefined) throw invalid('Un passage peut être sélectionné uniquement pour le QCM.');
      if(input.openQuestionStyle!==undefined&&(input.openQuestionStyle!=='short'||formatPreference!=='open_question'))
        throw invalid('Le style « réponse courte » concerne uniquement les questions ouvertes.');
      const openQuestionStyle=input.openQuestionStyle==='short'?'short' as const:undefined;
      if(input.survival!==undefined&&(input.survival!==true||formatPreference==='open_question'||formatPreference==='practical_case'))
        throw invalid('Le mode survie demande des exercices corrigés : choisis un format autre que les réponses rédigées (en adaptatif, elles ne l’arrêtent pas).');
      const survival=input.survival===true;
      const rawOpenPick=input.openQuestionPick;
      let openQuestionPick:RevisionQuizPick|undefined;
      if(rawOpenPick!==undefined){
        if(formatPreference!=='open_question'||notionIds.length!==1||!record(rawOpenPick)||Object.keys(rawOpenPick).length!==2||
          !uuid(rawOpenPick.sourceId)||typeof rawOpenPick.blockId!=='string'||!/^b[0-9]{4,30}$/u.test(rawOpenPick.blockId))
          throw invalid('Choisis un passage cité pour la question ouverte.');
        openQuestionPick={sourceId:rawOpenPick.sourceId,blockId:rawOpenPick.blockId};
      }
      const matchesOpenPick=(exercise:StoredRevisionExercise|undefined)=>{
        if(exercise?.kind==='open_question'&&exercise.answerStyle!==openQuestionStyle)return false;
        if(!openQuestionPick)return !(exercise?.kind==='open_question'&&exercise.explicitSourcePick);
        return exercise?.kind==='open_question'&&exercise.explicitSourcePick===true&&
          exercise.sourceReference?.sourceId===openQuestionPick.sourceId&&exercise.sourceReference.blockId===openQuestionPick.blockId;
      };
      const matchesPick = (session: StoredSession) => {
        const exercise = session.exercises[0];
        if(formatPreference==='open_question')return session.exercises.every(matchesOpenPick);
        if (!quizPick) return true;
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
            : existing.formatPreference !== formatPreference) || (existing.survival === true) !== survival)
          throw new ApiError(409, 'SESSION_ID_MISMATCH', 'Cet identifiant de session a déjà servi pour une autre sélection.');
        return publicSession(existing);
      }
      const material = validateMaterial(
        await materialBoundary.validateSelection(courseId, [...notionIds], formatPreference, quizPick, openQuestionPick, openQuestionStyle),
        courseId, notionIds, formatPreference,
      );
      if (quizPick) {
        const exercise = material.exercises[0];
        if (material.exercises.length !== 1 || exercise?.kind !== 'quiz_single_choice' ||
          exercise.request.support.length !== 1 || exercise.request.support[0]?.sourceId !== quizPick.sourceId ||
          exercise.request.support[0]?.blocks.length !== 1 || exercise.request.support[0]?.blocks[0]?.blockId !== quizPick.blockId)
          throw new Error('Le support QCM renvoyé ne correspond pas à la sélection.');
      }
      if (formatPreference === 'open_question' &&
        !material.exercises.every(matchesOpenPick))
        throw new Error('La question ouverte renvoyée ne correspond pas à la sélection.');
      return await write(snapshot => {
        const replay = [...snapshot.openSessions, ...snapshot.completedSessions].find(session => session.id === sessionId);
        if (replay) {
          if (replay.course.id !== courseId || replay.notions.length !== notionIds.length ||
            replay.notions.some((notion, index) => notion.id !== notionIds[index]) || !matchesPick(replay) ||
            (replay.formatPreference === undefined
              ? input.formatPreference !== undefined && input.formatPreference !== 'flashcard'
              : replay.formatPreference !== formatPreference) || (replay.survival === true) !== survival)
            throw new ApiError(409, 'SESSION_ID_MISMATCH', 'Cet identifiant de session a déjà servi pour une autre sélection.');
          return { value: publicSession(replay), changed: false };
        }
        const now = clock().toISOString();
        const session: StoredSession = {
          id: sessionId, course: structuredClone(material.course), notions: structuredClone(material.notions),
          exercises: structuredClone(material.exercises), status: 'preparation', exerciseCount: material.exercises.length,
          nextExerciseIndex: 0, attempts: [], revision: 1, createdAt: now, updatedAt: now, formatPreference,
          ...(survival ? { survival: true as const } : {}),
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

    async assertWrittenExerciseForOcr(sessionId:string,exerciseId:string,revision:number) {
      const expected=expectedRevision(revision);
      const {session}=findOpen(await read(),sessionId);
      if(session.revision!==expected)throw stale();
      const exercise=session.exercises[session.nextExerciseIndex];
      if(session.status!=='active'||(exercise?.kind!=='open_question'&&exercise?.kind!=='practical_case')||exercise.id!==exerciseId)
        throw new ApiError(409,'VISUAL_OCR_QUESTION_CHANGED','L’exercice à réponse écrite n’est plus actif.');
    },

    /** The saved written answer of an open question or practical case, with its question and saved reference. */
    async readSubmittedWrittenAnswer(sessionId:string,attemptId:string) {
      const snapshot=await read();
      const session=[...snapshot.openSessions,...snapshot.completedSessions].find(item=>uuid(sessionId)&&item.id===sessionId);
      const attempt=session?.attempts.find(item=>uuid(attemptId)&&item.id===attemptId);
      const exercise=session?.exercises.find(item=>item.id===attempt?.exerciseId);
      if(!attempt||!('kind' in attempt)||(attempt.kind!=='open_question'&&attempt.kind!=='practical_case')||exercise?.kind!==attempt.kind)
        throw new ApiError(404,'ANSWER_FEEDBACK_ATTEMPT_NOT_FOUND','Aucune réponse rédigée n’a été enregistrée pour cet exercice.');
      const clip=(text:string,max:number)=>{const cut=text.slice(0,max);return /[\uD800-\uDBFF]$/u.test(cut)?cut.slice(0,-1):cut;};
      return exercise.kind==='practical_case'
        ? {question:clip([exercise.prompt,exercise.material.context,'Critères attendus :',...exercise.material.criteria.map(criterion=>'- '+criterion)].join('\n'),4_000),
          reference:clip(exercise.material.referenceAnswer,16_000),answer:attempt.responseText}
        : {question:exercise.prompt,reference:clip(exercise.support,16_000),answer:attempt.responseText,
          ...(exercise.answerStyle==='short'?{style:'short' as const}:{})};
    },

    /**
     * Keeps the AI's verdict on a written answer, so that it counts in the mastery and the planning. The first verdict
     * stands. The session revision does not move: the learner may be answering the next question at the same moment.
     */
    /** Keeps the first verdict of a written answer; says whether the one given is the one that counts. */
    async recordAiVerdict(sessionId:string,attemptId:string,verdict:AiVerdict):Promise<boolean> {
      return await write<boolean>(snapshot=>{
        const attempt=[...snapshot.openSessions,...snapshot.completedSessions].find(item=>item.id===sessionId)
          ?.attempts.find(item=>item.id===attemptId);
        if(!attempt||!('kind' in attempt)||(attempt.kind!=='open_question'&&attempt.kind!=='practical_case'))
          return {value:false,changed:false};
        if(attempt.aiVerdict)return {value:attempt.aiVerdict===verdict,changed:false};
        attempt.aiVerdict=verdict;
        return {value:true,changed:true};
      });
    },

    async readSubmittedCaseForVisualFeedback(sessionId:string,attemptId:string):Promise<VisualCorrectionInput> {
      const snapshot=await read();
      const session=[...snapshot.openSessions,...snapshot.completedSessions]
        .find(item=>uuid(sessionId)&&item.id===sessionId);
      const attempt=session?.attempts.find(item=>uuid(attemptId)&&item.id===attemptId);
      const exercise=session?.exercises.find(item=>item.id===attempt?.exerciseId);
      if(!attempt||!('kind' in attempt)||attempt.kind!=='practical_case'||exercise?.kind!=='practical_case')
        throw new ApiError(404,'VISUAL_FEEDBACK_ATTEMPT_NOT_FOUND','Aucune réponse à un cas pratique n’a été enregistrée pour cet exercice.');
      return {schemaVersion:1,exerciseId:exercise.id,verifiedTranscription:attempt.responseText,
        criteria:exercise.material.criteria.map((description,index)=>({id:'criterion-'+(index+1),description}))};
    },

    async listOpen() {
      return (await read()).openSessions.map(publicSession);
    },

    async listCompleted() {
      return (await read()).completedSessions.map(publicSession);
    },

    /** Read-only evidence for planning: self-assessed cards and answers checked by the real AI. */
    async listPlanningEvidence() {
      const snapshot = await read();
      return collectPlanningEvidence([...snapshot.openSessions, ...snapshot.completedSessions]);
    },

    async courseActivityHistory(courseId:string){
      const snapshot=await read();
      const completed=snapshot.completedSessions.filter(session=>session.course.id===courseId);
      const matching=[...snapshot.openSessions.filter(session=>session.course.id===courseId),...completed];
      return {
        exercises:matching.flatMap(session=>collectSessionHistory(session).entries)
          .map(({attemptId,notionId,format,submittedAt})=>({attemptId,notionId,format,submittedAt})),
        completed:completed.flatMap(({id,completedAt})=>completedAt?[{id,completedAt}]:[]),
      };
    },

    /**
     * Read-only assessment evidence for a single verified notion. No prompts, answers, scores or material are returned.
     * Notion IDs are unique across the library, so the history follows a notion moved to another course (E1-US07).
     */
    async notionAssessmentHistory(notionId:string) {
      const snapshot=await read();
      const items=[...snapshot.openSessions,...snapshot.completedSessions]
        .filter(session=>session.notions.some(notion=>notion.id===notionId))
        .flatMap(session=>collectSessionHistory(session).entries
          .filter(entry=>entry.notionId===notionId&&Number.isFinite(Date.parse(entry.submittedAt)))
          .map(entry=>({attemptId:entry.attemptId,format:entry.format,submittedAt:entry.submittedAt,...assessed(entry)})))
        .sort((a,b)=>Date.parse(b.submittedAt)-Date.parse(a.submittedAt)||a.attemptId.localeCompare(b.attemptId));
      return {total:items.length,items:items.slice(0,20)};
    },

    /** Every recorded attempt with its assessment mode, for the mastery model (E10). No prompts or answers. */
    async listAssessmentEntries(): Promise<AssessmentEntry[]> {
      return assessmentEntries(await read());
    },

    /** Recall rows and assessment entries taken from one snapshot, so both always agree. */
    async learningSnapshot() {
      const snapshot=await read();
      return {planning:collectPlanningEvidence([...snapshot.openSessions,...snapshot.completedSessions]),assessments:assessmentEntries(snapshot)};
    },

    async history(sessionId: string): Promise<RevisionSessionHistory> {
      if (!uuid(sessionId)) throw missing();
      const snapshot = await read();
      const session = [...snapshot.openSessions, ...snapshot.completedSessions].find(candidate => candidate.id === sessionId);
      if (!session) throw missing();
      return collectSessionHistory(session,true);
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
        !['submissionId', 'exerciseId', 'selfAssessment', 'orderedStepIds', 'selectedChoiceId', 'responseText', 'trueFalseAnswer', 'expectedRevision'].includes(key)) ||
        !uuid(input.submissionId) || !uuid(input.exerciseId))
        throw invalid('La soumission de révision est invalide.');
      // A written answer is never combined with another answer shape: reject the ambiguity before any lookup.
      if (input.responseText !== undefined && (typeof input.responseText !== 'string' ||
        input.selfAssessment !== undefined || input.orderedStepIds !== undefined || input.selectedChoiceId !== undefined))
        throw invalid('Une réponse rédigée ne peut pas être combinée à une autre forme de réponse.');
      if(input.trueFalseAnswer!==undefined&&(!isTrueFalseAnswer(input.trueFalseAnswer)||
        ['responseText','selfAssessment','orderedStepIds','selectedChoiceId'].some(key=>input[key]!==undefined)))
        throw invalid('Le vrai/faux exige un choix et une justification sans autre réponse.');
      const trueFalseAnswer=isTrueFalseAnswer(input.trueFalseAnswer)?input.trueFalseAnswer:undefined;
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
          const isTrueFalseReplay='kind' in existing&&existing.kind==='true_false';
          const replayMatches = existing.exerciseId === exerciseId && (isTrueFalseReplay
            ? trueFalseAnswer!==undefined&&existing.answer.choice===trueFalseAnswer.choice&&existing.answer.justification===trueFalseAnswer.justification
            : trueFalseAnswer===undefined&&(
            ('kind' in existing && (existing.kind === 'open_question'||existing.kind==='practical_case')
              ? existing.responseText === input.responseText
              : input.responseText === undefined) &&
            ('kind' in existing
              ? (existing.kind === 'open_question'||existing.kind==='practical_case') ? true
              : existing.kind==='true_false'?false
              : existing.kind === 'ordered_steps'
                ? replayOrder !== null && input.selfAssessment === undefined && input.selectedChoiceId === undefined &&
                  existing.orderedStepIds.length === replayOrder.length &&
                  existing.orderedStepIds.every((id, index) => id === replayOrder[index])
                : typeof input.selectedChoiceId === 'string' && input.selfAssessment === undefined &&
                  input.orderedStepIds === undefined && existing.selectedChoiceId === input.selectedChoiceId
              : input.orderedStepIds === undefined && input.selectedChoiceId === undefined &&
                existing.selfAssessment === input.selfAssessment)));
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
              ...(knownExercise.kind==='true_false'&&trueFalseAnswer?{trueFalseFeedback:gradeTrueFalse(knownExercise,trueFalseAnswer)}:{}),
              ...((knownExercise.kind === 'open_question'||knownExercise.kind==='practical_case') ? { openQuestionFeedback: openQuestionFeedback(knownExercise) } : {}),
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
        if (exercise.kind !== 'open_question' && exercise.kind!=='practical_case' && input.responseText !== undefined)
          throw invalid('Cet exercice n’attend pas de réponse rédigée.');
        if(exercise.kind!=='true_false'&&trueFalseAnswer)throw invalid('Cet exercice n’attend pas de réponse vrai/faux.');
        if(exercise.kind==='true_false'){
          if(!trueFalseAnswer)throw invalid('Choisis vrai ou faux et justifie ta réponse.');
        }else if (exercise.kind === 'open_question'||exercise.kind==='practical_case') {
          if (!isOpenQuestionResponse(input.responseText))
            throw invalid(`Cet exercice attend une réponse rédigée non vide de ${openQuestionResponseMaximum} caractères au plus.`);
        } else if (exercise.kind === 'flashcard') {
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
        const trueFalseFeedback=exercise.kind==='true_false'&&trueFalseAnswer?gradeTrueFalse(exercise,trueFalseAnswer):undefined;
        const attempt: RevisionAttempt = exercise.kind==='true_false' ? {
          id:submissionId,exerciseId,kind:'true_false',answer:trueFalseAnswer!,correct:trueFalseFeedback!.correct,submittedAt,
        } : (exercise.kind === 'open_question'||exercise.kind==='practical_case') ? {
          id: submissionId, exerciseId, kind: exercise.kind, responseText: input.responseText as string,
          outcome: 'submitted', submittedAt,
        } : exercise.kind === 'flashcard' ? {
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
        if (session.nextExerciseIndex === session.exercises.length || (session.survival === true && survivalFailure(attempt))) {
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
            ...(trueFalseFeedback?{trueFalseFeedback}:{}),
            ...((exercise.kind === 'open_question'||exercise.kind==='practical_case') ? { openQuestionFeedback: openQuestionFeedback(exercise) } : {}),
            replayed: false },
          changed: true,
        };
      });
    },
  };
}

export type RevisionSessionStore = Awaited<ReturnType<typeof makeRevisionSessionStore>>;
