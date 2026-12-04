import type { IncomingMessage,ServerResponse } from 'node:http';

import { newestFirst } from './history-window.ts';
import type { LearningActivityStore,ReadingEvent,ReadingTarget } from './learning-activity.ts';
import { ApiError,type Source } from './model.ts';
import type { SourceStore } from './storage.ts';
import type { ReviewSession,StudyReviewStore } from './study-reviews.ts';
import type { StudyNote,StudyNoteStore,StudyTarget } from './study-notes.ts';

const kinds=['reading','study_note','source_import','revision'] as const;
type Kind = typeof kinds[number];
type Row = {id:string;occurredAt:string;kind:Kind;title:string;available:boolean};
export type HistoryEvent =
  | (Row & ReadingEvent)
  | (Row & {kind:'study_note';target:StudyTarget;noteId:string;mode:StudyNote['mode']})
  | (Row & {kind:'source_import';target:{sourceId:string;context:string}})
  | (Row & {kind:'revision';target:Extract<ReadingTarget,{kind:'notion'}>;sessionId:string;planId:string;
      assessment:ReviewSession['assessment'];nextDueDate:string});

type Stores = {
  reading:Pick<LearningActivityStore,'history'|'resolveTarget'>;
  notes:Pick<StudyNoteStore,'history'|'describeTarget'>;
  sources:Pick<SourceStore,'importHistory'|'file'>;
  reviews:Pick<StudyReviewStore,'history'|'resolveTarget'>;
};
type NoteProjection = Awaited<ReturnType<Stores['notes']['history']>>['events'][number];
type ImportProjection = Awaited<ReturnType<Stores['sources']['importHistory']>>['events'][number];
type RevisionProjection = Awaited<ReturnType<Stores['reviews']['history']>>['events'][number];
type Candidate =
  | {kind:'reading';id:string;occurredAt:string;data:ReadingEvent}
  | {kind:'study_note';id:string;occurredAt:string;data:NoteProjection}
  | {kind:'source_import';id:string;occurredAt:string;data:ImportProjection}
  | {kind:'revision';id:string;occurredAt:string;data:RevisionProjection};
const invalid=()=>new ApiError(400,'INVALID_HISTORY_FILTER','Choisis un type d’activité et une limite de 1 à 100.');
const unavailable=(error:unknown)=>error instanceof ApiError && error.status===404;
const notFile=(error:unknown)=>typeof error==='object'&&error!==null&&'code' in error&&
  (error.code==='ENOENT'||error.code==='ELOOP');

export function makeActivityHistory(stores:Stores) {
  async function original(source:Source){
    try{
      const file=await stores.sources.file(source);
      try{const info=await file.stat();return info.isFile()&&info.size>0;}
      finally{await file.close();}
    }catch(error){if(notFile(error))return false;throw error;}
  }
  return async (query:{limit:number;kind?:Kind})=>{
    const candidates:Candidate[]=[];
    const partial=new Set<Kind>();
    const count=query.limit+1;
    const tasks=kinds.filter(kind=>!query.kind||query.kind===kind);
    await Promise.all(tasks.map(async kind=>{
      try{
        if(kind==='reading'){
          const response=await stores.reading.history(count);
          if(response.partial)partial.add(kind);
          candidates.push(...response.events.map(data=>({kind,id:data.id,occurredAt:data.occurredAt,data} as const)));
        }else if(kind==='study_note'){
          const response=await stores.notes.history(count);
          if(response.partial)partial.add(kind);
          candidates.push(...response.events.map(data=>({kind,id:'study_note:'+data.id,occurredAt:data.occurredAt,data} as const)));
        }else if(kind==='source_import'){
          const response=await stores.sources.importHistory(count);
          if(response.partial)partial.add(kind);
          candidates.push(...response.events.map(data=>({kind,id:'source_import:'+data.id,occurredAt:data.occurredAt,data} as const)));
        }else{
          const response=await stores.reviews.history(count);
          if(response.partial)partial.add(kind);
          candidates.push(...response.events.map(data=>({kind,id:'revision:'+data.id,occurredAt:data.occurredAt,data} as const)));
        }
      }catch{partial.add(kind);}
    }));
    candidates.sort(newestFirst);
    const events:HistoryEvent[]=[];
    const scopes=new Map<string,Promise<string>>();
    const revisionScopes=new Map<string,ReturnType<Stores['reviews']['resolveTarget']>>();
    for(const entry of candidates.slice(0,query.limit)){
      const {id,kind,occurredAt}=entry;
      if(entry.kind==='reading'){
        const {target,title}=entry.data;
        let available=true;
        try{await stores.reading.resolveTarget(target);}
        catch(error){available=false;if(!unavailable(error))partial.add(kind);}
        events.push({id,kind:entry.kind,occurredAt,target,title,available});
      }else if(entry.kind==='study_note'){
        const {target,mode,id:noteId}=entry.data;
        const key=[target.kind,target.domainId,target.courseId,target.sectionId??'',target.id].join('/');
        const pending=scopes.get(key)??stores.notes.describeTarget(target);scopes.set(key,pending);
        let title='Note personnelle',available=true;
        try{title=await pending;}
        catch(error){available=false;if(!unavailable(error))partial.add(kind);}
        events.push({id,kind:entry.kind,occurredAt,title,available,target,noteId,mode});
      }else if(entry.kind==='source_import'){
        const {source}=entry.data;
        let available=false;
        try{available=await original(source);}
        catch{partial.add(kind);}
        events.push({id,kind:entry.kind,occurredAt,title:source.title||source.filename,available,
          target:{sourceId:source.id,context:source.context}});
      }else{
        const {id:sessionId,planId,target,assessment,nextDueDate,notionName}=entry.data;
        const key=[target.domainId,target.courseId,target.sectionId,target.notionId].join('/');
        const pending=revisionScopes.get(key)??stores.reviews.resolveTarget(target);revisionScopes.set(key,pending);
        let title=notionName,available=false;
        try{
          const resolved=await pending;
          if(resolved){title=resolved.notionName;available=true;}
        }catch(error){if(!unavailable(error))partial.add(kind);}
        events.push({id,kind:entry.kind,occurredAt,title,available,target:{kind:'notion',...target},sessionId,planId,assessment,nextDueDate});
      }
    }
    return {events,truncated:candidates.length>query.limit,partialKinds:kinds.filter(kind=>partial.has(kind)),
      unavailableKinds:['assessment'] as const};
  };
}

export async function handleActivityHistory(req:IncomingMessage,res:ServerResponse,load:ReturnType<typeof makeActivityHistory>){
  const route='/api/activity-history', url=req.url??'';
  if(req.method!=='GET'||(url!==route&&!url.startsWith(route+'?')))return false;
  const raw=url.slice(route.length);
  if(raw.length>256)throw invalid();
  const values=new URLSearchParams(raw),limits=values.getAll('limit'),requested=values.getAll('kind');
  if([...values.keys()].some(key=>key!=='limit'&&key!=='kind')||limits.length>1||requested.length>1||
    (limits[0]!==undefined&&!/^(?:[1-9]\d?|100)$/.test(limits[0])))throw invalid();
  const kind=kinds.find(kind=>kind===requested[0]);
  if(requested.length&&!kind)throw invalid();
  const body=Buffer.from(JSON.stringify(await load({limit:Number(limits[0]??50),kind})));
  res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store'});
  res.end(body);
  return true;
}
