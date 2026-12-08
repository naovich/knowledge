import type {
  PlanningCourse,
  PlanningSuggestion,
  RevisionPlanningDashboard,
} from './revision-planning-api.ts';

export const EXAM_PLAN_MIN_NOTIONS = 3;
export const EXAM_PLAN_MAX_NOTIONS = 8;

export type ExamSelectionReasonKind =
  | 'due-before-exam'
  | 'recently-missed'
  | 'hesitated'
  | 'priority-reminder'
  | 'never-evaluated';

export type ExamSelectionReason = {
  kind: ExamSelectionReasonKind;
  label: string;
};

export type ExamPlanItem = {
  notion: { id: string; title: string };
  dueOn: string;
  priority: PlanningSuggestion['priority'];
  timing: PlanningSuggestion['timing'];
  reasons: ExamSelectionReason[];
  planningReasonLabel: string;
  result?: PlanningSuggestion['result'];
};

export type ExamRevisionPlan = {
  course: {
    id: string;
    name: string;
    domainName: string;
  };
  referenceDate: string;
  examDate: string;
  items: ExamPlanItem[];
  eligibleBeforeExamCount: number;
  notSelectedBeforeExamCount: number;
  afterExamCount: number;
  meetsRecommendedMinimum: boolean;
  masteryDisclaimer: string;
  scopeNote: string;
  externalSuggestionsStatus: 'unavailable';
};

export type ExamDateValidationErrorCode =
  | 'missing-date'
  | 'invalid-date'
  | 'past-date';

export type ExamRevisionPlanErrorCode =
  | 'missing-course'
  | 'course-not-found'
  | ExamDateValidationErrorCode;

export type ExamDateValidationResult =
  | { ok: true; examDate: string }
  | { ok: false; code: ExamDateValidationErrorCode; message: string };

export type ExamRevisionPlanResult =
  | { ok: true; plan: ExamRevisionPlan }
  | { ok: false; code: ExamRevisionPlanErrorCode; message: string };

const ISO_CIVIL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates that a string is a real ISO 8601 civil date (`YYYY-MM-DD`).
 */
export function isValidIsoCivilDate(value: string): boolean {
  if (!ISO_CIVIL_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

/**
 * Validates an explicit exam date as today or a future ISO civil date relative to `referenceDate`.
 */
export function validateExamDate(
  examDate: string,
  referenceDate: string,
): ExamDateValidationResult {
  const trimmed = examDate.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'missing-date',
      message: 'Choisis une date d’examen.',
    };
  }
  if (!isValidIsoCivilDate(trimmed)) {
    return {
      ok: false,
      code: 'invalid-date',
      message: 'Indique une date d’examen valide au format AAAA-MM-JJ.',
    };
  }
  if (isValidIsoCivilDate(referenceDate) && trimmed < referenceDate) {
    return {
      ok: false,
      code: 'past-date',
      message: 'La date d’examen doit être aujourd’hui ou une date future.',
    };
  }
  return { ok: true, examDate: trimmed };
}

function isAttestedMissed(suggestion: PlanningSuggestion): boolean {
  return suggestion.result?.outcome === 'missed';
}

function isRecentlyMissed(suggestion: PlanningSuggestion): boolean {
  return isAttestedMissed(suggestion) || suggestion.reason.kind === 'reminder-needed';
}

function isNeverEvaluated(suggestion: PlanningSuggestion): boolean {
  return suggestion.reason.kind === 'new-notion' && !suggestion.result;
}

function buildSelectionReasons(
  suggestion: PlanningSuggestion,
  referenceDate: string,
): ExamSelectionReason[] {
  const reasons: ExamSelectionReason[] = [];

  if (isAttestedMissed(suggestion)) {
    reasons.push({
      kind: 'recently-missed',
      label: 'Non rappelée lors de la dernière autoévaluation',
    });
  } else if (suggestion.reason.kind === 'reminder-needed') {
    reasons.push({
      kind: 'priority-reminder',
      label: 'Rappel prioritaire signalé par le planning',
    });
  }

  if (suggestion.result?.outcome==='hesitated')
    reasons.push({kind:'hesitated',label:'Dernière autoévaluation avec hésitation'});

  reasons.push({
    kind: 'due-before-exam',
    label:
      isValidIsoCivilDate(referenceDate) && suggestion.dueOn <= referenceDate
        ? 'Échéance déjà atteinte avant l’examen'
        : 'Échéance prévue d’ici l’examen',
  });

  if (isNeverEvaluated(suggestion)) {
    reasons.push({
      kind: 'never-evaluated',
      label: 'Première échéance, sans autoévaluation de flashcard reliée',
    });
  }

  return reasons;
}

function rankSuggestion(
  a: { suggestion: PlanningSuggestion; index: number },
  b: { suggestion: PlanningSuggestion; index: number },
  referenceDate: string,
): number {
  const missedA = isAttestedMissed(a.suggestion) ? 0 : 1;
  const missedB = isAttestedMissed(b.suggestion) ? 0 : 1;
  if (missedA !== missedB) return missedA - missedB;

  const reminderA = isRecentlyMissed(a.suggestion) ? 0 : 1;
  const reminderB = isRecentlyMissed(b.suggestion) ? 0 : 1;
  if (reminderA !== reminderB) return reminderA - reminderB;

  const dueNowA =
    a.suggestion.timing === 'due' ||
    (isValidIsoCivilDate(referenceDate) && a.suggestion.dueOn <= referenceDate)
      ? 0
      : 1;
  const dueNowB =
    b.suggestion.timing === 'due' ||
    (isValidIsoCivilDate(referenceDate) && b.suggestion.dueOn <= referenceDate)
      ? 0
      : 1;
  if (dueNowA !== dueNowB) return dueNowA - dueNowB;

  const priorityA = a.suggestion.priority === 'high' ? 0 : 1;
  const priorityB = b.suggestion.priority === 'high' ? 0 : 1;
  if (priorityA !== priorityB) return priorityA - priorityB;

  const newA = isNeverEvaluated(a.suggestion) ? 0 : 1;
  const newB = isNeverEvaluated(b.suggestion) ? 0 : 1;
  if (newA !== newB) return newA - newB;

  const dateCmp = a.suggestion.dueOn.localeCompare(b.suggestion.dueOn);
  if (dateCmp !== 0) return dateCmp;

  return a.index - b.index;
}

function collectSingleCourseSuggestions(course: PlanningCourse): PlanningSuggestion[] {
  return [...course.dueSuggestions, ...course.upcomingSuggestions];
}

/**
 * Builds an isolated single-course exam revision plan (0 to 8 notions) using only attested planning data.
 */
export function buildExamRevisionPlan(
  planning: RevisionPlanningDashboard,
  courseId: string,
  examDate: string,
): ExamRevisionPlanResult {
  const trimmedCourseId = courseId.trim();
  if (!trimmedCourseId) {
    return {
      ok: false,
      code: 'missing-course',
      message: 'Choisis d’abord un cours pour préparer ton examen.',
    };
  }

  const course = planning.courses.find(item => item.id === trimmedCourseId);
  if (!course) {
    return {
      ok: false,
      code: 'course-not-found',
      message: 'Le cours sélectionné n’est plus disponible dans le planning.',
    };
  }

  const dateValidation = validateExamDate(examDate, planning.referenceDate);
  if (!dateValidation.ok) {
    return dateValidation;
  }

  const rawSuggestions = collectSingleCourseSuggestions(course);
  const indexedEligible: Array<{ suggestion: PlanningSuggestion; index: number }> = [];
  const afterExamIds = new Set<string>();

  rawSuggestions.forEach((suggestion, index) => {
    if (!isValidIsoCivilDate(suggestion.dueOn)) return;
    if (suggestion.dueOn <= dateValidation.examDate) {
      indexedEligible.push({ suggestion, index });
    } else {
      afterExamIds.add(suggestion.notion.id);
    }
  });

  indexedEligible.sort((a, b) => rankSuggestion(a, b, planning.referenceDate));

  const dedupedEligible: PlanningSuggestion[] = [];
  const seenNotionIds = new Set<string>();
  for (const entry of indexedEligible) {
    if (seenNotionIds.has(entry.suggestion.notion.id)) continue;
    seenNotionIds.add(entry.suggestion.notion.id);
    dedupedEligible.push(entry.suggestion);
  }

  let afterExamCount = 0;
  for (const notionId of afterExamIds) {
    if (!seenNotionIds.has(notionId)) afterExamCount += 1;
  }

  const selectedSuggestions = dedupedEligible.slice(0, EXAM_PLAN_MAX_NOTIONS);
  const items: ExamPlanItem[] = selectedSuggestions.map(suggestion => ({
    notion: suggestion.notion,
    dueOn: suggestion.dueOn,
    priority: suggestion.priority,
    timing: suggestion.timing,
    reasons: buildSelectionReasons(suggestion, planning.referenceDate),
    planningReasonLabel: suggestion.reason.label,
    result: suggestion.result,
  }));

  return {
    ok: true,
    plan: {
      course: {
        id: course.id,
        name: course.name,
        domainName: course.domainName,
      },
      referenceDate: planning.referenceDate,
      examDate: dateValidation.examDate,
      items,
      eligibleBeforeExamCount: dedupedEligible.length,
      notSelectedBeforeExamCount: dedupedEligible.length - items.length,
      afterExamCount,
      meetsRecommendedMinimum: items.length >= EXAM_PLAN_MIN_NOTIONS,
      masteryDisclaimer:
        'Aucun niveau de maîtrise n’est calculé ni inventé : la sélection repose uniquement sur les échéances et les autoévaluations enregistrées.',
      scopeNote:
        'Plan limité au seul cours sélectionné (domaine isolé) et aux notions déjà présentes ; aucune suggestion externe n’est disponible ni générée.',
      externalSuggestionsStatus: 'unavailable',
    },
  };
}

/**
 * Converts a non-empty single-course exam plan into the draft payload expected by `onUseSelection`.
 */
export function toExamSessionSelection(
  plan: ExamRevisionPlan,
): { courseId: string; notionIds: string[] } | null {
  if (!plan.items.length) return null;
  return {
    courseId: plan.course.id,
    notionIds: plan.items.map(item => item.notion.id),
  };
}
