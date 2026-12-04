import {domainRequest} from '../domains/domain-model';

type CourseTarget={kind:'course';domainId:string;courseId:string};
type NotionTarget={kind:'notion';domainId:string;courseId:string;sectionId:string;notionId:string};
export type ReadingTarget=CourseTarget|NotionTarget;
export type ReadingEvent={id:string;kind:'reading';target:ReadingTarget;title:string;occurredAt:string};

export async function listLearningActivity(signal:AbortSignal){
  return (await domainRequest<{events:ReadingEvent[]}>('/api/learning-activity?limit=50',signal)).events;
}
export function activityReadingHref(target:ReadingTarget){
  const prefix='/domains/'+encodeURIComponent(target.domainId)+'/courses/'+encodeURIComponent(target.courseId)+'/read';
  return target.kind==='course'?prefix:prefix+'?'+new URLSearchParams({section:target.sectionId,notion:target.notionId});
}
