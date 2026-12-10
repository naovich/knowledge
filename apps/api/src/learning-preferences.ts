import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {courseLevels,type CourseLevel} from './courses.ts';
import {ApiError} from './model.ts';

export const learningGoals=['exam','work','project','culture','maintenance'] as const;
export type LearningGoal=typeof learningGoals[number];
/** E14-US07: the gamification universe; unset means the classic one. */
export const gamificationThemes=['classic','adventure','space','garden'] as const;
export type GamificationTheme=typeof gamificationThemes[number];
const theme=(value:unknown):value is GamificationTheme=>typeof value==='string'&&gamificationThemes.some(item=>item===value);
const studyChoices={
  format:['adaptive','flashcard','ordered_steps','open_question','quiz_single_choice'],
  pace:['short','regular','extended'],
  language:['fr','en','es'],
  detail:['concise','standard','detailed'],
  feedback:['step','end'],
} as const;
type StudySettings={ [K in keyof typeof studyChoices]?: (typeof studyChoices)[K][number] };
type StudyPatch={ [K in keyof StudySettings]?: StudySettings[K]|null };
export type LearningPreferences={startingLevel:CourseLevel|null;goals:LearningGoal[];study?:StudySettings;theme?:GamificationTheme;revision:number;updatedAt:string|null};
export type LearningPreferencesStore={get():Promise<LearningPreferences>;patch(input:unknown):Promise<LearningPreferences>};
export const defaultLearningPreferences=():LearningPreferences=>({startingLevel:null,goals:[],revision:0,updatedAt:null});
const level=(value:unknown):value is CourseLevel|null=>value===null||(typeof value==='string'&&courseLevels.some(level=>level===value));
const validGoals=(value:unknown):value is LearningGoal[]=>Array.isArray(value)&&value.length<=learningGoals.length&&
  value.every(goal=>learningGoals.includes(goal))&&new Set(value).size===value.length;
const canonicalGoals=(goals:LearningGoal[])=>learningGoals.filter(goal=>goals.includes(goal));
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const studyEntries=Object.entries(studyChoices);
function validStudy(value:unknown):value is StudySettings;
function validStudy(value:unknown,allowClear:true):value is StudyPatch;
function validStudy(value:unknown,allowClear=false):boolean {
  return record(value)&&Object.entries(value).every(([key,choice])=>
    studyEntries.some(([group,allowed])=>group===key&&
      ((allowClear&&choice===null)||(allowed as readonly unknown[]).includes(choice))));
}
function mergeStudy(current:StudySettings,changes:StudyPatch){
  const merged={...current,...changes};
  return Object.fromEntries(studyEntries.flatMap(([key])=>{
    const value=merged[key as keyof StudySettings];
    return typeof value==='string'?[[key,value]]:[];
  })) as StudySettings;
}
const revision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const unreadable=()=>new ApiError(422,'PREFERENCES_UNREADABLE','Les préférences enregistrées sont illisibles. Elles n’ont pas été modifiées.');
const writes=new Map<string,Promise<void>>();

export function readLearningPreferencesSnapshot(value:unknown):LearningPreferences {
  if(!record(value)||!level(value.startingLevel)||!revision(value.revision)||value.revision<1||
    (value.goals!==undefined&&!validGoals(value.goals))||(value.study!==undefined&&!validStudy(value.study))||
    (value.theme!==undefined&&!theme(value.theme))||
    typeof value.updatedAt!=='string'||!Number.isFinite(Date.parse(value.updatedAt)))throw unreadable();
  return {startingLevel:value.startingLevel,goals:canonicalGoals(value.goals??[]),
    ...(value.study?{study:mergeStudy({},value.study)}:{}),...(value.theme?{theme:value.theme}:{}),revision:value.revision,updatedAt:value.updatedAt};
}

export function readLearningPreferencesPatch(raw:unknown) {
  if(!record(raw)||Object.keys(raw).some(key=>!['startingLevel','goals','study','theme','expectedRevision'].includes(key))||
    !revision(raw.expectedRevision)||(raw.startingLevel===undefined&&raw.goals===undefined&&raw.study===undefined&&raw.theme===undefined)||
    (raw.theme!==undefined&&raw.theme!==null&&!theme(raw.theme))||
    (raw.startingLevel!==undefined&&!level(raw.startingLevel))||(raw.goals!==undefined&&!validGoals(raw.goals))||
    (raw.study!==undefined&&(!validStudy(raw.study,true)||!Object.keys(raw.study).length)))
    throw new ApiError(400,'INVALID_PREFERENCES','Choisis un niveau, des objectifs, des réglages de séance ou un thème valides et indique la révision actuelle.');
  return {startingLevel:raw.startingLevel,goals:raw.goals,study:raw.study,theme:raw.theme as GamificationTheme|null|undefined,expectedRevision:raw.expectedRevision};
}

export function nextLearningPreferences(current:LearningPreferences,{startingLevel,goals,study,theme:nextTheme,expectedRevision}:ReturnType<typeof readLearningPreferencesPatch>):LearningPreferences {
  if(current.revision!==expectedRevision)
    throw new ApiError(409,'PREFERENCES_CHANGED','Les préférences ont changé dans un autre onglet. Relis les choix actuels avant de modifier de nouveau.');
  const nextLevel=startingLevel===undefined?current.startingLevel:startingLevel;
  const nextGoals=goals===undefined?current.goals:canonicalGoals(goals);
  const nextStudy=mergeStudy(current.study??{},study??{});
  // The classic theme is the default: choosing it stores nothing.
  const chosenTheme=nextTheme===undefined?current.theme:nextTheme==='classic'?undefined:nextTheme??undefined;
  if(current.startingLevel===nextLevel&&current.goals.join('|')===nextGoals.join('|')&&
    JSON.stringify(current.study??{})===JSON.stringify(nextStudy)&&current.theme===chosenTheme)return current;
  if(!revision(current.revision+1))throw unreadable();
  return {startingLevel:nextLevel,goals:nextGoals,...(Object.keys(nextStudy).length?{study:nextStudy}:{}),
    ...(chosenTheme?{theme:chosenTheme}:{}),revision:current.revision+1,updatedAt:new Date().toISOString()};
}


export async function makeLearningPreferences(dataDir:string):Promise<LearningPreferencesStore>{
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
        return readLearningPreferencesSnapshot(value);
      }finally{await handle.close();}
    }catch(error){if(record(error)&&error.code==='ENOENT')return defaultLearningPreferences();throw unreadable();}
  }

  return {get,async patch(raw:unknown){
    const patch=readLearningPreferencesPatch(raw);
    const pending=(writes.get(path)??Promise.resolve()).then(async()=>{
      const current=await get();
      const saved=nextLearningPreferences(current,patch);
      if(saved===current)return current;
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
