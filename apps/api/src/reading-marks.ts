import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {ApiError} from './model.ts';

/**
 * A learner-declared "read" mark for one notion. It is an explicit, separate
 * observation: it never implies comprehension, application or mastery, and
 * nothing else (viewing, reading time, book passages, flashcards) writes it.
 *
 * Identity is course + notion, not section: sections can move inside a course
 * and a notion keeps its mark. Current membership is checked by the caller's
 * `verify` against the authoritative notion store, inside the write queue.
 */
export type ReadingMarkIdentity={courseId:string;notionId:string};
export type ReadingMarkEvent={kind:'marked-read'|'unmarked-read';at:string};
export type ReadingMark={
  nature:'learner-declared';status:'read'|'not-marked';revision:number;since:string|null;
  history:{total:number;recent:ReadingMarkEvent[]};
};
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

function view(revision:number,events:ReadingMarkEvent[]):ReadingMark{
  const last=events.at(-1);
  return {nature:'learner-declared',status:last?.kind==='marked-read'?'read':'not-marked',revision,
    since:last?.kind==='marked-read'?last.at:null,
    history:{total:events.length,recent:events.slice(-recentEvents).reverse()}};
}

export async function makeReadingMarkStore(dataDir:string){
  const dir=join(await realpath(dataDir),'reading-marks');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if(!info.isDirectory()||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw unreadable();
  const key=(id:ReadingMarkIdentity)=>id.courseId+':'+id.notionId;
  const path=(id:ReadingMarkIdentity)=>join(dir,createHash('sha256').update(key(id)).digest('hex')+'.json');
  const checked=(id:ReadingMarkIdentity)=>{if(!uuid.test(id.courseId)||!uuid.test(id.notionId))throw bad();return id;};

  async function load(id:ReadingMarkIdentity):Promise<{revision:number;events:ReadingMarkEvent[]}>{
    try{
      const handle=await open(path(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>maxBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile()));
        if(!record(value)||value.schemaVersion!==1||value.courseId!==id.courseId||value.notionId!==id.notionId||
          !rev(value.revision)||value.revision<1||!Array.isArray(value.events)||value.events.length!==value.revision||
          value.events.length>maxReadingMarkEvents||!value.events.every(event)||value.events[0].kind!=='marked-read'||
          value.events.some((item,i)=>i>0&&item.kind===(value.events as ReadingMarkEvent[])[i-1]!.kind))throw unreadable();
        return {revision:value.revision,events:value.events as ReadingMarkEvent[]};
      }finally{await handle.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT')return {revision:0,events:[]};
      throw unreadable();
    }
  }

  return {
    async read(identity:ReadingMarkIdentity):Promise<ReadingMark>{
      const id=checked(identity);
      const {revision,events}=await load(id);
      return view(revision,events);
    },
    /** Explicit learner command only. `verify` must throw if the notion is no longer in the requested course/section. */
    async set(identity:ReadingMarkIdentity,input:unknown,verify:()=>Promise<unknown>):Promise<ReadingMark>{
      const id=checked(identity);
      if(!record(input)||Object.keys(input).length!==2||typeof input.read!=='boolean'||!rev(input.expectedRevision))throw bad();
      const {read,expectedRevision}=input;
      const filename=path(id);
      const pending=(writes.get(filename)??Promise.resolve()).then(async()=>{
        await verify();
        const before=await load(id);
        if(before.revision!==expectedRevision)throw changed();
        const current=view(before.revision,before.events);
        if((current.status==='read')===read)return current;
        if(before.events.length>=maxReadingMarkEvents)throw full();
        const events=[...before.events,{kind:read?'marked-read':'unmarked-read',at:new Date().toISOString()} as ReadingMarkEvent];
        const revision=before.revision+1;
        const data=Buffer.from(JSON.stringify({schemaVersion:1,courseId:id.courseId,notionId:id.notionId,revision,events}));
        if(data.byteLength>maxBytes)throw full();
        const temp=join(dir,'.reading-'+randomUUID());
        try{
          const handle=await open(temp,'wx',0o600);
          try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
          await rename(temp,filename);
        }finally{await rm(temp,{force:true});}
        return view(revision,events);
      });
      const tail=pending.then(()=>{},()=>{});writes.set(filename,tail);
      try{return await pending;}finally{if(writes.get(filename)===tail)writes.delete(filename);}
    },
  };
}
