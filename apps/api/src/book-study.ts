import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import type {SourceStore} from './storage.ts';
import {ApiError,type Prepared} from './model.ts';

type BookPart={id:string;title:string;page?:number;blockId?:string};
type BookMode='chapters'|'sections'|'pages'|'blocks'|'unavailable';
const maxParts=120;
const rev=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const validPage=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const hash=(...args:string[])=>createHash('sha256').update(JSON.stringify(args)).digest('hex');
const bad=()=>new ApiError(400,'INVALID_BOOK_STUDY','Confirme le passage étudié et la version de préparation actuelle.');
const changed=()=>new ApiError(409,'BOOK_STUDY_CHANGED','La lecture ou la préparation du livre a changé. Recharge les repères avant de continuer.');
const storageError=()=>new ApiError(422,'BOOK_STUDY_UNREADABLE','La progression enregistrée pour ce livre est illisible. Rien n’a été modifié.');
const writes=new Map<string,Promise<void>>();

export function bookParts(prepared:Prepared):{mode:BookMode;parts:BookPart[];truncated:boolean}{
  const blocks=prepared.blocks??[],byId=new Map(blocks.map(block=>[block.blockId,block]));
  const usable=(kind:string)=>(prepared.tableOfContents??[]).flatMap((entry,i)=>{
    const title=entry.title?.trim();
    if(!title||entry.kind!==kind)return [];
    const block=entry.blockId?byId.get(entry.blockId):undefined;
    const page=entry.sourceRef?.page??block?.sourceRef?.page;
    if(!validPage(page)&&!block)return [];
    return [{id:'outline-'+i,title,...(validPage(page)?{page}:{}),...(block?{blockId:block.blockId}:{})}];
  });
  const chapters=usable('chapter_title');
  if(chapters.length)return {mode:'chapters',parts:chapters.slice(0,maxParts),truncated:chapters.length>maxParts};
  const sections=usable('section_title');
  if(sections.length)return {mode:'sections',parts:sections.slice(0,maxParts),truncated:sections.length>maxParts};
  const pages=new Map<number,string>();
  for(const block of blocks){
    const page=block.sourceRef?.page;
    if(validPage(page)&&!pages.has(page))pages.set(page,block.blockId);
  }
  if(pages.size){
    const chunks=[...pages.entries()].sort((a,b)=>a[0]-b[0]).filter((_,index)=>index%5===0);
    return {mode:'pages',parts:chunks.slice(0,maxParts).map(([page,blockId])=>({id:'page-'+page,title:'Repère page '+page,page,blockId})),
      truncated:chunks.length>maxParts};
  }
  if(blocks.length){
    const chunks=blocks.filter((_,index)=>index%10===0);
    return {mode:'blocks',parts:chunks.slice(0,maxParts).map((block,index)=>({id:'segment-'+index,title:'Repère de lecture '+(index+1),blockId:block.blockId})),
      truncated:chunks.length>maxParts};
  }
  return {mode:'unavailable',parts:[],truncated:false};
}

export async function makeBookStudy(dataDir:string,sources:Pick<SourceStore,'preparedSnapshot'>){
  const dir=join(await realpath(dataDir),'book-study');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  if(!info.isDirectory()||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw storageError();

  async function current(id:string){
    const {source,prepared,preparedVersion}=await sources.preparedSnapshot(id);
    if(source.kind==='text'||source.kind==='image')throw new ApiError(400,'BOOK_DOCUMENT_REQUIRED','Le parcours livre concerne les PDF et les documents Word préparés.');
    return {sourceId:id,preparedVersion,title:source.title||source.filename,partial:source.status==='partial',
      ...bookParts(prepared)};
  }
  type Plan=Awaited<ReturnType<typeof current>>;
  const path=(plan:Plan)=>join(dir,hash(plan.sourceId,plan.preparedVersion)+'.json');
  async function saved(plan:Plan):Promise<{revision:number;completedIds:string[];resumePartId:string|null;selection:string[]|null}>{
    try{
      const handle=await open(path(plan),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>8192||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw storageError();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile()));
        const valid=new Set(plan.parts.map(part=>part.id));
        if(!record(value)||value.sourceId!==plan.sourceId||value.preparedVersion!==plan.preparedVersion||
          !rev(value.revision)||value.revision<1||!Array.isArray(value.completedIds)||
          new Set(value.completedIds).size!==value.completedIds.length||
          !value.completedIds.every(id=>typeof id==='string'&&valid.has(id))||
          (value.resumePartId!==undefined&&value.resumePartId!==null&&
            (typeof value.resumePartId!=='string'||!valid.has(value.resumePartId)))||
          (value.selection!==undefined&&value.selection!==null&&(!Array.isArray(value.selection)||
            new Set(value.selection).size!==value.selection.length||
            !value.selection.every(id=>typeof id==='string'&&valid.has(id)))))throw storageError();
        return {revision:value.revision,completedIds:value.completedIds as string[],resumePartId:value.resumePartId??null,selection:(value.selection??null) as string[]|null};
      }finally{await handle.close();}
    }catch(error){if(record(error)&&error.code==='ENOENT')return {revision:0,completedIds:[],resumePartId:null,selection:null};throw storageError();}
  }
  return {
    async read(id:string){
      const plan=await current(id);
      return {...plan,...await saved(plan)};
    },
    async update(id:string,input:unknown){
      if(!record(input)||typeof input.preparedVersion!=='string'||
        !/^[a-f0-9]{64}$/u.test(input.preparedVersion)||!rev(input.expectedRevision))throw bad();
      const selecting=Object.hasOwn(input,'selection');
      if(selecting?(Object.keys(input).length!==3||
          (input.selection!==null&&(!Array.isArray(input.selection)||input.selection.length>maxParts||
            new Set(input.selection).size!==input.selection.length||!input.selection.every(id=>typeof id==='string')))):
        (Object.keys(input).length!==4||typeof input.partId!=='string'||
          !((typeof input.completed==='boolean'&&input.bookmark===undefined)||
            (typeof input.bookmark==='boolean'&&input.completed===undefined))))throw bad();
      const {preparedVersion,expectedRevision,completed,bookmark}=input;
      const partId=input.partId as string;
      const selection=input.selection as string[]|null|undefined;
      const initial=await current(id);
      if(initial.preparedVersion!==preparedVersion)throw changed();
      const filename=path(initial);
      const pending=(writes.get(filename)??Promise.resolve()).then(async()=>{
        const plan=await current(id);
        if(plan.preparedVersion!==preparedVersion)throw changed();
        const known=new Set(plan.parts.map(part=>part.id));
        if(selecting?(selection?.some(key=>!known.has(key))??false):!known.has(partId))throw bad();
        const before=await saved(plan);
        if(before.revision!==expectedRevision)throw changed();
        const completedIds=new Set(before.completedIds);
        let resumePartId=before.resumePartId,nextSelection=before.selection;
        if(selecting){
          const selected=selection?new Set(selection):null;
          nextSelection=selected?plan.parts.filter(part=>selected.has(part.id)).map(part=>part.id):null;
          if(JSON.stringify(nextSelection)===JSON.stringify(before.selection))return {...plan,...before};
        }else if(typeof completed==='boolean'){
          if(completedIds.has(partId)===completed)return {...plan,...before};
          if(completed)completedIds.add(partId);else completedIds.delete(partId);
        }else{
          if(bookmark===true)resumePartId=partId;
          else if(resumePartId===partId)resumePartId=null;
          if(resumePartId===before.resumePartId)return {...plan,...before};
        }
        if(!rev(before.revision+1))throw storageError();
        const value={sourceId:id,preparedVersion,revision:before.revision+1,resumePartId,selection:nextSelection,
          completedIds:plan.parts.filter(part=>completedIds.has(part.id)).map(part=>part.id)};
        const temp=join(dir,'.book-'+randomUUID());
        try{
          const handle=await open(temp,'wx',0o600);
          try{await handle.writeFile(JSON.stringify(value));await handle.sync();}finally{await handle.close();}
          await rename(temp,filename);
        }finally{await rm(temp,{force:true});}
        return {...plan,...value};
      });
      const tail=pending.then(()=>{},()=>{});writes.set(filename,tail);
      try{return await pending;}finally{if(writes.get(filename)===tail)writes.delete(filename);}
    },
  };
}
