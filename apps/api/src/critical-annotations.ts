import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import type {IncomingMessage,ServerResponse} from 'node:http';

import {ApiError} from './model.ts';
import type {NotionLinkStore,NotionRef} from './notion-links.ts';

const types=['old_practice','potentially_outdated','contradiction','nuance','modern_alternative'] as const;
const statuses=['proposed','validated','ignored','archived'] as const;
type Type=typeof types[number];
type Status=typeof statuses[number];
export type CriticalAnnotation={id:string;type:Type;justification:string;status:Status;revision:number;createdAt:string;updatedAt:string};

const LIMIT=120, MAX_BYTES=1024*1024;
const uid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid=(value:unknown):value is string=>typeof value==='string'&&uid.test(value);
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const exactly=(value:Record<string,unknown>,keys:readonly string[])=>Object.keys(value).length===keys.length&&Object.keys(value).every(key=>keys.includes(key));
const known=<T extends string>(choices:readonly T[],value:unknown):value is T=>typeof value==='string'&&(choices as readonly string[]).includes(value);
const revision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=1;
const instant=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const justification=(value:unknown):value is string=>typeof value==='string'&&value.isWellFormed()&&value.length<=4000&&
  Boolean(value.trim())&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const fields=['domainId','courseId','sectionId','notionId'] as const;
const scopeKey=(ref:NotionRef)=>fields.map(field=>ref[field]).join('/');
const isScope=(value:unknown):value is NotionRef=>record(value)&&exactly(value,fields)&&fields.every(field=>uuid(value[field]));
const invalidScope=()=>new ApiError(400,'INVALID_CRITICAL_ANNOTATION_SCOPE','Choisis une notion avec son domaine, son cours et sa section.');
const invalid=()=>new ApiError(400,'INVALID_CRITICAL_ANNOTATION','Indique un type, une justification de 4 000 caractères maximum ou le statut et la révision actuels.');
const capacity=()=>new ApiError(409,'CRITICAL_ANNOTATION_CAPACITY','Cette notion a atteint sa limite locale d’annotations.');
const missing=()=>new ApiError(404,'CRITICAL_ANNOTATION_NOT_FOUND','Cette annotation n’existe pas pour cette notion.');
const stale=()=>new ApiError(409,'STALE_REVISION','Cette annotation a changé. Recharge-la avant de modifier son statut.');
const unreadable=()=>new ApiError(422,'CRITICAL_ANNOTATIONS_UNREADABLE','Les annotations locales de cette notion sont illisibles.');
const writes=new Map<string,Promise<void>>();

function stored(value:unknown):value is CriticalAnnotation{
  return record(value)&&exactly(value,['id','type','justification','status','revision','createdAt','updatedAt'])&&
    uuid(value.id)&&known(types,value.type)&&justification(value.justification)&&known(statuses,value.status)&&
    revision(value.revision)&&instant(value.createdAt)&&instant(value.updatedAt)&&Date.parse(value.createdAt)<=Date.parse(value.updatedAt);
}

export async function makeCriticalAnnotationStore(root:string,notions:Pick<NotionLinkStore,'resolve'>){
  const dir=join(await realpath(root),'critical-annotations');
  await mkdir(dir,{mode:0o700}).catch(error=>{if(!record(error)||error.code!=='EEXIST')throw error;});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
  const path=(target:NotionRef)=>join(dir,createHash('sha256').update(scopeKey(target)).digest('hex')+'.json');

  async function read(target:NotionRef):Promise<CriticalAnnotation[]>{
    try{
      const file=await open(path(target),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>MAX_BYTES||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw unreadable();
        const data:unknown=JSON.parse(await file.readFile('utf8'));
        if(!record(data)||data.schemaVersion!==1||!isScope(data.target)||scopeKey(data.target)!==scopeKey(target)||
          !Array.isArray(data.annotations)||data.annotations.length>LIMIT||!data.annotations.every(stored)||
          new Set(data.annotations.map(value=>value.id)).size!==data.annotations.length)throw unreadable();
        return data.annotations;
      }finally{await file.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT')return [];
      if(error instanceof SyntaxError||(record(error)&&error.code==='ELOOP'))throw unreadable();
      throw error;
    }
  }

  async function persist(target:NotionRef,annotations:CriticalAnnotation[]){
    const data=JSON.stringify({schemaVersion:1,target,annotations});
    if(annotations.length>LIMIT||Buffer.byteLength(data)>MAX_BYTES)throw capacity();
    const temp=join(dir,'.annotations-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(data);await file.sync();}finally{await file.close();}
      await rename(temp,path(target));
    }finally{await rm(temp,{force:true});}
  }

  async function write(target:NotionRef,update:(rows:CriticalAnnotation[])=>{annotation:CriticalAnnotation;changed:boolean}){
    if(!isScope(target))throw invalidScope();
    const file=path(target);
    const pending=(writes.get(file)??Promise.resolve()).then(async()=>{
      await notions.resolve(target);
      const rows=await read(target);
      const {annotation,changed}=update(rows);
      if(changed)await persist(target,rows);
      return annotation;
    });
    const tail=pending.then(()=>{},()=>{});
    writes.set(file,tail);
    try{return await pending;}finally{if(writes.get(file)===tail)writes.delete(file);}
  }

  return {
    async list(target:NotionRef){
      if(!isScope(target))throw invalidScope();
      await notions.resolve(target);
      return await read(target);
    },
    async create(target:NotionRef,input:unknown){
      if(!record(input)||!exactly(input,['type','justification'])||!known(types,input.type)||!justification(input.justification))throw invalid();
      const type=input.type,text=input.justification.trim();
      return await write(target,rows=>{
        if(rows.length>=LIMIT)throw capacity();
        const now=new Date().toISOString();
        const annotation:CriticalAnnotation={id:randomUUID(),type,justification:text,status:'proposed',revision:1,createdAt:now,updatedAt:now};
        rows.unshift(annotation);
        return {annotation,changed:true};
      });
    },
    async changeStatus(target:NotionRef,id:string,input:unknown){
      if(!uuid(id))throw missing();
      if(!record(input)||!exactly(input,['status','revision'])||!known(statuses,input.status)||!revision(input.revision))throw invalid();
      const {status,revision:expected}=input;
      return await write(target,rows=>{
        const position=rows.findIndex(row=>row.id===id);
        const row=rows[position];
        if(!row)throw missing();
        if(row.revision!==expected)throw stale();
        if(row.status===status)return {annotation:row,changed:false};
        const updatedAt=new Date(Math.max(Date.now(),Date.parse(row.updatedAt))).toISOString();
        const annotation={...row,status,revision:row.revision+1,updatedAt};
        rows[position]=annotation;
        return {annotation,changed:true};
      });
    },
  };
}

export async function handleCriticalAnnotations(req:IncomingMessage,res:ServerResponse,
  store:Awaited<ReturnType<typeof makeCriticalAnnotationStore>>,readInput:(req:IncomingMessage)=>Promise<unknown>){
  const url=req.url??'',index=url.indexOf('?');
  const match=/^\/api\/critical-annotations(?:\/([a-f0-9-]+))?$/.exec(index===-1?url:url.slice(0,index));
  if(!match)return false;
  const id=match[1];
  if(id?req.method!=='PATCH':req.method!=='GET'&&req.method!=='POST')return false;
  const query=index===-1?'':url.slice(index+1);
  if(query.length>512)throw invalidScope();
  const params=new URLSearchParams(query);
  const target:unknown=Object.fromEntries(params);
  if([...params].length!==fields.length||!isScope(target))throw invalidScope();
  const result=id?{annotation:await store.changeStatus(target,id,await readInput(req))}:
    req.method==='POST'?{annotation:await store.create(target,await readInput(req))}:{annotations:await store.list(target)};
  const body=Buffer.from(JSON.stringify(result));
  res.writeHead(req.method==='POST'?201:200,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store'});
  res.end(body);return true;
}
