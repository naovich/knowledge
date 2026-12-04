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

export const activityKinds=['reading','study_note','source_import','revision'] as const;
export type ActivityKind=typeof activityKinds[number];
export type ActivityFilter={kind?:ActivityKind};
type NoteTarget={kind:'course'|'chapter'|'section'|'notion';domainId:string;courseId:string;id:string;sectionId?:string};
type EventBase={id:string;title:string;occurredAt:string;available:boolean};
export type HistoryEvent=EventBase&(
  {kind:'reading';target:ReadingTarget}
  |{kind:'study_note';target:NoteTarget;noteId:string;mode:'reading'|'note'}
  |{kind:'source_import';target:{sourceId:string;context:string}}
  |{kind:'revision';target:NotionTarget;sessionId:string;planId:string;assessment:'again'|'recalled';nextDueDate:string}
);
export type History={events:HistoryEvent[];truncated:boolean;partialKinds:ActivityKind[];unavailableKinds:'assessment'[]};
export function learningActivitySearch(input:Record<string,unknown>):ActivityFilter{
  return typeof input.kind==='string'&&(activityKinds as readonly string[]).includes(input.kind)?{kind:input.kind as ActivityKind}:{};
}
export function activityHistory(kind:ActivityKind|undefined,signal:AbortSignal){
  const search=new URLSearchParams({limit:'50'});
  if(kind)search.set('kind',kind);
  return domainRequest<History>('/api/activity-history?'+search,signal);
}
export function activityHref(event:HistoryEvent):string|null{
  if(!event.available)return null;
  switch(event.kind){
    case 'revision':
    case 'reading':return activityReadingHref(event.target);
    case 'source_import':return '/sources/'+encodeURIComponent(event.target.sourceId)+
      (event.target.context?'?'+new URLSearchParams({context:event.target.context}):'');
    case 'study_note':{
      const target=event.target;
      const prefix=activityReadingHref({kind:'course',domainId:target.domainId,courseId:target.courseId});
      const search=new URLSearchParams();
      switch(target.kind){
        case 'chapter':search.set('node',target.id);break;
        case 'section':search.set('section',target.id);break;
        case 'notion':
          if(!target.sectionId)return null;
          search.set('section',target.sectionId);search.set('notion',target.id);break;
      }
      search.set('note',event.noteId);
      return prefix+'?'+search;
    }
  }
}
