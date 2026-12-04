import type { Course,TargetLevel } from '../domains/course-model';
import type { ReviewPlan,ReviewReason } from './model';

export type ExamReviewRequest={domainId:string;courseId:string;examDate:string;expectedLevel:string};
export type ExamCourse=Pick<Course,'id'|'domainId'|'level'>;
export type ExamReviewResult=
  | {status:'ready';plans:ReviewPlan[]}
  | {status:'invalid_date'|'invalid_scope';plans:[]}
  | {status:'level_mismatch';plans:[];actualLevel:TargetLevel};

const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const levels={beginner:true,intermediate:true,advanced:true,expert:true} satisfies Record<TargetLevel,true>;
const validLevel=(value:string):value is TargetLevel=>Object.hasOwn(levels,value);
const reasonPriority:Record<ReviewReason,number>={echeance:0,objectif:1,entretien:2};
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;

export function isExamDate(value:string):boolean{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01')return false;
  const time=Date.parse(value+'T00:00:00.000Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}

/** Project existing calendar entries only. Dates are compared as calendar days,
 * including the exam day; there is no clock, generation, mastery or writes.
 * Sort earliest existing due date first (thus overdue first), then explicit
 * deadline, personal objective, maintenance, and lexicographic stable plan ID. */
export function buildExamReviewPlan(
  input:ExamReviewRequest,
  course:ExamCourse|null|undefined,
  plans:readonly ReviewPlan[],
):ExamReviewResult{
  if(!isExamDate(input.examDate))return {status:'invalid_date',plans:[]};
  if(!course||!idPattern.test(input.domainId)||!idPattern.test(input.courseId)||
    course.domainId!==input.domainId||course.id!==input.courseId||!validLevel(course.level)||!validLevel(input.expectedLevel))
    return {status:'invalid_scope',plans:[]};
  if(course.level!==input.expectedLevel)return {status:'level_mismatch',actualLevel:course.level,plans:[]};

  return {status:'ready',plans:plans.filter(plan=>plan.available===true&&
    plan.target.domainId===input.domainId&&plan.target.courseId===input.courseId&&
    isExamDate(plan.dueDate)&&plan.dueDate<=input.examDate)
    .sort((a,b)=>compare(a.dueDate,b.dueDate)||reasonPriority[a.reason]-reasonPriority[b.reason]||compare(a.id,b.id))};
}
