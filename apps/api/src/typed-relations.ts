import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import type { NotionLinkStore, NotionRef, NotionTarget } from './notion-links.ts';

const types = ['prerequisite','dependency','contradiction','deepening','source'] as const;
export type RelationType = typeof types[number];
type RelationFields = {id:string;type:RelationType;rationale:string;revision:number;createdAt:string;updatedAt:string};
type StoredRelation = RelationFields & {from:NotionRef;to:NotionRef};
export type TypedRelation = RelationFields & {
  target:Omit<NotionTarget,'sources'>;
  direction:'outgoing'|'incoming'|'symmetric';
};

const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid=(value:unknown):value is string=>typeof value==='string' && idPattern.test(value);
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value && typeof value==='object' && !Array.isArray(value));
const only=(value:Record<string,unknown>,allowed:readonly string[])=>Object.keys(value).every(key=>allowed.includes(key));
const positive=(value:unknown):value is number=>typeof value==='number' && Number.isSafeInteger(value) && value>=1;
const instant=(value:unknown):value is string=>typeof value==='string' && Number.isFinite(Date.parse(value));
export const isRelationType=(value:unknown):value is RelationType=>typeof value==='string' && (types as readonly string[]).includes(value);
const reason=(value:unknown):value is string=>typeof value==='string' && value.isWellFormed() && value.length<=4000 &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const isRef=(value:unknown):value is NotionRef=>record(value) && only(value,['domainId','courseId','sectionId','notionId']) &&
  uuid(value.domainId) && uuid(value.courseId) && uuid(value.sectionId) && uuid(value.notionId);
const key=(ref:NotionRef)=>[ref.domainId,ref.courseId,ref.sectionId,ref.notionId].join('/');
const identity=(relation:StoredRelation)=>[relation.type,key(relation.from),key(relation.to)].join(':');
const invalid=()=>new ApiError(400,'INVALID_TYPED_RELATION','Choisis une notion, un type de relation et une justification facultative de 4 000 caractères maximum.');
const missing=()=>new ApiError(404,'TYPED_RELATION_NOT_FOUND','Cette relation n’existe pas pour cette notion.');
const stale=()=>new ApiError(409,'STALE_REVISION','Cette relation a changé. Recharge-la avant de réessayer.');
const corrupt=()=>new ApiError(422,'TYPED_RELATIONS_UNREADABLE','Les relations typées enregistrées sont illisibles.');
const capacity=()=>new ApiError(409,'TYPED_RELATIONS_CAPACITY','Le stockage local des relations typées a atteint sa limite.');
const MAX_RELATIONS=5000, MAX_BYTES=16*1024*1024, MAX_VISIBLE=100;
const queues=new Map<string,Promise<void>>();

function isStored(value:unknown):value is StoredRelation {
  return record(value) && only(value,['id','from','to','type','rationale','revision','createdAt','updatedAt']) &&
    uuid(value.id) && isRef(value.from) && isRef(value.to) && value.from.notionId!==value.to.notionId &&
    isRelationType(value.type) && (value.type!=='contradiction'||key(value.from)<key(value.to)) &&
    reason(value.rationale) && positive(value.revision) && instant(value.createdAt) && instant(value.updatedAt);
}
const other=(entry:StoredRelation,current:NotionRef) => key(current)===key(entry.from)?entry.to:key(current)===key(entry.to)?entry.from:undefined;
function view(entry:StoredRelation,current:NotionRef,{sources:_unused,...target}:NotionTarget):TypedRelation {
  return {id:entry.id,type:entry.type,target,rationale:entry.rationale,revision:entry.revision,
    createdAt:entry.createdAt,updatedAt:entry.updatedAt,
    direction:entry.type==='contradiction'?'symmetric':key(entry.from)===key(current)?'outgoing':'incoming'};
}
/** Orient all logical edges from required notion to dependent notion. */
function logical(entry:Pick<StoredRelation,'type'|'from'|'to'>):[NotionRef,NotionRef]|undefined {
  if(entry.type==='prerequisite')return [entry.from,entry.to];
  if(entry.type==='dependency')return [entry.to,entry.from];
}

export async function makeTypedRelationStore(root:string, notions:Pick<NotionLinkStore,'resolve'>) {
  const parent=await realpath(root);
  const dir=join(parent,'typed-notion-relations');
  await mkdir(dir,{mode:0o700}).catch(error=>{ if(!record(error)||error.code!=='EEXIST')throw error; });
  const stat=await lstat(dir);
  if(!stat.isDirectory() || (stat.mode&0o077)!==0 || (process.getuid && stat.uid!==process.getuid()))
    throw new Error('Dossier local de relations non privé.');
  const snapshot=join(dir,'relations.json');

  async function read():Promise<StoredRelation[]> {
    try {
      const file=await open(snapshot,constants.O_RDONLY|constants.O_NOFOLLOW);
      try {
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>MAX_BYTES||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
        const value:unknown=JSON.parse(await file.readFile('utf8'));
        if(!record(value)||value.schema!==1||!Array.isArray(value.relations)||value.relations.length>MAX_RELATIONS||
          !value.relations.every(isStored)||new Set(value.relations.map(entry=>entry.id)).size!==value.relations.length||
          new Set(value.relations.map(identity)).size!==value.relations.length)throw corrupt();
        return value.relations;
      } finally {await file.close();}
    } catch(error) {
      if(error instanceof SyntaxError||(record(error)&&error.code==='ELOOP'))throw corrupt();
      if(record(error)&&error.code==='ENOENT')return [];
      throw error;
    }
  }

  async function persist(entries:StoredRelation[]) {
    const data=JSON.stringify({schema:1,relations:entries});
    if(entries.length>MAX_RELATIONS||Buffer.byteLength(data)>MAX_BYTES)throw capacity();
    const temp=join(dir,'.relation-'+randomUUID());
    try {
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(data);await file.sync();}finally{await file.close();}
      await rename(temp,snapshot);
    } finally {await rm(temp,{force:true});}
  }

  async function write<T>(mutate:(entries:StoredRelation[])=>Promise<{changed:boolean;value:T}>):Promise<T> {
    const pending=(queues.get(snapshot)??Promise.resolve()).then(async()=>{
      const entries=await read();
      const {changed,value}=await mutate(entries);
      if(changed)await persist(entries);
      return value;
    });
    const tail=pending.then(()=>{},()=>{});
    queues.set(snapshot,tail);
    try{return await pending;}finally{if(queues.get(snapshot)===tail)queues.delete(snapshot);}
  }

  async function resolve(ref:NotionRef) {
    if(!isRef(ref))throw invalid();
    return await notions.resolve(ref);
  }
  async function findActive(ref:NotionRef) {
    try{return await resolve(ref);}
    catch(error){if(error instanceof ApiError&&error.status===404)return undefined;throw error;}
  }
  function scopedEntry(entries:StoredRelation[],current:NotionRef,id:string) {
    const position=uuid(id)?entries.findIndex(entry=>entry.id===id):-1;
    const entry=entries[position], target=entry&&other(entry,current);
    if(!entry||!target)throw missing();
    return {entry,target,position};
  }

  // Include retained edges even if their notion is archived; restoring a notion
  // must not introduce a cycle that our create path had silently overlooked.
  function ensureAcyclic(proposed:StoredRelation,entries:StoredRelation[]) {
    const edge=logical(proposed);
    if(!edge)return;
    const [required,dependent]=edge;
    const start=key(dependent), destination=key(required);
    const outgoing=new Map<string,NotionRef[]>();
    for(const entry of entries){
      const pair=logical(entry);
      if(!pair)continue;
      const from=key(pair[0]), next=outgoing.get(from)??[];
      next.push(pair[1]); outgoing.set(from,next);
    }
    const seen=new Set([start]);
    const stack=[dependent];
    while(stack.length){
      const at=stack.pop()!;
      for(const next of outgoing.get(key(at))??[]){
        const nextKey=key(next);
        if(nextKey===destination)
          throw new ApiError(409,'TYPED_RELATION_CYCLE','Cette relation créerait un cycle de prérequis ou de dépendances.');
        if(seen.has(nextKey))continue;
        seen.add(nextKey);
        if(outgoing.has(nextKey))stack.push(next);
      }
    }
  }
  return {
    async requireActive(id:string) {
      const relation=uuid(id)?(await read()).find(entry=>entry.id===id):undefined;
      if(!relation || !await findActive(relation.from) || !await findActive(relation.to))throw missing();
      return {id:relation.id};
    },
    async graphRecords(type?:RelationType) {
      return (await read()).filter(entry=>!type||entry.type===type)
        .map(({id,from,to,type,rationale})=>({id,from,to,type,rationale}));
    },
    async list(current:NotionRef,filter?:string) {
      if(filter!==undefined&&!isRelationType(filter))throw invalid();
      await resolve(current);
      const relations:TypedRelation[]=[];
      const resolved=new Map<string,Promise<NotionTarget|undefined>>();
      for(const entry of await read()){
        if(filter&&entry.type!==filter)continue;
        const ref=other(entry,current);
        if(!ref)continue;
        const refKey=key(ref), target=resolved.get(refKey)??findActive(ref);
        resolved.set(refKey,target);
        const active=await target;
        if(!active)continue;
        if(relations.length===MAX_VISIBLE)return {relations,truncated:true};
        relations.push(view(entry,current,active));
      }
      return {relations,truncated:false};
    },
    async create(current:NotionRef,input:unknown){
      if(!isRef(current)||!record(input)||!only(input,['type','target','rationale'])||!isRef(input.target)||!isRelationType(input.type)||
        (input.rationale!==undefined&&!reason(input.rationale)))throw invalid();
      const {target,type,rationale=''}=input;
      if(current.notionId===target.notionId)
        throw new ApiError(400,'SELF_TYPED_RELATION','Une notion ne peut pas être liée à elle-même.');
      return await write(async entries=>{
        await resolve(current);
        const active=await resolve(target);
        const flip=type==='contradiction'&&key(current)>key(target);
        const now=new Date().toISOString();
        const entry={id:randomUUID(),type,rationale,from:flip?target:current,to:flip?current:target,revision:1,createdAt:now,updatedAt:now};
        if(entries.some(existing=>identity(existing)===identity(entry)))
          throw new ApiError(409,'DUPLICATE_TYPED_RELATION','Cette relation typée existe déjà.');
        ensureAcyclic(entry,entries);
        entries.unshift(entry);
        return {changed:true,value:view(entry,current,active)};
      });
    },
    async update(current:NotionRef,id:string,input:unknown) {
      if(!record(input)||!only(input,['rationale','expectedRevision'])||!reason(input.rationale)||!positive(input.expectedRevision))throw invalid();
      const {rationale,expectedRevision}=input;
      return await write(async entries=>{
        await resolve(current);
        const {entry,position,target}=scopedEntry(entries,current,id);
        if(entry.revision!==expectedRevision)throw stale();
        const active=await resolve(target);
        if(entry.rationale===rationale)return {changed:false,value:view(entry,current,active)};
        const next={...entry,rationale,revision:entry.revision+1,updatedAt:new Date().toISOString()};
        entries[position]=next;
        return {changed:true,value:view(next,current,active)};
      });
    },
    async remove(current:NotionRef,id:string,input:unknown){
      if(!record(input)||!only(input,['expectedRevision'])||!positive(input.expectedRevision))throw invalid();
      const {expectedRevision}=input;
      return await write(async entries=>{
        await resolve(current);
        const {entry,position}=scopedEntry(entries,current,id);
        if(entry.revision!==expectedRevision)throw stale();
        entries.splice(position,1);
        return {changed:true,value:{deleted:true as const}};
      });
    },
  };
}

export type TypedRelationStore = Awaited<ReturnType<typeof makeTypedRelationStore>>;
