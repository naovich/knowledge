import type { CourseLevel } from './courses.ts';
import type { collectPlanningEvidence } from './revision-sessions.ts';

type Recall = ReturnType<typeof collectPlanningEvidence>[number];
type Scope = {courseId:string;notionId:string;targetLevel:CourseLevel};
const maxHistory=10;

/**
 * Only attested, self-reported flashcard recall is observable today. It is an
 * activity signal, never an externally validated mastery measure.
 */
export function buildLearningEvidence(scope:Scope,records:readonly Recall[]) {
  const relevant=records.filter(row=>row.courseId===scope.courseId&&row.notionId===scope.notionId&&Number.isFinite(Date.parse(row.occurredAt)));
  const recent=[...relevant].sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)).slice(0,maxHistory);
  return {
    ...scope,
    mastery: {state: relevant.length?'limited-evidence':'no-confirmed-assessment', score:null},
    recall: {
      nature:'self-assessed-flashcard' as const,
      total:relevant.length,
      recent:recent.map(({occurredAt,outcome})=>({occurredAt,outcome})),
    },
  };
}
