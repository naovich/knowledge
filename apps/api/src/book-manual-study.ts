import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,opendir,realpath,rename,rm,type FileHandle} from 'node:fs/promises';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {join} from 'node:path';

import type {BookStore} from './book.ts';
import {ApiError} from './model.ts';
import {sourceIdPattern} from './storage.ts';

type Plan={version:string;revision:number;selected:string[];completed:string[]};
type Stored=Plan&{schemaVersion:1;sourceId:string};
export type ManualStudy=Plan&{state:'empty'|'active'|'stale'};
export type ManualStudyReservation=<T>(id:string,run:()=>Promise<T>)=>Promise<T>;
const MAX_SELECTED=40,MAX_BYTES=8192;
const MAX_EXPORT_SCAN=256;
export type BookSnapshotExport={isActivePdf:(id:string)=>Promise<boolean>;readUtf8:(file:FileHandle)=>Promise<string>};
const segment=/^(?:p[1-9]\d{0,15}|s\d{1,8})$/;
const versionPattern=/^[a-f0-9]{64}$/;
const writes=new Map<string,Promise<void>>();
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
const exactly=(v:Record<string,unknown>,keys:readonly string[])=>keys.length===Object.keys(v).length&&Object.keys(v).every(key=>keys.includes(key));
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const version=(v:unknown):v is string=>typeof v==='string'&&versionPattern.test(v);
const ids=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=MAX_SELECTED&&v.every(id=>typeof id==='string'&&segment.test(id));
const invalid=()=>new ApiError(400,'INVALID_MANUAL_STUDY','Choisis au plus 40 passages du livre et indique uniquement les passages sélectionnés comme étudiés.');
const missing=()=>new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');
const stale=()=>new ApiError(409,'STALE_BOOK_VERSION','La préparation du livre a changé. Recharge les passages disponibles.');
const staleRevision=()=>new ApiError(409,'STALE_MANUAL_STUDY_REVISION','Ce parcours a changé. Recharge-le avant de le modifier.');
const corrupt=()=>new ApiError(422,'MANUAL_STUDY_UNREADABLE','Le parcours ciblé enregistré pour ce livre est illisible.');
const subset=(completed:string[],selected:string[])=>completed.every(id=>selected.includes(id));
const equal=(a:string[],b:string[])=>a.length===b.length&&a.every((id,index)=>id===b[index]);

function stored(value:unknown,sourceId:string):value is Stored{
  return record(value)&&exactly(value,['schemaVersion','sourceId','version','revision','selected','completed'])&&
    value.schemaVersion===1&&value.sourceId===sourceId&&version(value.version)&&revision(value.revision)&&value.revision>=1&&
    ids(value.selected)&&ids(value.completed)&&new Set(value.selected).size===value.selected.length&&
    new Set(value.completed).size===value.completed.length&&subset(value.completed,value.selected);
}
function input(value:unknown):value is Plan{
  return record(value)&&exactly(value,['version','revision','selected','completed'])&&version(value.version)&&revision(value.revision)&&
    ids(value.selected)&&ids(value.completed)&&subset(value.completed,value.selected);
}

type Books=Pick<BookStore,'manualStudyProjection'>;
type Projection=Awaited<ReturnType<Books['manualStudyProjection']>>;
function view(current:Projection,plan:Stored|null):ManualStudy{
  const fallback={version:current.version,revision:plan?.revision??0,selected:[],completed:[]};
  if(!plan)return {...fallback,state:'empty'};
  const known=new Set(current.segments);
  if(plan.version!==current.version||!plan.selected.every(id=>known.has(id)))return {...fallback,state:'stale'};
  const selected=new Set(plan.selected),completed=new Set(plan.completed);
  return {...fallback,state:plan.selected.length?'active':'empty',
    selected:current.segments.filter(id=>selected.has(id)),completed:current.segments.filter(id=>completed.has(id))};
}

export async function bookExportSnapshotIds(dir:string){
  const current=await lstat(dir);
  if(!current.isDirectory()||(current.mode&0o077)!==0||(process.getuid&&current.uid!==process.getuid()))throw corrupt();
  const ids:string[]=[];
  let scanned=0;
  for await(const entry of await opendir(dir)){
    if(++scanned>MAX_EXPORT_SCAN)throw new ApiError(413,'DATA_EXPORT_TOO_LARGE','Trop d’instantanés de livres pour cet export local.');
    if(!entry.name.endsWith('.json'))continue;
    const id=entry.name.slice(0,-5);
    if(!sourceIdPattern.test(id))continue;
    if(!entry.isFile())throw corrupt();
    ids.push(id);
  }
  return ids.sort();
}

export async function makeBookManualStudyStore(dataDir:string,books:Books){
  const dir=join(await realpath(dataDir),'book-manual-study');
  await mkdir(dir,{mode:0o700}).catch(error=>{if(!record(error)||error.code!=='EEXIST')throw error;});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
  const path=(id:string)=>join(dir,id+'.json');
  async function read(id:string,budget?:BookSnapshotExport):Promise<Stored|null>{
    try {
      const file=await open(path(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>MAX_BYTES||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
        let text:string;
        if(budget)text=await budget.readUtf8(file);
        else{
          // Read a bounded buffer even if a different local process modifies the file after stat.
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
        if(Buffer.byteLength(text)>MAX_BYTES)throw corrupt();
        const restored:unknown=JSON.parse(text);
        if(!stored(restored,id))throw corrupt();
        return restored;
      }finally{await file.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT')return null;
      if(error instanceof SyntaxError||error instanceof TypeError||(record(error)&&error.code==='ELOOP'))throw corrupt();
      throw error;
    }
  }
  async function save(id:string,plan:Stored,check:()=>Promise<void>){
    const value=JSON.stringify(plan);
    if(Buffer.byteLength(value)>MAX_BYTES)throw invalid();
    const temp=join(dir,'.manual-study-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(value);await file.sync();}finally{await file.close();}
      await check();
      await rename(temp,path(id));
    }finally{await rm(temp,{force:true});}
  }

  return {
    async *exportRows(scope:BookSnapshotExport){
      for(const sourceId of await bookExportSnapshotIds(dir)){
        if(!await scope.isActivePdf(sourceId))continue;
        const plan=await read(sourceId,scope);
        if(!plan)throw corrupt();
        const {version,revision,selected,completed}=plan;
        yield {sourceId,version,revision,selected,completed};
      }
    },
    async read(id:string){
      if(!sourceIdPattern.test(id))throw missing();
      return view(await books.manualStudyProjection(id),await read(id));
    },
    async put(id:string,value:unknown){
      if(!sourceIdPattern.test(id))throw missing();
      if(!input(value))throw invalid();
      const key=path(id);
      const pending=(writes.get(key)??Promise.resolve()).then(async()=>{
        const current=await books.manualStudyProjection(id);
        if(current.version!==value.version)throw stale();
        const old=await read(id);
        if(value.revision!==(old?.revision??0))throw staleRevision();
        const selected=new Set(value.selected),completed=new Set(value.completed);
        const ordered=current.segments.filter(id=>selected.has(id));
        if(ordered.length!==selected.size)throw invalid();
        const marked=ordered.filter(id=>completed.has(id));
        if((!old&&!ordered.length)||(old?.version===current.version&&equal(old.selected,ordered)&&equal(old.completed,marked)))
          return view(current,old);
        if(value.revision===Number.MAX_SAFE_INTEGER)
          throw new ApiError(409,'MANUAL_STUDY_CAPACITY','Ce parcours a atteint sa limite locale de révisions.');
        const plan:Stored={schemaVersion:1,sourceId:id,version:current.version,revision:value.revision+1,selected:ordered,completed:marked};
        await save(id,plan,async()=>{
          const latest=await books.manualStudyProjection(id);
          if(latest.version!==current.version||!equal(latest.segments,current.segments))throw stale();
        });
        return view(current,plan);
      });
      const tail=pending.then(()=>{},()=>{});
      writes.set(key,tail);
      try{return await pending;}finally{if(writes.get(key)===tail)writes.delete(key);}
    },
  };
}

export async function handleBookManualStudy(req:IncomingMessage,res:ServerResponse,
  store:Awaited<ReturnType<typeof makeBookManualStudyStore>>,readInput:(req:IncomingMessage)=>Promise<unknown>,
  withSource?:ManualStudyReservation){
  const match=/^\/api\/sources\/([a-f0-9-]+)\/book\/manual-study$/.exec(req.url??'');
  if(!match||(req.method!=='GET'&&req.method!=='PUT'))return false;
  const id=match[1]!;
  let result:ManualStudy;
  if(req.method==='GET')result=await store.read(id);
  else{
    const value=await readInput(req),run=()=>store.put(id,value);
    result=withSource?await withSource(id,run):await run();
  }
  const bytes=Buffer.from(JSON.stringify(result));
  res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':bytes.length,'cache-control':'no-store'});
  res.end(bytes);return true;
}
