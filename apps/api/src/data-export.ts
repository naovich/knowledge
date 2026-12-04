import { randomBytes } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';

import type { makeCriticalAnnotationStore } from './critical-annotations.ts';
import type { CourseStructureStore } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import type { LearningActivityStore,ReadingTarget } from './learning-activity.ts';
import { ApiError } from './model.ts';
import type { NotionRef } from './notion-links.ts';
import type { BookOrigin,NotionStore } from './notions.ts';
import type { StudyNoteStore,StudyTarget } from './study-notes.ts';
import type { StudyReviewStore } from './study-reviews.ts';
import type { WorkspaceStore } from './workspace.ts';

const included=['workspace','library','study_notes','reading','critical_annotations','revisions'] as const;
const excluded=['source_originals','source_metadata','relations','scores','accounts','credentials','generated_results'] as const;
const TTL=600_000, MAX_BYTES=8*1024*1024, MAX_RECORDS=6000, MAX_ACTIVE=2;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const root='/api/data-export', prefix=root+'/download/';
const failed=()=>new ApiError(422,'DATA_EXPORT_FAILED','L’export local n’a pas pu être préparé entièrement. Réessaie après avoir vérifié tes données.');
const expired=()=>new ApiError(410,'DATA_EXPORT_EXPIRED','Ce lien d’export n’est plus disponible. Demande un nouvel export.');
const tooLarge=()=>new ApiError(413,'DATA_EXPORT_TOO_LARGE','Ces données dépassent la limite de 8 Mio pour cet export local.');
const invalid=()=>new ApiError(400,'INVALID_DATA_EXPORT_REQUEST','Demande l’export JSON sans options supplémentaires.');
const isRecord=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));

type Stores={
  workspace:Pick<WorkspaceStore,'read'>;
  domains:Pick<DomainStore,'list'>;
  courses:Pick<CourseStore,'list'>;
  structure:Pick<CourseStructureStore,'list'>;
  notions:Pick<NotionStore,'list'>;
  notes:Pick<StudyNoteStore,'list'>;
  reading:Pick<LearningActivityStore,'history'>;
  annotations:Pick<Awaited<ReturnType<typeof makeCriticalAnnotationStore>>,'list'>;
  reviews:Pick<StudyReviewStore,'list'>;
};
type Active={body:Buffer;expires:number;timer:ReturnType<typeof setTimeout>};
const nonCredentialSourceNote='Seule l’origine enregistrée des notions intégrées depuis un livre est exportée ; les autres références et fichiers sources, relations, comptes, données d’authentification, scores et résultats générés sont exclus.';

function output(){
  let bytes=0,records=0;
  const parts:Buffer[]=[];
  function append(text:string){
    const chunk=Buffer.from(text,'utf8');
    bytes+=chunk.byteLength;
    if(bytes>MAX_BYTES)throw tooLarge();
    parts.push(chunk);
  }
  return {
    append,
    row(value:unknown,nested=0){
      records+=1+nested;
      if(records>MAX_RECORDS)throw tooLarge();
      append(JSON.stringify(value));
    },
    bytes(){return Buffer.concat(parts,bytes);},
  };
}

function scope(target:StudyTarget){
  return {kind:target.kind,domainId:target.domainId,courseId:target.courseId,id:target.id,
    ...(target.kind==='notion'?{sectionId:target.sectionId}:{})};
}
function markTarget(target:ReadingTarget){
  return {kind:target.kind,domainId:target.domainId,courseId:target.courseId,
    ...(target.kind==='notion'?{sectionId:target.sectionId,notionId:target.notionId}:{})};
}

const notionTarget=({domainId,courseId,sectionId,notionId}:NotionRef):NotionRef=>({domainId,courseId,sectionId,notionId});
const targetKey=(target:NotionRef)=>[target.domainId,target.courseId,target.sectionId,target.notionId].join('/');
function bookOrigin({sourceId,version,segmentId,label,page}:BookOrigin):BookOrigin{
  return {sourceId,version,segmentId,label,...(page!==undefined?{page}:{})};
}

async function generate(stores:Stores,createdAt:string){
  const archive=output();
  const {workspace:w}=await stores.workspace.read();
  archive.append('{"schema":"knowledge-local-export","schemaVersion":1,"createdAt":'+JSON.stringify(createdAt)+',"scope":'+
    JSON.stringify({included,excluded,note:nonCredentialSourceNote,library:'active_only',studyNotes:'active_contexts_only',criticalAnnotations:'active_notions_only',reviews:'active_notions_only'})+',"workspace":');
  archive.row({name:w.name,onboardingCompleted:w.onboardingCompleted,startingLevel:w.startingLevel,
    goals:w.goals,formats:w.formats,pace:w.pace,language:w.language,detail:w.detail,feedback:w.feedback,
    initialDomainIds:w.initialDomainIds,revision:w.revision,createdAt:w.createdAt,updatedAt:w.updatedAt});
  archive.append(',"library":[');
  let rows=0;
  function library(value:unknown){if(rows++)archive.append(',');archive.row(value);}
  // Keep only validated minimal scope IDs; never walk arbitrary disk folders or export source originals.
  const scopes:StudyTarget[]=[];
  const activeNotions=new Map<string,NotionRef>();
  for(const d of await stores.domains.list()){
    library({kind:'domain',id:d.id,name:d.name,description:d.description,goal:d.goal,revision:d.revision,
      createdAt:d.createdAt,updatedAt:d.updatedAt});
    for(const c of await stores.courses.list(d.id)){
      library({kind:'course',id:c.id,domainId:d.id,name:c.name,level:c.level,description:c.description,
        goal:c.goal,revision:c.revision,createdAt:c.createdAt,updatedAt:c.updatedAt});
      const context={domainId:d.id,courseId:c.id};
      scopes.push({kind:'course',...context,id:c.id});
      for(const node of await stores.structure.list(d.id,c.id)){
        library({kind:node.kind,...context,id:node.id,parentId:node.parentId,name:node.name,description:node.description,
          goal:node.goal,position:node.position,revision:node.revision});
        if(node.kind==='module')continue;
        scopes.push({kind:node.kind,...context,id:node.id});
        if(node.kind!=='section')continue;
        for(const n of await stores.notions.list(d.id,c.id,node.id)){
          library({kind:'notion',...context,sectionId:node.id,id:n.id,name:n.name,title:n.title,definition:n.definition,
            explanation:n.explanation,example:n.example,caution:n.caution,revision:n.revision,
            blocks:n.blocks.map(block=>block.kind==='list'?{kind:block.kind,items:block.items}:{kind:block.kind,text:block.text}),
            createdAt:n.createdAt,updatedAt:n.updatedAt,...(n.bookOrigin?{bookOrigin:bookOrigin(n.bookOrigin)}:{})});
          const target={...context,sectionId:node.id,notionId:n.id};
          activeNotions.set(targetKey(target),target);
          scopes.push({kind:'notion',...context,sectionId:node.id,id:n.id});
        }
      }
    }
  }
  archive.append('],"studyNotes":[');
  rows=0;
  for(const target of scopes)for(const note of await stores.notes.list(target)){
    if(rows++)archive.append(',');
    archive.row({id:note.id,target:scope(note.target),mode:note.mode,text:note.text,revision:note.revision,
      createdAt:note.createdAt,updatedAt:note.updatedAt});
  }
  archive.append('],"readings":[');
  rows=0;
  const readings=await stores.reading.history(MAX_RECORDS+1);
  if(readings.partial)throw failed();
  if(readings.events.length>MAX_RECORDS)throw tooLarge();
  for(const event of readings.events){
    if(rows++)archive.append(',');
    archive.row({id:event.id,kind:'reading',target:markTarget(event.target),title:event.title,occurredAt:event.occurredAt});
  }
  archive.append('],"criticalAnnotations":[');
  rows=0;
  for(const target of activeNotions.values())for(const item of await stores.annotations.list(target)){
    if(rows++)archive.append(',');
    archive.row({target:notionTarget(target),id:item.id,type:item.type,justification:item.justification,status:item.status,
      revision:item.revision,createdAt:item.createdAt,updatedAt:item.updatedAt});
  }
  archive.append('],"reviews":[');
  rows=0;
  for(const review of await stores.reviews.list()){
    if(!review.available||!activeNotions.has(targetKey(review.target)))continue;
    if(rows++)archive.append(',');
    const sessions=review.sessions.map(({id,occurredAt,assessment,nextDueDate,responseNote})=>
      ({id,occurredAt,assessment,nextDueDate,...(responseNote!==undefined?{responseNote}:{})}));
    const adjustments=review.adjustments.map(({id,occurredAt,previousDueDate,dueDate,atRevision})=>
      ({id,occurredAt,previousDueDate,dueDate,atRevision}));
    archive.row({id:review.id,target:notionTarget(review.target),dueDate:review.dueDate,reason:review.reason,
      revision:review.revision,createdAt:review.createdAt,sessions,adjustments},sessions.length+adjustments.length);
  }
  archive.append(']}');
  return archive.bytes();
}

export function makeDataExport(stores:Stores,{now=Date.now,ttlMs=TTL}:{now?:()=>number;ttlMs?:number}={}){
  if(!Number.isSafeInteger(ttlMs)||ttlMs<1||ttlMs>TTL)throw new Error('Délai d’export local invalide.');
  const active=new Map<string,Active>();
  let preparing=false;
  function remove(token:string){
    const value=active.get(token);
    if(value)clearTimeout(value.timer);
    active.delete(token);
  }
  function purge(){
    const time=now();
    for(const [token,value] of active)if(value.expires<=time)remove(token);
  }
  return {
    scope:{format:'json' as const,ttlSeconds:Math.ceil(ttlMs/1000),maxBytes:MAX_BYTES,included,excluded},
    async prepare(input:unknown){
      if(!isRecord(input)||Object.keys(input).length)throw invalid();
      purge();
      if(preparing)throw new ApiError(409,'DATA_EXPORT_BUSY','Un export est déjà en cours de préparation.');
      preparing=true;
      try{
        const createdAt=new Date(now()).toISOString();
        let body:Buffer;
        try{body=await generate(stores,createdAt);}
        catch(error){if(error instanceof ApiError&&error.code==='DATA_EXPORT_TOO_LARGE')throw error;throw failed();}
        purge();
        if(active.size>=MAX_ACTIVE)remove(active.keys().next().value!);
        let token=randomBytes(32).toString('base64url');
        while(active.has(token))token=randomBytes(32).toString('base64url');
        const expires=now()+ttlMs;
        const timer=setTimeout(()=>remove(token),ttlMs);timer.unref();
        active.set(token,{body,expires,timer});
        return {status:'ready' as const,createdAt,expiresAt:new Date(expires).toISOString(),downloadPath:prefix+token};
      }finally{preparing=false;}
    },
    download(token:string){
      purge();
      const entry=tokenPattern.test(token)?active.get(token):undefined;
      if(!entry)throw expired();
      return entry.body;
    },
  };
}

export async function handleDataExport(req:IncomingMessage,res:ServerResponse,exporter:ReturnType<typeof makeDataExport>,
  readInput:(req:IncomingMessage)=>Promise<unknown>){
  const path=req.url??'';
  function send(status:number,payload:unknown){
    const body=Buffer.from(JSON.stringify(payload));
    res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store'});
    res.end(body);
  }
  if(path===root&&req.method==='GET'){
    send(200,exporter.scope);return true;
  }
  if(path===root&&req.method==='POST'){
    // The shared caller already verified the provided Origin equals a configured loopback origin.
    // Requiring it here avoids form or non-browser requests that omit it.
    if(!req.headers.origin)throw new ApiError(403,'ORIGIN_DENIED','L’export doit être demandé depuis le site Knowledge local.');
    send(201,await exporter.prepare(await readInput(req)));return true;
  }
  if(path.startsWith(prefix)&&(req.method==='GET'||req.method==='HEAD')){
    const bytes=exporter.download(path.slice(prefix.length));
    res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':bytes.length,
      'content-disposition':'attachment; filename="knowledge-export.json"','cache-control':'no-store',
      'content-security-policy':"default-src 'none'; sandbox",'referrer-policy':'no-referrer'});
    if(req.method==='HEAD')res.end();else res.end(bytes);
    return true;
  }
  return false;
}
