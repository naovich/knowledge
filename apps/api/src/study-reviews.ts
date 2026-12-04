import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {historyWindow} from './history-window.ts';
import {ApiError} from './model.ts';
import type {NotionRef} from './notion-links.ts';

const reasons=['objectif','echeance','entretien'] as const;
type Reason=typeof reasons[number];
type Assessment='again'|'recalled';
export type ReviewSession={id:string;occurredAt:string;assessment:Assessment;nextDueDate:string;responseNote?:string};
export type ReviewAdjustment={id:string;occurredAt:string;previousDueDate:string;dueDate:string;atRevision:number};
type Context={notionName:string;domainName:string;courseName:string;sectionName:string};
type BasePlan=Context&{id:string;target:NotionRef;dueDate:string;reason:Reason;revision:number;createdAt:string;sessions:ReviewSession[]};
type StoredPlan=BasePlan&{adjustments:ReviewAdjustment[]};
type ReviewPlan=StoredPlan&{available:boolean};
const uid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid=(value:unknown):value is string=>typeof value==='string'&&uid.test(value);
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const keys=(value:Record<string,unknown>,fields:string[])=>Object.keys(value).length===fields.length&&Object.keys(value).every(key=>fields.includes(key));
const date=(value:unknown):value is string=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01')return false;
  const time=Date.parse(value+'T00:00:00.000Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
};
const instant=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const reason=(v:unknown):v is Reason=>typeof v==='string'&&(reasons as readonly string[]).includes(v);
const outcome=(v:unknown):v is Assessment=>v==='again'||v==='recalled';
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1;
const target=(v:unknown):v is NotionRef=>record(v)&&keys(v,['domainId','courseId','sectionId','notionId'])&&
  uuid(v.domainId)&&uuid(v.courseId)&&uuid(v.sectionId)&&uuid(v.notionId);
const label=(v:unknown):v is string=>typeof v==='string'&&Boolean(v.trim())&&v.length<=250;
const context=(v:unknown):v is Context=>record(v)&&label(v.notionName)&&label(v.domainName)&&label(v.courseName)&&label(v.sectionName);
const note=(value:unknown):value is string=>typeof value==='string'&&value.length<=1500&&value.isWellFormed()&&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value);
const session=(v:unknown):v is ReviewSession=>record(v)&&
  keys(v,Object.hasOwn(v,'responseNote')?['id','occurredAt','assessment','nextDueDate','responseNote']:['id','occurredAt','assessment','nextDueDate'])&&
  uuid(v.id)&&instant(v.occurredAt)&&outcome(v.assessment)&&date(v.nextDueDate)&&
  (!Object.hasOwn(v,'responseNote')||(note(v.responseNote)&&v.responseNote.length>0&&v.responseNote.trim()===v.responseNote));
const adjustment=(v:unknown):v is ReviewAdjustment=>record(v)&&
  keys(v,['id','occurredAt','previousDueDate','dueDate','atRevision'])&&uuid(v.id)&&instant(v.occurredAt)&&
  date(v.previousDueDate)&&date(v.dueDate)&&v.dueDate>v.previousDueDate&&revision(v.atRevision)&&v.atRevision>=2;
const plansLimit=600,sessionsLimit=250,adjustmentsLimit=250,storeLimit=8*1024*1024;
const invalid=(msg='Choisis une notion, une date et une raison de révision valides.')=>new ApiError(400,'INVALID_STUDY_REVIEW',msg);
const missing=()=>new ApiError(404,'STUDY_REVIEW_NOT_FOUND','Ce planning de révision n’existe pas.');
const conflict=()=>new ApiError(409,'STALE_STUDY_REVIEW','Ce planning a changé. Recharge-le avant de reprendre ta modification.');
const unavailable=()=>new ApiError(422,'STUDY_REVIEWS_UNREADABLE','Le planning local est illisible.');
const writes=new Map<string,Promise<void>>();

const baseKeys=['id','target','dueDate','reason','revision','createdAt','sessions','notionName','domainName','courseName','sectionName'];
function base(v:unknown,version:number):v is BasePlan {
  return record(v)&&keys(v,version===1?baseKeys:[...baseKeys,'adjustments'])&&
    uuid(v.id)&&target(v.target)&&date(v.dueDate)&&reason(v.reason)&&revision(v.revision)&&instant(v.createdAt)&&
    Array.isArray(v.sessions)&&v.sessions.length<=sessionsLimit&&v.sessions.every(session)&&
    new Set(v.sessions.map(s=>s.id)).size===v.sessions.length&&context(v);
}
function decodePlan(v:unknown,version:number):StoredPlan {
  if(!base(v,version))throw unavailable();
  const adjustments:unknown=version===1?[]:(v as BasePlan&{adjustments:unknown}).adjustments;
  if(!Array.isArray(adjustments)||adjustments.length>adjustmentsLimit||!adjustments.every(adjustment)||
    new Set([...v.sessions.map(s=>s.id),...adjustments.map(a=>a.id)]).size!==v.sessions.length+adjustments.length||
    v.revision!==v.sessions.length+adjustments.length+1)throw unavailable();
  let nextDate:string|undefined,si=0,ai=0;
  // Session revisions occupy the gaps between explicit adjustment revisions.
  for(let n=2;n<=v.revision;n++){
    const change=adjustments[ai];
    if(change?.atRevision===n){
      if(nextDate!==undefined&&nextDate!==change.previousDueDate)throw unavailable();
      nextDate=change.dueDate;ai++;
    }else{
      const completed=v.sessions[si++];
      if(!completed)throw unavailable();
      nextDate=completed.nextDueDate;
    }
  }
  if(si!==v.sessions.length||ai!==adjustments.length||(nextDate!==undefined&&nextDate!==v.dueDate))throw unavailable();
  return {...v,adjustments};
}
async function privateDir(path:string) {
  await mkdir(path,{mode:0o700,recursive:true});
  const stat=await lstat(path);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unavailable();
}
function contextValue(resolved:Context|null,plan:StoredPlan):ReviewPlan {
  return {...plan,...(resolved??{}),available:resolved!==null};
}

/** Local personal agenda, not an assessment engine. Never mutates notions and never sends notifications. */
export async function makeStudyReviewStore(root:string,resolveTarget:(target:NotionRef)=>Promise<Context>) {
  await privateDir(root);
  const dir=join(await realpath(root),'study-reviews');
  await privateDir(dir);
  const path=join(dir,'plans.json');

  async function load():Promise<StoredPlan[]> {
    try {
      const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
      try {
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>storeLimit||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unavailable();
        const raw:unknown=JSON.parse(await file.readFile('utf8'));
        if(!record(raw)||(raw.schemaVersion!==1&&raw.schemaVersion!==2)||!Array.isArray(raw.plans)||raw.plans.length>plansLimit)
          throw unavailable();
        const plans=raw.plans.map((value:unknown)=>decodePlan(value,raw.schemaVersion as number));
        if(new Set(plans.map(value=>value.id)).size!==plans.length||new Set(plans.map(value=>value.target.notionId)).size!==plans.length)
          throw unavailable();
        return plans;
      } finally {await file.close();}
    } catch(error) {
      if(record(error)&&error.code==='ENOENT')return [];
      if(error instanceof SyntaxError)throw unavailable();
      throw error;
    }
  }

  async function persist(plans:StoredPlan[]) {
    const payload=JSON.stringify({schemaVersion:2,plans});
    if(Buffer.byteLength(payload)>storeLimit)throw new ApiError(409,'STUDY_REVIEW_CAPACITY','Le planning local a atteint sa limite.');
    const temp=join(dir,'.review-'+randomUUID());
    try {
      const file=await open(temp,'wx',0o600);
      try {await file.writeFile(payload);await file.sync();} finally {await file.close();}
      await rename(temp,path);
    } finally {await rm(temp,{force:true});}
  }

  async function write<T>(mutate:(plans:StoredPlan[])=>Promise<{value:T;changed:boolean}>) {
    const pending=(writes.get(path)??Promise.resolve()).then(async()=>{
      const plans=await load();
      const {value,changed}=await mutate(plans);
      if(changed)await persist(plans);
      return value;
    });
    const tail=pending.then(()=>undefined,()=>undefined);
    writes.set(path,tail);
    try {return await pending;} finally {if(writes.get(path)===tail)writes.delete(path);}
  }

  async function resolve(current:NotionRef) {
    try {
      const result=await resolveTarget(current);
      if(!context(result))throw unavailable();
      return result;
    } catch(error) {
      if(error instanceof ApiError&&error.status===404)return null;
      throw error;
    }
  }

  return {
    resolveTarget:resolve,
    async history(limit:number) {
      const window=historyWindow<Omit<ReviewSession,'responseNote'>&{planId:string;target:NotionRef;notionName:string}>(limit);
      for(const plan of await load()){
        for(const {id,occurredAt,assessment,nextDueDate} of plan.sessions)
          window.add({id,occurredAt,assessment,nextDueDate,planId:plan.id,target:plan.target,notionName:plan.notionName});
      }
      return {events:window.values,partial:false};
    },
    async list():Promise<ReviewPlan[]> {
      const plans=(await load()).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
      const output:ReviewPlan[]=[];
      for(const row of plans)output.push(contextValue(await resolve(row.target),row));
      return output;
    },
    async create(input:unknown):Promise<ReviewPlan> {
      if(!record(input)||!keys(input,['target','dueDate','reason'])||!target(input.target)||!date(input.dueDate)||!reason(input.reason))throw invalid();
      const {target:ref,dueDate,reason:why}=input;
      return write(async plans=>{
        const labels=await resolve(ref);
        if(!labels)throw new ApiError(404,'STUDY_NOTION_NOT_FOUND','Cette notion n’existe plus à cet emplacement.');
        if(plans.some(plan=>plan.target.notionId===ref.notionId))throw new ApiError(409,'STUDY_REVIEW_EXISTS','Cette notion est déjà planifiée.');
        if(plans.length>=plansLimit)throw new ApiError(409,'STUDY_REVIEW_CAPACITY','Le planning local a atteint sa limite.');
        const added:StoredPlan={...labels,id:randomUUID(),target:ref,dueDate,reason:why,revision:1,createdAt:new Date().toISOString(),sessions:[],adjustments:[]};
        plans.push(added);
        return {value:contextValue(labels,added),changed:true};
      });
    },
    async postpone(id:string,input:unknown):Promise<ReviewPlan> {
      if(!uuid(id))throw missing();
      if(!record(input)||!keys(input,['expectedRevision','dueDate'])||!revision(input.expectedRevision)||!date(input.dueDate))
        throw invalid('Indique la nouvelle date et la révision actuelle du planning.');
      const {dueDate,expectedRevision}=input;
      return write(async plans=>{
        const index=plans.findIndex(row=>row.id===id);
        const plan=plans[index];
        if(!plan)throw missing();
        if(plan.revision!==expectedRevision)throw conflict();
        const labels=await resolve(plan.target);
        if(!labels)throw new ApiError(409,'STUDY_NOTION_NOT_FOUND','Cette notion n’est plus disponible à cet emplacement.');
        if(dueDate===plan.dueDate)return {value:contextValue(labels,plan),changed:false};
        if(dueDate<plan.dueDate)throw invalid('Le report doit choisir une date postérieure à la date actuelle.');
        if(plan.adjustments.length>=adjustmentsLimit)
          throw new ApiError(409,'STUDY_REVIEW_CAPACITY','L’historique des reports de cette notion a atteint sa limite.');
        const atRevision=plan.revision+1;
        const change:ReviewAdjustment={id:randomUUID(),occurredAt:new Date().toISOString(),previousDueDate:plan.dueDate,dueDate,atRevision};
        const next={...plan,...labels,revision:atRevision,dueDate,adjustments:[...plan.adjustments,change]};
        plans[index]=next;
        return {value:contextValue(labels,next),changed:true};
      });
    },
    async complete(id:string,input:unknown):Promise<ReviewPlan> {
      if(!uuid(id))throw missing();
      if(!record(input)||!keys(input,Object.hasOwn(input,'responseNote')?
        ['expectedRevision','assessment','nextDueDate','responseNote']:['expectedRevision','assessment','nextDueDate'])||!revision(input.expectedRevision)||
        !outcome(input.assessment)||!date(input.nextDueDate))throw invalid('Indique ton rappel et la prochaine date de révision.');
      const {assessment,nextDueDate,expectedRevision}=input;
      const rawNote=input.responseNote;
      if(Object.hasOwn(input,'responseNote')&&!note(rawNote))
        throw invalid('La note de réponse doit être un texte valide de 1 500 caractères maximum.');
      const responseNote=typeof rawNote==='string'?rawNote.trim():'';

      return write(async plans=>{
        const index=plans.findIndex(row=>row.id===id);
        const plan=plans[index];
        if(!plan)throw missing();
        if(plan.revision!==expectedRevision)throw conflict();
        const labels=await resolve(plan.target);
        if(!labels)throw new ApiError(409,'STUDY_NOTION_NOT_FOUND','Cette notion n’est plus disponible à cet emplacement.');
        if(plan.sessions.length>=sessionsLimit)throw new ApiError(409,'STUDY_REVIEW_CAPACITY','L’historique de cette notion a atteint sa limite.');
        const next={...plan,...labels,revision:plan.revision+1,dueDate:nextDueDate,
          sessions:[...plan.sessions,{id:randomUUID(),occurredAt:new Date().toISOString(),assessment,nextDueDate,
            ...(responseNote?{responseNote}:{})}]};
        plans[index]=next;
        return {value:contextValue(labels,next),changed:true};
      });
    },
  };
}

export type StudyReviewStore=Awaited<ReturnType<typeof makeStudyReviewStore>>;

export async function handleStudyReviewRequest(req:IncomingMessage,res:ServerResponse,
  store:Awaited<ReturnType<typeof makeStudyReviewStore>>,read:(req:IncomingMessage)=>Promise<unknown>) {
  const match=/^\/api\/study-reviews(?:\/([a-f0-9-]+)(?:\/(session))?)?$/.exec(req.url??'');
  if(!match)return false;
  function send(status:number,value:unknown) {
    const buffer=Buffer.from(JSON.stringify(value));
    res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':buffer.length,'cache-control':'no-store'});
    res.end(buffer);
  }
  const [,id,action]=match;
  if(!id&&req.method==='GET')send(200,{plans:await store.list()});
  else if(!id&&req.method==='POST')send(201,{plan:await store.create(await read(req))});
  else if(id&&action==='session'&&req.method==='POST')send(200,{plan:await store.complete(id,await read(req))});
  else if(id&&!action&&req.method==='PATCH')send(200,{plan:await store.postpone(id,await read(req))});
  else return false;
  return true;
}
