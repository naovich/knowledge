import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import { sourceIdPattern } from './storage.ts';
import type { Summary } from './summaries.ts';

const reasons=['inaccurate','unsafe','inappropriate','off_topic','biased','other'] as const;
type Reason=typeof reasons[number];
type Input={version:string;reason:Reason;comment?:string};
type Stored=Input&{id:string;sourceId:string;createdAt:string};
type Feedback=Pick<Stored,'id'|'reason'|'createdAt'>&{status:'recorded_locally'};
const maxComment=1500,maxRecords=1000,maxBytes=2*1024*1024;
const hashPattern=/^[a-f0-9]{64}$/;
const uuid=(value:unknown):value is string=>typeof value==='string'&&sourceIdPattern.test(value);
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const only=(value:Record<string,unknown>,keys:readonly string[])=>Object.keys(value).every(key=>keys.includes(key));
const reasonKnown=(value:unknown): value is Reason=>typeof value==='string'&&(reasons as readonly string[]).includes(value);
const validComment=(value:unknown):value is string=>typeof value==='string'&&value.length<=maxComment&&value.isWellFormed()&&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const instant=(value:unknown):value is string=>typeof value==='string'&&value.length===24&&Number.isFinite(Date.parse(value));
const queues=new Map<string,Promise<void>>();
const invalid=()=>new ApiError(400,'INVALID_SUMMARY_FEEDBACK','Choisis un motif et ajoute au besoin un commentaire de 1 500 caractères maximum. Un commentaire est obligatoire pour « Autre ».');
const missing=()=>new ApiError(404,'SUMMARY_NOT_FOUND','Le résumé à signaler n’est plus disponible.');
const stale=()=>new ApiError(409,'STALE_SUMMARY_VERSION','Ce résumé a changé. Recharge le résumé avant de le signaler.');
const corrupt=()=>new ApiError(422,'SUMMARY_FEEDBACK_UNREADABLE','Les signalements locaux sont illisibles.');
const capacity=()=>new ApiError(409,'SUMMARY_FEEDBACK_CAPACITY','Le journal local des signalements a atteint sa limite.');

export function feedbackVersion(id:string,summary:Summary):string|undefined {
  if(summary.status==='empty'||!summary.text.trim())return undefined;
  const {status,text,citations,flags,length,mode,createdAt}=summary;
  const {unit,value,tolerancePercent,isDefault,actual,minimum,maximum,withinTolerance}=length;
  // Include all normalized fields and the source scope, without retaining their values separately.
  return createHash('sha256').update('knowledge-summary-feedback/v1\0')
    .update(JSON.stringify([id,status,text,citations.map(({blockId,page})=>[blockId,page??null]),flags,
      [unit,value,tolerancePercent,isDefault,actual,minimum,maximum,withinTolerance],mode,createdAt])).digest('hex');
}
export function attachFeedbackVersion<T extends {summary:Summary|null}>(id:string,result:T){
  const version=result.summary?feedbackVersion(id,result.summary):undefined;
  return version?{...result,summary:{...result.summary!,feedbackVersion:version}}:result;
}
function normalizedInput(input:unknown):Input {
  if(!record(input)||!only(input,['version','reason','comment'])||typeof input.version!=='string'||
    !hashPattern.test(input.version)||!reasonKnown(input.reason)||(input.comment!==undefined&&!validComment(input.comment)))throw invalid();
  const comment=typeof input.comment==='string'?input.comment.trim().normalize('NFC'):'';
  if(!validComment(comment)||(input.reason==='other'&&!comment))throw invalid();
  return {version:input.version,reason:input.reason,...(comment?{comment}:{})};
}
function isStored(value:unknown):value is Stored {
  return record(value)&&only(value,['id','sourceId','version','reason','comment','createdAt'])&&uuid(value.id)&&uuid(value.sourceId)&&
    typeof value.version==='string'&&hashPattern.test(value.version)&&reasonKnown(value.reason)&&
    (value.comment===undefined?value.reason!=='other':validComment(value.comment)&&!!value.comment&&value.comment===value.comment.trim().normalize('NFC'))&&
    instant(value.createdAt);
}
const key=(row:Pick<Stored,'sourceId'|'version'|'reason'|'comment'>)=>JSON.stringify([row.sourceId,row.version,row.reason,row.comment??'']);
function view({id,reason,createdAt}:Stored):Feedback{return {id,reason,createdAt,status:'recorded_locally'};}

const sourceBusy=()=>new ApiError(409,'SUMMARY_SOURCE_BUSY','Cette source est en cours de préparation, de génération ou de signalement. Réessaie dans un instant.');
type SourceAction='summary'|'feedback';
/** The API shares this process-local reservation with its S1 preparation writer.
 * Multiple feedback attempts for the same source may queue at the feedback store,
 * but the final release remains after each durable commit. */
export function makeSummarySourceReservations(isPreparing:(id:string)=>boolean){
  const active=new Map<string,{action:SourceAction;count:number}>();
  return {
    assertCanPrepare(id:string){if(active.has(id))throw sourceBusy();},
    async run<T>(id:string,action:SourceAction,run:()=>Promise<T>):Promise<T>{
      const lock=active.get(id);
      if(lock?.action==='summary'&&action==='summary')
        throw new ApiError(409,'SUMMARY_IN_PROGRESS','Un résumé de cette source est déjà en cours.');
      if(isPreparing(id)||(lock&&(lock.action!==action||lock.count>=8)))throw sourceBusy();
      const reservation=lock??{action,count:0};
      reservation.count++;
      active.set(id,reservation);
      try{return await run();}
      finally{if(--reservation.count===0)active.delete(id);}
    },
  };
}

export async function makeSummaryFeedbackStore(dataDir:string,readSummary:(id:string)=>Promise<{summary:Summary|null}>,
  requireSource:(id:string)=>Promise<unknown>){
  const dir=join(await realpath(dataDir),'summary-feedback');
  await mkdir(dir,{mode:0o700}).catch(error=>{if(!record(error)||error.code!=='EEXIST')throw error;});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
    throw new Error('Dossier local des signalements non privé.');
  const location=join(dir,'feedback.json');

  async function read():Promise<Stored[]> {
    try {
      const file=await open(location,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try {
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>maxBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
        const value:unknown=JSON.parse(await file.readFile('utf8'));
        if(!record(value)||!only(value,['schema','entries'])||value.schema!==1||!Array.isArray(value.entries)||
          value.entries.length>maxRecords||!value.entries.every(isStored)||
          new Set(value.entries.map(item=>item.id)).size!==value.entries.length||
          new Set(value.entries.map(key)).size!==value.entries.length)throw corrupt();
        return value.entries;
      }finally{await file.close();}
    }catch(error){
      if(error instanceof SyntaxError||(record(error)&&error.code==='ELOOP'))throw corrupt();
      if(record(error)&&error.code==='ENOENT')return [];
      throw error;
    }
  }

  async function persist(entries:Stored[]) {
    const data=JSON.stringify({schema:1,entries});
    if(entries.length>maxRecords||Buffer.byteLength(data)>maxBytes)throw capacity();
    const temporary=join(dir,'.feedback-'+randomUUID());
    try {
      const file=await open(temporary,'wx',0o600);
      try{await file.writeFile(data);await file.sync();}finally{await file.close();}
      await rename(temporary,location);
    }finally{await rm(temporary,{force:true});}
  }

  return {async create(id:string,object:unknown){
    if(!uuid(id))throw missing();
    const input=normalizedInput(object);
    const pending=(queues.get(location)??Promise.resolve()).then(async()=>{
      const entries=await read();
      const candidate={...input,sourceId:id};
      const identity=key(candidate);
      const duplicate=entries.find(item=>key(item)===identity);
      if(duplicate){
        // This only returns a previously accepted receipt for this exact source and payload.
        await requireSource(id);
        return view(duplicate);
      }
      const {summary}=await readSummary(id);
      const current=summary?feedbackVersion(id,summary):undefined;
      if(!current)throw missing();
      if(current!==input.version)throw stale();

      const item:Stored={...candidate,id:randomUUID(),createdAt:new Date().toISOString()};
      await persist([...entries,item]);
      return view(item);
    });
    const tail=pending.then(()=>{},()=>{});
    queues.set(location,tail);
    try{return await pending;}finally{if(queues.get(location)===tail)queues.delete(location);}
  }};
}
