import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {syncDirectory} from './durable.ts';
import {ApiError} from './model.ts';

/**
 * A learner-declared "read" mark for one notion. It is an explicit, separate
 * observation: it never implies comprehension, application or mastery, and
 * nothing else (viewing, reading time, book passages, flashcards) writes it.
 *
 * Identity is course + notion, not section: sections can move inside a course
 * and a notion keeps its mark. A move to another course carries the mark along
 * (`rebindCourse`). Current membership is checked by the caller's
 * `verify` against the authoritative notion store, inside the write queue.
 */
export type ReadingMarkIdentity={courseId:string;notionId:string};
export type ReadingMarkEvent={kind:'marked-read'|'unmarked-read';at:string};
export type ReadingMark={
  nature:'learner-declared';status:'read'|'not-marked';revision:number;since:string|null;
  history:{total:number;recent:ReadingMarkEvent[]};
};
export type ReadingMarkStore={
  read(identity:ReadingMarkIdentity):Promise<ReadingMark>;
  set(identity:ReadingMarkIdentity,input:unknown,verify:()=>Promise<unknown>):Promise<ReadingMark>;
  /** E1-US07: carries a notion's mark to its new course after a cross-course move; idempotent, returns 0 or 1. */
  rebindCourse(from:ReadingMarkIdentity,toCourseId:string):Promise<number>;
};
export type ReadingMarkState={revision:number;events:ReadingMarkEvent[]};
export const maxReadingMarkEvents=200;
const recentEvents=10;
const maxBytes=32*1024;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const kinds=new Set(['marked-read','unmarked-read']);
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const rev=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const event=(value:unknown):value is ReadingMarkEvent=>record(value)&&Object.keys(value).length===2&&
  typeof value.kind==='string'&&kinds.has(value.kind)&&typeof value.at==='string'&&Number.isFinite(Date.parse(value.at));
const unreadable=()=>new ApiError(422,'READING_MARK_UNREADABLE','Le marquage de lecture enregistré est illisible. Rien n’a été modifié.');
const bad=()=>new ApiError(400,'INVALID_READING_MARK','Indique si la notion est lue (true/false) et la révision actuelle du marquage.');
const changed=()=>new ApiError(409,'READING_MARK_CHANGED','Le marquage de lecture a changé ailleurs. Recharge l’activité avant de modifier.');
const full=()=>new ApiError(409,'READING_MARK_HISTORY_FULL','L’historique de lecture de cette notion est plein. Aucun événement n’a été effacé.');
const writes=new Map<string,Promise<void>>();

export function readingMarkView({revision,events}:ReadingMarkState):ReadingMark{
  const last=events.at(-1);
  return {nature:'learner-declared',status:last?.kind==='marked-read'?'read':'not-marked',revision,
    since:last?.kind==='marked-read'?last.at:null,
    history:{total:events.length,recent:events.slice(-recentEvents).reverse()}};
}

export function checkReadingMarkIdentity(id:ReadingMarkIdentity){
  if(!uuid.test(id.courseId)||!uuid.test(id.notionId))throw bad();
  return id;
}
export function readReadingMarkCommand(input:unknown){
  if(!record(input)||Object.keys(input).length!==2||typeof input.read!=='boolean'||!rev(input.expectedRevision))throw bad();
  return {read:input.read,expectedRevision:input.expectedRevision};
}
export function readStoredReadingMark(revision:unknown,events:unknown):ReadingMarkState{
  if(!rev(revision)||revision<1||!Array.isArray(events)||events.length!==revision||
    events.length>maxReadingMarkEvents||!events.every(event)||events[0].kind!=='marked-read'||
    events.some((item,i)=>i>0&&item.kind===events[i-1]!.kind))throw unreadable();
  return {revision,events};
}
export function nextReadingMark(before:ReadingMarkState,{read,expectedRevision}:ReturnType<typeof readReadingMarkCommand>):ReadingMarkState{
  if(before.revision!==expectedRevision)throw changed();
  if((readingMarkView(before).status==='read')===read)return before;
  if(before.events.length>=maxReadingMarkEvents)throw full();
  const next={revision:before.revision+1,events:[...before.events,
    {kind:read?'marked-read':'unmarked-read',at:new Date().toISOString()} as ReadingMarkEvent]};
  return next;
}

export async function makeReadingMarkStore(dataDir:string):Promise<ReadingMarkStore>{
  const dir=join(await realpath(dataDir),'reading-marks');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if(!info.isDirectory()||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw unreadable();
  const key=(id:ReadingMarkIdentity)=>id.courseId+':'+id.notionId;
  const path=(id:ReadingMarkIdentity)=>join(dir,createHash('sha256').update(key(id)).digest('hex')+'.json');
  async function load(id:ReadingMarkIdentity):Promise<ReadingMarkState>{
    try{
      const handle=await open(path(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>maxBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile()));
        if(!record(value)||value.schemaVersion!==1||value.courseId!==id.courseId||value.notionId!==id.notionId)throw unreadable();
        return readStoredReadingMark(value.revision,value.events);
      }finally{await handle.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT')return {revision:0,events:[]};
      throw unreadable();
    }
  }

  return {
    async read(identity:ReadingMarkIdentity):Promise<ReadingMark>{
      return readingMarkView(await load(checkReadingMarkIdentity(identity)));
    },
    /** Explicit learner command only. `verify` must throw if the notion is no longer in the requested course/section. */
    async set(identity:ReadingMarkIdentity,input:unknown,verify:()=>Promise<unknown>):Promise<ReadingMark>{
      const id=checkReadingMarkIdentity(identity);
      const command=readReadingMarkCommand(input);
      const filename=path(id);
      const pending=(writes.get(filename)??Promise.resolve()).then(async()=>{
        await verify();
        const before=await load(id);
        const next=nextReadingMark(before,command);
        if(next===before)return readingMarkView(before);
        const {revision,events}=next;
        const data=Buffer.from(JSON.stringify({schemaVersion:1,courseId:id.courseId,notionId:id.notionId,revision,events}));
        if(data.byteLength>maxBytes)throw full();
        const temp=join(dir,'.reading-'+randomUUID());
        try{
          const handle=await open(temp,'wx',0o600);
          try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
          await rename(temp,filename);
        }finally{await rm(temp,{force:true});}
        return readingMarkView(next);
      });
      const tail=pending.then(()=>{},()=>{});writes.set(filename,tail);
      try{return await pending;}finally{if(writes.get(filename)===tail)writes.delete(filename);}
    },
    async rebindCourse(identity:ReadingMarkIdentity,toCourseId:string){
      const from=checkReadingMarkIdentity(identity),to=checkReadingMarkIdentity({courseId:toCourseId,notionId:from.notionId});
      if(from.courseId===to.courseId)return 0;
      const oldPath=path(from),newPath=path(to),paths=[oldPath,newPath].sort();
      const pending=Promise.all(paths.map(file=>writes.get(file)??Promise.resolve())).then(async()=>{
        const before=await load(from);
        if(!before.revision)return 0;
        const current=await load(to);
        if(!current.revision){
          const data=Buffer.from(JSON.stringify({schemaVersion:1,courseId:to.courseId,notionId:to.notionId,revision:before.revision,events:before.events}));
          const temp=join(dir,'.reading-'+randomUUID());
          try{
            const handle=await open(temp,'wx',0o600);
            try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
            await rename(temp,newPath);
          }finally{await rm(temp,{force:true});}
        }else if(JSON.stringify(current)!==JSON.stringify(before))throw unreadable();
        await syncDirectory(dir);
        await rm(oldPath,{force:true});
        return 1;
      });
      const tail=pending.then(()=>{},()=>{});
      for(const file of paths)writes.set(file,tail);
      try{return await pending;}finally{for(const file of paths)if(writes.get(file)===tail)writes.delete(file);}
    },
  };
}
