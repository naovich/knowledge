import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {join} from 'node:path';

import {bookExportSnapshotIds,type BookSnapshotExport,type ManualStudyReservation} from './book-manual-study.ts';
import type {BookStore} from './book.ts';
import {ApiError} from './model.ts';
import type {BookOrigin} from './notions.ts';
import {sourceIdPattern} from './storage.ts';

const types=['old_practice','potentially_outdated','contradiction','nuance','modern_alternative'] as const;
type Kind=typeof types[number];
export type BookCriticalAnnotation={id:string;type:Kind;justification:string;createdAt:string};
type Stored=BookCriticalAnnotation&{origin:BookOrigin};
export type HistoricalBookCriticalAnnotation=BookCriticalAnnotation&{origin:Omit<BookOrigin,'sourceId'>};
const MAX_ROWS=120,MAX_BYTES=512*1024;
const segmentPattern=/^(?:p[1-9]\d{0,15}|s\d{1,8})$/;
const versionPattern=/^[a-f0-9]{64}$/;
const writes=new Map<string,Promise<void>>();
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
const exactly=(v:Record<string,unknown>,keys:readonly string[])=>keys.length===Object.keys(v).length&&Object.keys(v).every(key=>keys.includes(key));
const known=(v:unknown):v is Kind=>typeof v==='string'&&(types as readonly string[]).includes(v);
const version=(v:unknown):v is string=>typeof v==='string'&&versionPattern.test(v);
const justification=(v:unknown):v is string=>typeof v==='string'&&v.isWellFormed()&&v.length<=4000&&
  Boolean(v.trim())&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(v);
const invalid=()=>new ApiError(400,'INVALID_BOOK_CRITICAL_ANNOTATION','Indique la version du passage, un type et une justification de 4 000 caractères maximum.');
const corrupt=()=>new ApiError(422,'BOOK_CRITICAL_ANNOTATIONS_UNREADABLE','Les annotations locales de ce livre sont illisibles.');
const capacity=()=>new ApiError(409,'BOOK_CRITICAL_ANNOTATIONS_CAPACITY','Ce livre a atteint sa limite locale d’annotations.');
const stale=()=>new ApiError(409,'STALE_BOOK_VERSION','La préparation du livre a changé. Recharge les passages disponibles.');
const missing=()=>new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');

function validOrigin(v:unknown,sourceId:string):v is BookOrigin{
  return record(v)&&exactly(v,v.page===undefined?['sourceId','version','segmentId','label']:['sourceId','version','segmentId','label','page'])&&
    v.sourceId===sourceId&&version(v.version)&&typeof v.segmentId==='string'&&segmentPattern.test(v.segmentId)&&
    typeof v.label==='string'&&v.label.isWellFormed()&&v.label.trim()===v.label&&v.label.length>0&&
    v.label.length<=520&&!/[\u0000-\u001f\u007f]/u.test(v.label)&&
    (v.page===undefined||(typeof v.page==='number'&&Number.isSafeInteger(v.page)&&v.page>0));
}
function stored(v:unknown,id:string):v is Stored {
  return record(v)&&exactly(v,['id','type','justification','createdAt','origin'])&&typeof v.id==='string'&&sourceIdPattern.test(v.id)&&
    known(v.type)&&justification(v.justification)&&v.justification.trim()===v.justification&&
    typeof v.createdAt==='string'&&Number.isFinite(Date.parse(v.createdAt))&&validOrigin(v.origin,id);
}
function display({id,type,justification,createdAt}:Stored):BookCriticalAnnotation{return {id,type,justification,createdAt};}

export async function makeBookCriticalAnnotationStore(dataDir:string,books:Pick<BookStore,'notionOrigin'|'manualStudyProjection'>){
  const dir=join(await realpath(dataDir),'book-critical-annotations');
  await mkdir(dir,{mode:0o700}).catch(error=>{if(!record(error)||error.code!=='EEXIST')throw error;});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
  const path=(id:string)=>join(dir,id+'.json');

  async function origin(id:string,segmentId:string,bookVersion:string){
    if(!sourceIdPattern.test(id))throw missing();
    if(!segmentPattern.test(segmentId))throw new ApiError(404,'BOOK_SEGMENT_NOT_FOUND','Ce passage n’existe pas dans la préparation du livre.');
    if(!version(bookVersion))throw invalid();
    const out=await books.notionOrigin(id,segmentId,bookVersion);
    if(!validOrigin(out,id)||out.segmentId!==segmentId||out.version!==bookVersion)throw stale();
    return out;
  }

  async function verifyCurrentVersion(id:string,bookVersion:string){
    if(!sourceIdPattern.test(id))throw missing();
    if(!version(bookVersion))throw invalid();
    const current=await books.manualStudyProjection(id);
    if(current.version!==bookVersion)throw stale();
  }

  async function confirmOrigin(verified:BookOrigin){
    const latest=await origin(verified.sourceId,verified.segmentId,verified.version);
    if(latest.page!==verified.page||latest.label!==verified.label)throw stale();
  }

  async function read(id:string,budget?:BookSnapshotExport):Promise<Stored[]>{
    try{
      const file=await open(path(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>MAX_BYTES||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
        let text:string;
        if(budget)text=await budget.readUtf8(file);
        else{
          const bytes=Buffer.alloc(MAX_BYTES+1);
          let filled=0;
          while(filled<bytes.length){
            const {bytesRead}=await file.read(bytes,filled,bytes.length-filled,filled);
            if(!bytesRead)break;
            filled+=bytesRead;
          }
          if(filled>MAX_BYTES)throw corrupt();
          text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,filled));
        }
        const value:unknown=JSON.parse(text);
        if(!record(value)||!exactly(value,['schemaVersion','sourceId','annotations'])||value.schemaVersion!==1||value.sourceId!==id||
          !Array.isArray(value.annotations)||value.annotations.length>MAX_ROWS||!value.annotations.every(row=>stored(row,id))||
          new Set(value.annotations.map(row=>row.id)).size!==value.annotations.length)throw corrupt();
        return value.annotations;
      }finally{await file.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT'&&!budget)return [];
      if(error instanceof SyntaxError||error instanceof TypeError||(record(error)&&error.code==='ELOOP'))throw corrupt();
      throw error;
    }
  }

  async function persist(id:string,annotations:Stored[],check:()=>Promise<void>){
    const data=JSON.stringify({schemaVersion:1,sourceId:id,annotations});
    if(annotations.length>MAX_ROWS||Buffer.byteLength(data)>MAX_BYTES)throw capacity();
    const temp=join(dir,'.book-annotation-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(data);await file.sync();}finally{await file.close();}
      await check();
      await rename(temp,path(id));
    }finally{await rm(temp,{force:true});}
  }

  return {
    async *exportRows(scope:BookSnapshotExport){
      for(const sourceId of await bookExportSnapshotIds(dir)){
        if(!await scope.isActivePdf(sourceId))continue;
        for(const row of await read(sourceId,scope)){
          const {version,segmentId,label,page}=row.origin;
          yield {...display(row),origin:{sourceId,version,segmentId,label,...(page!==undefined?{page}:{})}};
        }
      }
    },
    async history(id:string,bookVersion:string){
      await verifyCurrentVersion(id,bookVersion);
      const rows=await read(id);
      await verifyCurrentVersion(id,bookVersion);
      const annotations=rows.filter(row=>row.origin.version!==bookVersion)
        .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))
        .map((row):HistoricalBookCriticalAnnotation=>{
          const {version,segmentId,label,page}=row.origin;
          return {...display(row),origin:{version,segmentId,label,...(page!==undefined?{page}:{})}};
        });
      return {annotations};
    },
    async list(id:string,segmentId:string,bookVersion:string){
      const verified=await origin(id,segmentId,bookVersion);
      const rows=await read(id);
      // The asynchronous snapshot read may overlap an S1 preparation. Do not
      // return old notes as current unless the exact origin still resolves.
      await confirmOrigin(verified);
      // The count covers the whole book. Segment identifiers are never matched across preparations.
      return {annotations:rows.filter(row=>row.origin.version===verified.version&&row.origin.segmentId===verified.segmentId).map(display),
        olderVersionCount:rows.filter(row=>row.origin.version!==verified.version).length};
    },
    async create(id:string,segmentId:string,bookVersion:string,input:unknown){
      if(!sourceIdPattern.test(id))throw missing();
      if(!record(input)||!exactly(input,['type','justification'])||!known(input.type)||!justification(input.justification))throw invalid();
      const {type,justification:text}=input;
      const canonical=text.normalize('NFC').trim();
      if(!justification(canonical))throw invalid();
      const key=path(id);
      const pending=(writes.get(key)??Promise.resolve()).then(async()=>{
        const verified=await origin(id,segmentId,bookVersion);
        const annotations=await read(id);
        const prior=annotations.find(row=>row.origin.version===verified.version&&row.origin.segmentId===verified.segmentId&&
          row.type===type&&row.justification.normalize('NFC')===canonical);
        if(prior)return {annotation:display(prior)};
        const row:Stored={id:randomUUID(),type,justification:canonical,createdAt:new Date().toISOString(),origin:verified};
        annotations.unshift(row);
        await persist(id,annotations,()=>confirmOrigin(verified));
        return {annotation:display(row)};
      });
      const tail=pending.then(()=>{},()=>{});
      writes.set(key,tail);
      try{return await pending;}finally{if(writes.get(key)===tail)writes.delete(key);}
    },
  };
}

export async function handleBookCriticalAnnotations(req:IncomingMessage,res:ServerResponse,
  store:Awaited<ReturnType<typeof makeBookCriticalAnnotationStore>>,readInput:(req:IncomingMessage)=>Promise<unknown>,
  withSource?:ManualStudyReservation){
  const path=req.url??'';
  const history=/^\/api\/sources\/([a-f0-9-]+)\/book\/critical-annotation-history(?:\?(.*))?$/.exec(path);
  const passage=/^\/api\/sources\/([a-f0-9-]+)\/book\/segments\/([a-z0-9]+)\/critical-annotations(?:\?(.*))?$/.exec(path);
  if(history?req.method!=='GET':!passage||(req.method!=='GET'&&req.method!=='POST'))return false;
  const query=(history?history[2]:passage![3])??'';
  if(query.length>160)throw invalid();
  const values=new URLSearchParams(query),pairs=[...values.entries()];
  if(pairs.length!==1||pairs[0]?.[0]!=='version'||!version(pairs[0][1]))throw invalid();
  const bookVersion=pairs[0][1];
  let result:unknown;
  if(history)result=await store.history(history[1]!,bookVersion);
  else{
    const id=passage![1]!,segmentId=passage![2]!;
    if(req.method==='GET')result=await store.list(id,segmentId,bookVersion);
    else{
      const body=await readInput(req),run=()=>store.create(id,segmentId,bookVersion,body);
      result=withSource?await withSource(id,run):await run();
    }
  }
  const bytes=Buffer.from(JSON.stringify(result));
  res.writeHead(req.method==='POST'?201:200,{'content-type':'application/json; charset=utf-8','content-length':bytes.length,'cache-control':'no-store'});
  res.end(bytes);return true;
}
