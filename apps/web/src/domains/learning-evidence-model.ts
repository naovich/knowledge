import {domainRequest} from './domain-model.ts';
import type {NotionIdentity} from './notion-links-model.ts';

export type ReadingMarkEvent={kind:'marked-read'|'unmarked-read';at:string};
export type ReadingMark={
  nature:'learner-declared';status:'read'|'not-marked';revision:number;since:string|null;
  history:{total:number;recent:ReadingMarkEvent[]};
};
export type MasteryState='not-started'|'discovery'|'fragile'|'in-progress'|'mastered'|'advanced';
export type MasteryPoint={at:string;score:number;state:MasteryState};
export type NotionMastery={
  model:'mastery-v1';state:MasteryState;score:number|null;evidenceCount:number;
  markers:{read:boolean;understood:boolean;applied:boolean};history:MasteryPoint[];
};
export const masteryStates:Record<MasteryState,string>={
  'not-started':'Non commencée',discovery:'Découverte',fragile:'Fragile','in-progress':'En cours',mastered:'Maîtrisée',advanced:'Approfondie',
};
export function isMasteryState(value:unknown):value is MasteryState{return typeof value==='string'&&Object.hasOwn(masteryStates,value);}
const isScore=(value:unknown)=>Number.isInteger(value)&&(value as number)>=0&&(value as number)<=100;
export function isMastery(value:unknown,withHistory=true):value is NotionMastery{
  const m=value as NotionMastery|null;
  return !!m&&m.model==='mastery-v1'&&isMasteryState(m.state)&&(m.score===null||isScore(m.score))&&
    Number.isSafeInteger(m.evidenceCount)&&m.evidenceCount>=0&&(m.score===null)===(m.evidenceCount===0)&&
    typeof m.markers?.read==='boolean'&&typeof m.markers.understood==='boolean'&&typeof m.markers.applied==='boolean'&&
    (!withHistory||(Array.isArray(m.history)&&m.history.every(p=>typeof p?.at==='string'&&isScore(p.score)&&isMasteryState(p.state))));
}
type Signal={status:'verified'|'no-verified-signal'};
export type LearningEvidence={
  courseId:string;notionId:string;targetLevel:string;
  mastery:NotionMastery;
  recall:{nature:'self-assessed-flashcard';total:number;recent:Array<{occurredAt:string;outcome:'remembered'|'hesitated'|'missed'}>};
  reading:ReadingMark;
  comprehension:Signal;
  application:Signal;
};

const unknown=()=>new Error('Résultat de progression non reconnu.');
const base=({domainId,courseId,sectionId,notionId}:NotionIdentity)=>'/api/domains/'+encodeURIComponent(domainId)+'/courses/'+
  encodeURIComponent(courseId)+'/sections/'+encodeURIComponent(sectionId)+'/notions/'+encodeURIComponent(notionId);

function isReading(value:unknown):value is ReadingMark{
  const v=value as ReadingMark|null;
  return !!v&&v.nature==='learner-declared'&&(v.status==='read'||v.status==='not-marked')&&Number.isSafeInteger(v.revision)&&
    (v.status==='read'?typeof v.since==='string':v.since===null)&&Array.isArray(v.history?.recent)&&Number.isSafeInteger(v.history.total);
}

export async function readLearningEvidence(identity:NotionIdentity,signal:AbortSignal){
  const result=await domainRequest<LearningEvidence>(base(identity)+'/learning-evidence',signal);
  // Signals must agree with the mastery markers computed by the server (model v1).
  const agrees=(value:Signal|undefined,on:boolean)=>value?.status===(on?'verified':'no-verified-signal');
  if(result.courseId!==identity.courseId||result.notionId!==identity.notionId||!isMastery(result.mastery)||
    result.recall?.nature!=='self-assessed-flashcard'||!isReading(result.reading)||
    !agrees(result.comprehension,result.mastery.markers.understood)||!agrees(result.application,result.mastery.markers.applied))throw unknown();
  return result;
}

export async function setReadingMark(identity:NotionIdentity,read:boolean,expectedRevision:number,signal:AbortSignal){
  const result=await domainRequest<{courseId:string;notionId:string;reading:ReadingMark}>(base(identity)+'/reading-mark',signal,'PATCH',{read,expectedRevision});
  if(result.courseId!==identity.courseId||result.notionId!==identity.notionId||!isReading(result.reading))throw unknown();
  return result.reading;
}

export type ProgressSummary={score:number|null;coverage:number|null;notions:number;mastered:number;fragile:number};
export type CourseProgress={
  model:'mastery-v1';courseId:string;courseName:string;targetLevel:string;summary:ProgressSummary;
  modules:Array<{moduleId:string;name:string;summary:ProgressSummary}>;
  sections:Array<{sectionId:string;name:string;summary:ProgressSummary}>;
  chapters:Array<{chapterId:string;name:string;summary:ProgressSummary;validated:boolean}>;
  notions:Array<{notionId:string;name:string;sectionId:string;chapterId:string|null;mastery:Omit<NotionMastery,'history'>}>;
};
export type DomainProgress={
  model:'mastery-v1';domainId:string;summary:ProgressSummary;
  courses:Array<{courseId:string;name:string;targetLevel:string;summary:ProgressSummary}>;
};
const isSummary=(s:ProgressSummary|undefined)=>!!s&&(s.score===null||isScore(s.score))&&(s.coverage===null||isScore(s.coverage))&&
  [s.notions,s.mastered,s.fragile].every(n=>Number.isSafeInteger(n)&&n>=0);

export async function readCourseProgress(domainId:string,courseId:string,signal:AbortSignal){
  const result=await domainRequest<CourseProgress>('/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/progress',signal);
  if(result.model!=='mastery-v1'||result.courseId!==courseId||!isSummary(result.summary)||!Array.isArray(result.chapters)||!Array.isArray(result.notions)||
    !result.chapters.every(c=>isSummary(c.summary)&&typeof c.validated==='boolean')||!result.notions.every(n=>isMastery(n.mastery,false))||
    !Array.isArray(result.modules)||!Array.isArray(result.sections)||
    !result.modules.every(m=>typeof m.moduleId==='string'&&isSummary(m.summary))||
    !result.sections.every(x=>typeof x.sectionId==='string'&&isSummary(x.summary)))throw unknown();
  return result;
}

export async function readDomainProgress(domainId:string,signal:AbortSignal){
  const result=await domainRequest<DomainProgress>('/api/domains/'+encodeURIComponent(domainId)+'/progress',signal);
  if(result.model!=='mastery-v1'||result.domainId!==domainId||!isSummary(result.summary)||!Array.isArray(result.courses)||
    !result.courses.every(c=>isSummary(c.summary)))throw unknown();
  return result;
}
