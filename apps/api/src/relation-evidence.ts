import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError, type Source } from './model.ts';
import { sourceIdPattern, type SourceStore } from './storage.ts';
import type { TypedRelationStore } from './typed-relations.ts';

type Reference = {blockId?:string;page?:number};
type RecordEvidence = {id:string;relationId:string;sourceId:string;reference?:Reference;fingerprint?:string;createdAt:string};
export type RelationEvidence = Pick<RecordEvidence,'id'|'relationId'|'reference'|'createdAt'> & {
  source:Pick<Source,'id'|'filename'|'title'|'kind'>; referenceStale?:true;
};

const MAX_PER_EDGE=500, MAX_VISIBLE=100, MAX_BYTES=256*1024;
const hashPattern=/^[a-f0-9]{64}$/;
const uuid=(value:unknown):value is string=>typeof value==='string'&&sourceIdPattern.test(value);
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const only=(value:Record<string,unknown>,allowed:readonly string[])=>Object.keys(value).every(key=>allowed.includes(key));
const positive=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const validReference=(value:unknown):value is Reference=>record(value)&&only(value,['blockId','page'])&&
  (value.blockId!==undefined||value.page!==undefined)&&
  (value.blockId===undefined||(typeof value.blockId==='string'&&/^b\d{4,20}$/.test(value.blockId)))&&
  (value.page===undefined||positive(value.page));
const invalid=()=>new ApiError(400,'INVALID_RELATION_EVIDENCE','Choisis une source importée et, si nécessaire, un passage vérifié.');
const invalidRef=()=>new ApiError(400,'INVALID_RELATION_EVIDENCE_REFERENCE','Ce passage ne figure pas dans la préparation S1 de la source.');
const relationMissing=()=>new ApiError(404,'TYPED_RELATION_NOT_FOUND','Cette relation typée n’est plus disponible.');
const sourceMissing=()=>new ApiError(404,'SOURCE_NOT_FOUND','Cette source originale n’est plus disponible.');
const corrupt=()=>new ApiError(422,'RELATION_EVIDENCE_UNREADABLE','Les preuves de cette relation sont illisibles.');
const capacity=()=>new ApiError(409,'RELATION_EVIDENCE_CAPACITY','Cette relation a atteint sa limite de sources.');
const queues=new Map<string,Promise<void>>();

function isStored(value:unknown,relationId:string):value is RecordEvidence {
  return record(value)&&only(value,['id','relationId','sourceId','reference','fingerprint','createdAt'])&&
    uuid(value.id)&&value.relationId===relationId&&uuid(value.sourceId)&&
    (value.reference===undefined?value.fingerprint===undefined:
      validReference(value.reference)&&typeof value.fingerprint==='string'&&hashPattern.test(value.fingerprint))&&
    typeof value.createdAt==='string'&&Number.isFinite(Date.parse(value.createdAt));
}
function identity(item:Pick<RecordEvidence,'sourceId'|'reference'|'fingerprint'>){
  const locator=item.reference?.blockId??item.reference?.page?.toString()??'document';
  return [item.sourceId,locator,item.fingerprint??''].join('/');
}

function resolveReference(source:Source, requested:Reference):{reference:Reference;fingerprint:string} {
  const prepared=source.prepared;
  if(!prepared)throw invalidRef();
  const hash=createHash('sha256').update('knowledge-relation-evidence/v1\0');
  if(requested.blockId){
    const block=prepared.blocks?.find(entry=>entry.blockId===requested.blockId);
    if(!block)throw invalidRef();
    const page=source.kind===undefined||source.kind==='pdf'?block.sourceRef?.page:undefined;
    if(requested.page!==undefined&&requested.page!==page)throw invalidRef();
    hash.update(JSON.stringify([block.blockId,block.text,block.kind??null,block.sourceRef??null]));
    return {reference:{blockId:block.blockId,...(page!==undefined?{page}:{})},fingerprint:hash.digest('hex')};
  }
  const page=requested.page!;
  // A page is the physical PDF page from S1, not a row number in a text/media extraction.
  if(source.kind!==undefined&&source.kind!=='pdf')throw invalidRef();
  let matched=false;
  for(const rows of [prepared.blocks,prepared.tableOfContents,prepared.processingLimits]){
    hash.update('\0');
    for(const entry of rows??[]){
      if(entry.sourceRef?.page!==page)continue;
      matched=true;
      hash.update(JSON.stringify(entry)).update('\0');
    }
  }
  if(!matched)throw invalidRef();
  return {reference:{page},fingerprint:hash.digest('hex')};
}

function view(item:RecordEvidence,source:Source,stale:boolean):RelationEvidence {
  return {id:item.id,relationId:item.relationId,createdAt:item.createdAt,
    source:{id:source.id,filename:source.filename,...(source.title!==undefined?{title:source.title}:{}),
      ...(source.kind!==undefined?{kind:source.kind}:{})},
    ...(stale?{referenceStale:true as const}:item.reference?{reference:item.reference}:{})};
}

export async function makeRelationEvidenceStore(dataDir:string, relations:Pick<TypedRelationStore,'requireActive'>,
  sources:Pick<SourceStore,'metadata'|'get'|'file'>){
  const dir=join(await realpath(dataDir),'typed-relation-evidence');
  await mkdir(dir,{mode:0o700}).catch(error=>{if(!record(error)||error.code!=='EEXIST')throw error;});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
    throw new Error('Dossier local des preuves non privé.');
  const location=(id:string)=>join(dir,id+'.json');
  async function activeRelation(id:string){
    if(!uuid(id))throw relationMissing();
    await relations.requireActive(id);
  }

  async function read(id:string):Promise<RecordEvidence[]>{
    try{
      const file=await open(location(id),constants.O_RDONLY|constants.O_NOFOLLOW);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>MAX_BYTES||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw corrupt();
        const value:unknown=JSON.parse(await file.readFile('utf8'));
        if(!record(value)||value.schema!==1||!Array.isArray(value.evidence)||value.evidence.length>MAX_PER_EDGE||
          !value.evidence.every(item=>isStored(item,id))||new Set(value.evidence.map(item=>item.id)).size!==value.evidence.length||
          new Set(value.evidence.map(identity)).size!==value.evidence.length)throw corrupt();
        return value.evidence;
      }finally{await file.close();}
    }catch(error){
      if(error instanceof SyntaxError||(record(error)&&error.code==='ELOOP'))throw corrupt();
      if(record(error)&&error.code==='ENOENT')return [];
      throw error;
    }
  }

  async function persist(id:string,evidence:RecordEvidence[]){
    const data=JSON.stringify({schema:1,evidence});
    if(evidence.length>MAX_PER_EDGE||Buffer.byteLength(data)>MAX_BYTES)throw capacity();
    const temp=join(dir,'.evidence-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(data);await file.sync();}finally{await file.close();}
      await rename(temp,location(id));
    }finally{await rm(temp,{force:true});}
  }

  async function available(id:string){
    const source=await sources.metadata(id);
    try{
      const file=await sources.file(source);
      try{const stats=await file.stat();if(!stats.isFile()||!stats.size)throw sourceMissing();}
      finally{await file.close();}
    }catch(error){
      if(record(error)&&['ENOENT','ELOOP'].includes(String(error.code)))throw sourceMissing();
      throw error;
    }
    return source;
  }
  const unavailable=(error:unknown)=>error instanceof ApiError&&(error.status===404||error.code==='SOURCE_UNREADABLE');

  return {
    async list(id:string){
      await activeRelation(id);
      const selected:{item:RecordEvidence;source:Source}[]=[];
      const originals=new Map<string,Source|null>(), bySource=new Map<string,number[]>();
      let truncated=false;
      for(const item of await read(id)){
        if(!originals.has(item.sourceId)){
          originals.set(item.sourceId,await available(item.sourceId).catch(error=>{if(unavailable(error))return null;throw error;}));
        }
        const source=originals.get(item.sourceId);
        if(!source)continue;
        if(selected.length===MAX_VISIBLE){truncated=true;break;}
        if(item.reference){
          const group=bySource.get(item.sourceId)??[];
          group.push(selected.length);bySource.set(item.sourceId,group);
        }
        selected.push({item,source});
      }
      const staleIndexes=new Set<number>();
      // Keep at most one heavy prepared document in memory at a time.
      for(const [sourceId,indexes] of bySource){
        const detail=await sources.get(sourceId).catch(error=>{if(unavailable(error))return null;throw error;});
        for(const index of indexes){
          const item=selected[index]!.item;
          if(!detail){staleIndexes.add(index);continue;}
          try{if(resolveReference(detail,item.reference!).fingerprint!==item.fingerprint)staleIndexes.add(index);}
          catch(error){if(error instanceof ApiError&&error.code==='INVALID_RELATION_EVIDENCE_REFERENCE')staleIndexes.add(index);else throw error;}
        }
      }
      return {evidence:selected.map(({item,source},index)=>view(item,source,staleIndexes.has(index))),truncated};
    },
    async create(id:string,input:unknown){
      if(!uuid(id))throw relationMissing();
      if(!record(input)||!only(input,['sourceId','reference'])||!uuid(input.sourceId)||
        (input.reference!==undefined&&!validReference(input.reference)))throw invalid();
      const {sourceId,reference}=input,path=location(id);
      const pending=(queues.get(path)??Promise.resolve()).then(async()=>{
        await activeRelation(id);
        const source=await available(sourceId);
        const passage=reference?resolveReference(await sources.get(sourceId),reference):undefined;
        const entry={id:randomUUID(),relationId:id,sourceId,createdAt:new Date().toISOString(),...passage};
        const evidence=await read(id);
        if(evidence.some(item=>identity(item)===identity(entry)))
          throw new ApiError(409,'DUPLICATE_RELATION_EVIDENCE','Cette source et ce passage sont déjà liés à cette relation.');
        evidence.unshift(entry);await persist(id,evidence);
        return view(entry,source,false);
      });
      const tail=pending.then(()=>{},()=>{});
      queues.set(path,tail);
      try{return await pending;}finally{if(queues.get(path)===tail)queues.delete(path);}
    },
  };
}
