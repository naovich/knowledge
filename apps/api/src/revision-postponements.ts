import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {ApiError} from './model.ts';

export const revisionPlanId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
export const revisionPlanVersion=/^[a-f0-9]{64}$/u;
export const planVersion=(...parts:string[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const validCivilDate=(value:unknown):value is string=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/u.test(value)||value<'0001-01-01')return false;
  const parsed=new Date(value+'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
};
export function nextCivilDay(value:string):string|null{
  const result=new Date(new Date(value+'T00:00:00.000Z').getTime()+86_400_000).toISOString().slice(0,10);
  return validCivilDate(result)&&result>value?result:null;
}

export type Postponement={courseId:string;notionId:string;baseline:string;dueOn:string;revision:string};
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const tail=new Map<string,Promise<void>>();
const storageError=()=>new ApiError(422,'POSTPONEMENT_UNREADABLE','Le report de cette notion est illisible. Il n’a pas été modifié.');

export async function makeRevisionPostponements(dataDir:string){
  const directory=join(await realpath(dataDir),'revision-postponements');
  await mkdir(directory,{recursive:true,mode:0o700});
  const dir=await lstat(directory);
  if(!dir.isDirectory()||(dir.mode&0o077)!==0||(process.getuid&&dir.uid!==process.getuid()))throw storageError();
  const path=(courseId:string,notionId:string)=>join(directory,planVersion(courseId,notionId)+'.json');
  return {
    async read(courseId:string,notionId:string):Promise<Postponement|null>{
      try{
        const file=await open(path(courseId,notionId),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
        try{
          const info=await file.stat();
          if(!info.isFile()||info.size>4096||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw storageError();
          const raw:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.readFile()));
          if(!record(raw)||raw.courseId!==courseId||raw.notionId!==notionId||!validCivilDate(raw.dueOn)||
            typeof raw.baseline!=='string'||!revisionPlanVersion.test(raw.baseline)||typeof raw.revision!=='string'||!revisionPlanId.test(raw.revision))
            throw storageError();
          return {courseId,notionId,dueOn:raw.dueOn,baseline:raw.baseline,revision:raw.revision};
        } finally {await file.close();}
      }catch(error){if(record(error)&&error.code==='ENOENT')return null;throw storageError();}
    },
    async update(courseId:string,notionId:string,decide:()=>Promise<{baseline:string;dueOn:string}>){
      const target=path(courseId,notionId);
      const pending=(tail.get(target)??Promise.resolve()).then(async()=>{
        const fields=await decide();
        const saved={courseId,notionId,...fields,revision:randomUUID()};
        const temporary=join(directory,'.postpone-'+randomUUID());
        try{
          const file=await open(temporary,'wx',0o600);
          try{await file.writeFile(JSON.stringify(saved));await file.sync();}finally{await file.close();}
          await rename(temporary,target);
        }finally{await rm(temporary,{force:true});}
        return saved;
      });
      const done=pending.then(()=>{},()=>{});tail.set(target,done);
      try{return await pending;}finally{if(tail.get(target)===done)tail.delete(target);}
    },
  };
}

export type RevisionPostponements=Awaited<ReturnType<typeof makeRevisionPostponements>>;
