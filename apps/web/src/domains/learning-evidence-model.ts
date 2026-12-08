import {domainRequest} from './domain-model.ts';
import type {NotionIdentity} from './notion-links-model.ts';

export type ReadingMarkEvent={kind:'marked-read'|'unmarked-read';at:string};
export type ReadingMark={
  nature:'learner-declared';status:'read'|'not-marked';revision:number;since:string|null;
  history:{total:number;recent:ReadingMarkEvent[]};
};
export type LearningEvidence={
  courseId:string;notionId:string;targetLevel:string;
  mastery:{state:'limited-evidence'|'no-confirmed-assessment';score:null};
  recall:{nature:'self-assessed-flashcard';total:number;recent:Array<{occurredAt:string;outcome:'remembered'|'hesitated'|'missed'}>};
  reading:ReadingMark;
  comprehension:{status:'no-verified-signal'};
  application:{status:'no-verified-signal'};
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
  // A score or an inferred comprehension/application signal is never accepted from the wire.
  if(result.courseId!==identity.courseId||result.notionId!==identity.notionId||result.mastery?.score!==null||
    result.recall?.nature!=='self-assessed-flashcard'||!isReading(result.reading)||
    result.comprehension?.status!=='no-verified-signal'||result.application?.status!=='no-verified-signal')throw unknown();
  return result;
}

export async function setReadingMark(identity:NotionIdentity,read:boolean,expectedRevision:number,signal:AbortSignal){
  const result=await domainRequest<{courseId:string;notionId:string;reading:ReadingMark}>(base(identity)+'/reading-mark',signal,'PATCH',{read,expectedRevision});
  if(result.courseId!==identity.courseId||result.notionId!==identity.notionId||!isReading(result.reading))throw unknown();
  return result.reading;
}
