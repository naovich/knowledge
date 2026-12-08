import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {courseLevels,type CourseLevel} from './courses.ts';
import {ApiError} from './model.ts';

export type LearningPreferences={startingLevel:CourseLevel|null;revision:number;updatedAt:string|null};
const level=(value:unknown):value is CourseLevel|null=>value===null||(typeof value==='string'&&courseLevels.some(level=>level===value));
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const revision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const unreadable=()=>new ApiError(422,'PREFERENCES_UNREADABLE','Les préférences enregistrées sont illisibles. Elles n’ont pas été modifiées.');
const writes=new Map<string,Promise<void>>();

export async function makeLearningPreferences(dataDir:string){
  const dir=join(await realpath(dataDir),'learning-preferences');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if(!info.isDirectory()||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw unreadable();
  const path=join(dir,'preferences.json');

  async function get():Promise<LearningPreferences>{
    try{
      const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>4096||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile()));
        if(!record(value)||!level(value.startingLevel)||!revision(value.revision)||value.revision<1||
          typeof value.updatedAt!=='string'||!Number.isFinite(Date.parse(value.updatedAt)))throw unreadable();
        return {startingLevel:value.startingLevel,revision:value.revision,updatedAt:value.updatedAt};
      }finally{await handle.close();}
    }catch(error){if(record(error)&&error.code==='ENOENT')return {startingLevel:null,revision:0,updatedAt:null};throw unreadable();}
  }

  return {get,async patch(raw:unknown){
    if(!record(raw)||Object.keys(raw).length!==2||!level(raw.startingLevel)||!revision(raw.expectedRevision))
      throw new ApiError(400,'INVALID_PREFERENCES','Choisis un niveau de départ valide et indique la révision actuelle.');
    const {startingLevel,expectedRevision}=raw;
    const pending=(writes.get(path)??Promise.resolve()).then(async()=>{
      const current=await get();
      if(current.revision!==expectedRevision)
        throw new ApiError(409,'PREFERENCES_CHANGED','Le niveau de départ a changé dans un autre onglet. Relis le niveau actuel avant de choisir de nouveau.');
      if(current.startingLevel===startingLevel)return current;
      if(!revision(current.revision+1))throw unreadable();
      const saved={startingLevel,revision:current.revision+1,updatedAt:new Date().toISOString()};
      const temp=join(dir,'.preferences-'+randomUUID());
      try{
        const handle=await open(temp,'wx',0o600);
        try{await handle.writeFile(JSON.stringify(saved));await handle.sync();}finally{await handle.close();}
        await rename(temp,path);
      }finally{await rm(temp,{force:true});}
      return saved;
    });
    const tail=pending.then(()=>{},()=>{});writes.set(path,tail);
    try{return await pending;}finally{if(writes.get(path)===tail)writes.delete(path);}
  }};
}
