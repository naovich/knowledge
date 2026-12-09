import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {syncDirectory} from './durable.ts';
import {ApiError} from './model.ts';

export type DetectionDecisionStatus='undecided'|'pending'|'ignored';
export type DetectionDecision={status:DetectionDecisionStatus;revision:number};
const maxBytes=1024;
const keyPattern=/^[a-f0-9]{64}$/u;
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const status=(x:unknown):x is DetectionDecisionStatus=>x==='undecided'||x==='pending'||x==='ignored';
const revision=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const bad=()=>new ApiError(400,'INVALID_DETECTION_DECISION','Indique la décision et la révision actuelle de cette suggestion.');
const stale=()=>new ApiError(409,'DETECTION_DECISION_CHANGED','La décision a changé. Relance le rapprochement avant de réessayer.');
const unreadable=()=>new ApiError(422,'DETECTION_DECISION_UNREADABLE','La décision enregistrée est illisible. Rien n’a été modifié.');
const writes=new Map<string,Promise<void>>();

export async function makeDetectionDecisionStore(dataDir:string){
  const dir=join(await realpath(dataDir),'detection-decisions');
  await mkdir(dir,{recursive:true,mode:0o700});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
  // Server-derived hash already includes source, prepared version, candidate, domain and course.
  const path=(key:string)=>{
    if(!keyPattern.test(key))throw bad();
    return join(dir,key+'.json');
  };
  async function load(filename:string,key:string):Promise<DetectionDecision>{
    try{
      const handle=await open(filename,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const file=await handle.stat();
        if(!file.isFile()||file.size>maxBytes||(file.mode&0o077)!==0||(process.getuid&&file.uid!==process.getuid()))throw unreadable();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile()));
        if(!record(value)||Object.keys(value).length!==4||value.schemaVersion!==1||value.key!==key||
          !revision(value.revision)||value.revision<1||!status(value.status))throw unreadable();
        return {revision:value.revision,status:value.status};
      }finally{await handle.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT')return {revision:0,status:'undecided'};
      throw unreadable();
    }
  }
  return {
    read(key:string){return load(path(key),key);},
    async set(key:string,value:unknown,expectedRevision:unknown){
      const filename=path(key);
      if(!status(value)||!revision(expectedRevision))throw bad();
      const pending=(writes.get(filename)??Promise.resolve()).then(async()=>{
        const before=await load(filename,key);
        if(before.revision!==expectedRevision)throw stale();
        if(before.status===value)return before;
        if(before.revision===Number.MAX_SAFE_INTEGER)throw stale();
        const after={status:value,revision:before.revision+1};
        const temp=join(dir,'.decision-'+randomUUID());
        try{
          const handle=await open(temp,'wx',0o600);
          try{await handle.writeFile(JSON.stringify({schemaVersion:1,key,...after}));await handle.sync();}
          finally{await handle.close();}
          await rename(temp,filename);
          await syncDirectory(dir);
        }finally{await rm(temp,{force:true});}
        return after;
      });
      const tail=pending.then(()=>{},()=>{});writes.set(filename,tail);
      try{return await pending;}finally{if(writes.get(filename)===tail)writes.delete(filename);}
    },
  };
}
