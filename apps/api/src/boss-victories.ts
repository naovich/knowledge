import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {ApiError} from './model.ts';

/**
 * E14-US04: chapter bosses the learner beat (E6-US10), one entry per chapter: its latest victory. Only a victory is
 * kept: it grants a reward (XP once per chapter, badges) that stays findable. A defeat leaves no trace, as before.
 */
export type BossVictory={bossId:string;domainId:string;courseId:string;chapterId:string;chapter:string;score:number;total:number;at:string};
/** `add` tells whether this is the chapter's first victory, the one that earns the reward. */
export type BossVictoryStore={list():Promise<BossVictory[]>;add(victory:BossVictory):Promise<{first:boolean}>};
export const maxBossVictories=1_000;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const count=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=100;
const unreadable=()=>new ApiError(422,'BOSS_VICTORIES_UNREADABLE','Les boss vaincus enregistrés sont illisibles. Rien n’a été modifié.');
const writes=new Map<string,Promise<void>>();

export function readBossVictory(value:unknown):BossVictory{
  if(!record(value)||Object.keys(value).length!==8||typeof value.bossId!=='string'||!uuid.test(value.bossId)||
    typeof value.domainId!=='string'||!uuid.test(value.domainId)||typeof value.courseId!=='string'||!uuid.test(value.courseId)||
    typeof value.chapterId!=='string'||!uuid.test(value.chapterId)||typeof value.chapter!=='string'||!value.chapter.trim()||value.chapter.length>250||
    !count(value.score)||!count(value.total)||value.score>value.total||typeof value.at!=='string'||!Number.isFinite(Date.parse(value.at)))throw unreadable();
  return {bossId:value.bossId,domainId:value.domainId,courseId:value.courseId,chapterId:value.chapterId,chapter:value.chapter,
    score:value.score,total:value.total,at:value.at};
}

export async function makeBossVictoryStore(dataDir:string):Promise<BossVictoryStore>{
  const dir=join(await realpath(dataDir),'boss-victories');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if(!info.isDirectory()||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw unreadable();
  const path=join(dir,'victories.json');
  async function list():Promise<BossVictory[]>{
    try{
      const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>1024*1024||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile()));
        if(!Array.isArray(value)||value.length>maxBossVictories)throw unreadable();
        return value.map(readBossVictory);
      }finally{await handle.close();}
    }catch(error){if(record(error)&&error.code==='ENOENT')return [];throw unreadable();}
  }
  return {list,async add(raw){
    const victory=readBossVictory(raw);
    const pending=(writes.get(path)??Promise.resolve()).then(async()=>{
      const current=await list();
      const earlier=current.find(item=>item.chapterId===victory.chapterId);
      if(earlier?.bossId===victory.bossId)return {first:false};
      // One entry per chapter, so a replayed boss never pushes another chapter's reward out of the list.
      const next=[...current.filter(item=>item.chapterId!==victory.chapterId),victory];
      if(next.length>maxBossVictories)throw new ApiError(409,'BOSS_VICTORIES_FULL','La liste des boss vaincus est pleine.');
      const temp=join(dir,'.victories-'+randomUUID());
      try{
        const handle=await open(temp,'wx',0o600);
        try{await handle.writeFile(JSON.stringify(next));await handle.sync();}finally{await handle.close();}
        await rename(temp,path);
      }finally{await rm(temp,{force:true});}
      return {first:!earlier};
    });
    const tail=pending.then(()=>{},()=>{});writes.set(path,tail);
    try{return await pending;}finally{if(writes.get(path)===tail)writes.delete(path);}
  }};
}
