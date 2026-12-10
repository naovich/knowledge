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
  const all=allBookParts(prepared);
  return {mode:all.mode,parts:all.parts.slice(0,maxParts),truncated:all.parts.length>maxParts};
}

/** Every part of the book, without the display cap: a part's end is the next part's start, listed or not. */
function allBookParts(prepared:Prepared):{mode:BookMode;parts:BookPart[]}{
  const blocks=prepared.blocks??[],byId=new Map(blocks.map(block=>[block.blockId,block]));
  // S1's contract names outline entries `chapter` and `section`; `chapter_title`/`section_title` (block kinds) are kept for
  // preparations saved before.
  const usable=(...kinds:string[])=>(prepared.tableOfContents??[]).flatMap((entry,i)=>{
    const title=entry.title?.trim();
    if(!title||!kinds.includes(entry.kind))return [];
    const block=entry.blockId?byId.get(entry.blockId):undefined;
    const page=entry.sourceRef?.page??block?.sourceRef?.page;
    if(!validPage(page)&&!block)return [];
    return [{id:'outline-'+i,title,...(validPage(page)?{page}:{}),...(block?{blockId:block.blockId}:{})}];
  });
  const chapters=usable('chapter','chapter_title');
  if(chapters.length)return {mode:'chapters',parts:chapters};
  const sections=usable('section','section_title');
  if(sections.length)return {mode:'sections',parts:sections};
  const pages=new Map<number,string>();
  for(const block of blocks){
    const page=block.sourceRef?.page;
    if(validPage(page)&&!pages.has(page))pages.set(page,block.blockId);
  }
  if(pages.size){
    const chunks=[...pages.entries()].sort((a,b)=>a[0]-b[0]).filter((_,index)=>index%5===0);
    return {mode:'pages',parts:chunks.map(([page,blockId])=>({id:'page-'+page,title:'Repère page '+page,page,blockId}))};
  }
  if(blocks.length){
    const chunks=blocks.filter((_,index)=>index%10===0);
    return {mode:'blocks',parts:chunks.map((block,index)=>({id:'segment-'+index,title:'Repère de lecture '+(index+1),blockId:block.blockId}))};
  }
  return {mode:'unavailable',parts:[]};
}

/**
 * E11-US04 to E11-US06: the prepared document limited to one part of the book (from the part's first block to the next
 * part's), so S2 only gets the chapter the learner chose. Null when the part does not exist or holds no text.
 */
export function bookPartPrepared(prepared:Prepared|null,partId:string):{prepared:Prepared;title:string}|null{
  if(!prepared)return null;
  const {parts:visible}=bookParts(prepared),{parts}=allBookParts(prepared),blocks=prepared.blocks??[];
  if(!visible.some(part=>part.id===partId))return null;
  const index=parts.findIndex(part=>part.id===partId);
  const startOf=(part:BookPart)=>{
    if(part.blockId){const at=blocks.findIndex(block=>block.blockId===part.blockId);if(at>=0)return at;}
    if(part.page!==undefined){const at=blocks.findIndex(block=>(block.sourceRef?.page??0)>=part.page!);if(at>=0)return at;}
    return -1;
  };
  const start=startOf(parts[index]!);
  if(start<0)return null;
  let end=blocks.length;
  // A later part starting on the same block leaves this one empty: its text belongs to that part, not to both.
  for(const next of parts.slice(index+1)){const at=startOf(next);if(at>=start){end=at;break;}}
  const kept=blocks.slice(start,end);
  if(!kept.some(block=>block.text.trim()))return null;
  const ids=new Set(kept.map(block=>block.blockId));
  // Only the limits of this part's pages (and those of the whole document) make its result partial.
  const pages=kept.flatMap(block=>validPage(block.sourceRef?.page)?[block.sourceRef!.page!]:[]);
  const limits=(prepared.processingLimits??[]).filter(limit=>{
    const page=limit.sourceRef?.page;
    return !validPage(page)||(pages.length>0&&page>=Math.min(...pages)&&page<=Math.max(...pages));
  });
  return {title:parts[index]!.title,prepared:{
    ...(prepared.metadata?{metadata:{...(prepared.metadata.title?{title:prepared.metadata.title}:{})}}:{}),
    blocks:kept,
    tableOfContents:(prepared.tableOfContents??[]).filter(entry=>entry.blockId!==undefined&&ids.has(entry.blockId)),
    ...(limits.length?{processingLimits:limits}:{}),
  }};
}

/**
 * E11-US05: a book part cut into at most `max` passages of consecutive blocks with about the same length, each named after
 * its first page when known. Null when the part does not exist or holds no text.
 */
export function bookPartPassages(prepared:Prepared|null,partId:string,max=12):{chapter:string;passages:Array<{name:string;text:string}>}|null{
  const part=bookPartPrepared(prepared,partId);
  if(!part)return null;
  const blocks=(part.prepared.blocks??[]).filter(block=>block.text.trim());
  const total=blocks.reduce((sum,block)=>sum+block.text.length,0),target=Math.max(1,Math.ceil(total/max));
  const passages:Array<{name:string;text:string}>=[];
  // A heading stays with the text that follows it, so no passage is a bare title.
  const heading=(block:{kind?:string})=>/title$|^(chapter|section)$/u.test(block.kind??'');
  let current:{page?:number;texts:string[];length:number;body:boolean}|null=null;
  const flush=()=>{
    if(!current)return;
    const index=passages.length+1;
    passages.push({name:'Passage '+index+(current.page?' (page '+current.page+')':''),text:current.texts.join('\n\n')});
    current=null;
  };
  for(const block of blocks){
    if(current?.body&&current.length>=target&&passages.length<max-1)flush();
    current??={...(validPage(block.sourceRef?.page)?{page:block.sourceRef!.page}:{}),texts:[],length:0,body:false};
    current.texts.push(block.text.trim());current.length+=block.text.length;
    if(!heading(block))current.body=true;
  }
  // A trailing heading with no text after it joins the previous passage instead of standing alone.
  if(current&&!current.body&&passages.length)passages[passages.length-1]!.text+='\n\n'+current.texts.join('\n\n');
  else flush();
  return {chapter:part.title,passages};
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
          !value.completedIds.every(id=>typeof id==='string')||
          (value.resumePartId!==undefined&&value.resumePartId!==null&&typeof value.resumePartId!=='string')||
          (value.selection!==undefined&&value.selection!==null&&(!Array.isArray(value.selection)||
            new Set(value.selection).size!==value.selection.length||
            !value.selection.every(id=>typeof id==='string'))))throw storageError();
        // Part ids that no longer exist (the outline is now read as chapters instead of page markers) are dropped, not
        // fatal: the learner keeps what still applies, and the next save rewrites the file.
        const selection=value.selection?(value.selection as string[]).filter(id=>valid.has(id)):null;
        return {revision:value.revision,completedIds:(value.completedIds as string[]).filter(id=>valid.has(id)),
          resumePartId:typeof value.resumePartId==='string'&&valid.has(value.resumePartId)?value.resumePartId:null,
          // An empty selection chosen by the learner is kept; one emptied only by stale ids falls back to the whole book.
          selection:selection&&(selection.length||!(value.selection as string[]).length)?selection:null};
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
