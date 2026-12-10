import type { CourseLevel } from './courses.ts';
import type { ReadingMark } from './reading-marks.ts';
import type { collectPlanningEvidence } from './revision-sessions.ts';

type Recall = ReturnType<typeof collectPlanningEvidence>[number];
type Scope = {courseId:string;notionId:string;targetLevel:CourseLevel};
const maxHistory=10;
const unread:ReadingMark={nature:'learner-declared',status:'not-marked',revision:0,since:null,history:{total:0,recent:[]}};

/**
 * Only attested, self-reported flashcard recall and the learner's explicit
 * "read" mark are observable today. Neither is an externally validated
 * measure: the read mark never feeds recall, comprehension, application or
 * mastery, and no score is produced.
 */
export function buildLearningEvidence(scope:Scope,records:readonly Recall[],reading:ReadingMark=unread) {
  // Notion IDs are unique: recall evidence follows a notion moved to another course (E1-US07).
  const relevant=records.filter(row=>row.notionId===scope.notionId&&Number.isFinite(Date.parse(row.occurredAt)));
  const recent=[...relevant].sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)).slice(0,maxHistory);
  return {
    ...scope,
    mastery: {state: relevant.length?'limited-evidence':'no-confirmed-assessment', score:null},
    recall: {
      nature:'self-assessed-flashcard' as const,
      total:relevant.length,
      recent:recent.map(({occurredAt,outcome})=>({occurredAt,outcome})),
    },
    reading,
    // No verified source exists yet for these statuses; they are reported as such, never inferred.
    comprehension: {status:'no-verified-signal' as const},
    application: {status:'no-verified-signal' as const},
  };
}
