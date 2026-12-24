import type { CourseLevel } from './courses.ts';
import { type AssessmentEntry, computeNotionMastery } from './mastery.ts';
import type { ReadingMark } from './reading-marks.ts';
import type { collectPlanningEvidence } from './revision-sessions.ts';

type Recall = ReturnType<typeof collectPlanningEvidence>[number];
type Scope = {courseId:string;notionId:string;targetLevel:CourseLevel};
const maxHistory=10;
const unread:ReadingMark={nature:'learner-declared',status:'not-marked',revision:0,since:null,history:{total:0,recent:[]}};

/**
 * Learning statuses of one notion. Self-reported flashcard recall is still listed
 * separately as such. Mastery follows the model v1 validated by the product owner
 * (mastery.ts): simulated exercises never count, a self-assessed flashcard weighs
 * half, and the explicit read mark only sets the "read" marker. As validated, a
 * "remembered" flashcard is enough for the "understood" marker; "verified" means
 * that marker is set, not that a system checked the answer.
 */
export function buildLearningEvidence(scope:Scope,records:readonly Recall[],reading:ReadingMark=unread,assessments:readonly AssessmentEntry[]=[]) {
  // Notion IDs are unique: evidence follows a notion moved to another course (E1-US07).
  // Only the learner's own flashcard declarations are listed here; answers checked by the AI are in the mastery history.
  const relevant=records.filter(row=>row.selfAssessed&&row.notionId===scope.notionId&&Number.isFinite(Date.parse(row.occurredAt)));
  const recent=[...relevant].sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)).slice(0,maxHistory);
  const mastery=computeNotionMastery(assessments.filter(entry=>entry.notionId===scope.notionId),reading.status==='read');
  return {
    ...scope,
    mastery,
    recall: {
      nature:'self-assessed-flashcard' as const,
      total:relevant.length,
      recent:recent.map(({occurredAt,outcome})=>({occurredAt,outcome})),
    },
    reading,
    comprehension: {status:mastery.markers.understood?'verified' as const:'no-verified-signal' as const},
    application: {status:mastery.markers.applied?'verified' as const:'no-verified-signal' as const},
  };
}
