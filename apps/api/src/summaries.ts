import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError, type Prepared } from './model.ts';
import { sourceIdPattern, type SourceStore } from './storage.ts';

type Mode = 'mock' | 'llm';
type Unit = 'source_percent' | 'characters' | 'words';
type Length = { unit: Unit; value: number; tolerancePercent: number };
type Measure = Length & { isDefault: boolean; actual: number; minimum: number; maximum: number; withinTolerance: boolean };
type Citation = { blockId: string; page?: number };
type Status = 'ready' | 'partial' | 'empty';
export type Summary = {
  status: Status; text: string; citations: Citation[]; flags: string[]; length: Measure;
  mode: Mode; createdAt: string;
};
type Range = { start:number; end:number; unit:'character'; format:'plain' };
type SemanticRequest = {
  document: {
    documentId: string; fullText: string; fullTextFormat:'plain';
    blocks: {blockId:string;order:number;kind:string;fullTextRange:Range}[];
    processingLimits: {code:string;message:string}[];
  };
  options: { outputs:['summary']; summary:{length:Length} };
};
type SemanticInput = {
  fingerprint:string; document:SemanticRequest['document']; citations: Map<string,Citation>;
  inputPartial:boolean; s1Partial:boolean;
};
type Cache = { schemaVersion:1; fingerprint:string; summary:Summary };

const units=new Set<Unit>(['source_percent','characters','words']);
const modes=new Set<Mode>(['mock','llm']);
const flags={
  tolerance:'La longueur mesurée est hors de la tolérance demandée.',
  external:'S2 signale un résultat incomplet.',
  s1:'La préparation S1 signale des limites.',
  coverage:'Le résumé repose sur les blocs de texte disponibles.',
  citations:'Des références non vérifiables ont été ignorées.',
  missingCitations:'Le résumé retourné ne contient pas de référence vérifiée.',
};
const maxRequestBytes=1024*1024; // Fastify's default S2 HTTP limit.
const maxResultBytes=2*1024*1024;
const maxTextChars=240_000;
const maxFlags=Object.values(flags);
const blockPattern=/^b\d{4,20}$/;
const segmenter=new Intl.Segmenter('fr',{granularity:'word'});
const isRecord=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const kindMode=(v:unknown):v is Mode=>modes.has(v as Mode);
const kindUnit=(v:unknown):v is Unit=>units.has(v as Unit);
const invalid=()=>new ApiError(400,'INVALID_SUMMARY_LENGTH','Choisis une longueur valide : jusqu’à 100 %, 120 000 caractères ou 20 000 mots ; tolérance entre 0 et 100 %.');
const failed=()=>new ApiError(502,'S2_SUMMARY_FAILED','S2 est indisponible ou a renvoyé un résultat invalide. La source et le dernier résumé sont conservés.');
const tooLarge=()=>new ApiError(413,'SUMMARY_TOO_LARGE','Le texte préparé dépasse la taille que S2 accepte pour un résumé.');
const fromHash=(text:string)=>createHash('sha256').update(text).digest('hex');

function validLength(value:unknown):value is Length{
  if(!isRecord(value)||!kindUnit(value.unit)||!finite(value.value)||value.value<=0||
    !finite(value.tolerancePercent)||value.tolerancePercent<0||value.tolerancePercent>100)return false;
  switch(value.unit){
    case 'source_percent':return value.value<=100;
    case 'characters':return Number.isSafeInteger(value.value)&&value.value<=120_000;
    case 'words':return Number.isSafeInteger(value.value)&&value.value<=20_000;
  }
}
function requestedLength(input:unknown):Length|null{
  if(!isRecord(input)||Object.keys(input).some(k=>k!=='length'))throw invalid();
  if(input.length===undefined)return null;
  const length=input.length;
  if(!isRecord(length)||Object.keys(length).some(k=>!['unit','value','tolerancePercent'].includes(k)))throw invalid();
  const normalized={unit:length.unit,value:length.value,tolerancePercent:length.tolerancePercent===undefined?10:length.tolerancePercent};
  if(!validLength(normalized))throw invalid();
  return normalized;
}
function defaultLength(characters:number):Length{
  return {unit:'characters', value:Math.max(1,Math.min(700,Math.round(characters/4))),tolerancePercent:20};
}

function projectInput(prepared:Prepared|null):SemanticInput|null{
  if(!prepared)return null;
  let partial=false;
  const seen=new Set<string>();
  const entries=(prepared.blocks??[]).filter(block=>{
    if(!blockPattern.test(block.blockId)||seen.has(block.blockId)||!block.text.trim()){
      // Empty visual/navigation blocks carry no text and normally need no warning.
      if(block.text.trim())partial=true;
      return false;
    }
    seen.add(block.blockId);
    return true;
  });
  if(!entries.length)return null;

  let fullText=prepared.fullText??'';
  let cursor=0;
  let located:Range[]=[];
  for(const block of entries){
    const text=block.text.trim();
    const old=block.fullTextRange;
    const verified=old&&old.start>=cursor&&fullText.slice(old.start,old.end).trim()===text?old:null;
    const start=verified?verified.start:fullText.indexOf(text,cursor);
    if(start<0)break;
    const end=verified?verified.end:start+text.length;
    located.push({start,end,unit:'character',format:'plain'});
    cursor=end;
  }
  if(located.length!==entries.length){
    // Historical preparations may retain actual S1 block text but not align to a common full text.
    // Reconstruct from those exact blocks; no synthetic citation IDs are created.
    partial=true;
    located=[];cursor=0;
    fullText=entries.map(block=>{
      const text=block.text.trim(),end=cursor+text.length;
      located.push({start:cursor,end,unit:'character',format:'plain'});
      cursor=end+2;
      return text;
    }).join('\n\n');
  }else if(fullText.trim()){
    // S2 consumes the referenced ranges. Flag substantial text outside them, not page separators.
    let position=0;
    for(const range of located){
      if(/[\p{L}\p{N}]/u.test(fullText.slice(position,range.start)))partial=true;
      position=range.end;
    }
    if(/[\p{L}\p{N}]/u.test(fullText.slice(position)))partial=true;
  }
  const s1Partial=Boolean(prepared.processingLimits?.length);
  const blocks=entries.map((block,order)=>({blockId:block.blockId,order,kind:block.kind??'paragraph',fullTextRange:located[order]!}));
  const fingerprint=fromHash('knowledge-summary-v1\0'+JSON.stringify(prepared));
  return {
    fingerprint,
    document:{documentId:fingerprint.slice(0,16),fullText,fullTextFormat:'plain',blocks,
      processingLimits:s1Partial?[{code:'S1_PREPARATION_LIMITED',message:'The preparation has coverage limits.'}]:[]},
    citations:new Map(entries.map(({blockId,sourceRef})=>[blockId,{blockId,...(sourceRef?.page?{page:sourceRef.page}:{})}])),
    inputPartial:partial,s1Partial,
  };
}

function measure(text:string,choice:Length,characters:number,isDefault:boolean):Measure{
  let actual:number,minimum:number,maximum:number;
  if(choice.unit==='words'){
    actual=0;
    for(const part of segmenter.segment(text))if(part.isWordLike)actual++;
    minimum=Math.max(1,Math.ceil(choice.value*(1-choice.tolerancePercent/100)));
    maximum=Math.floor(choice.value*(1+choice.tolerancePercent/100));
  }else{
    // Match S2's UTF-16 character and percentage rounding conventions.
    const percent=choice.unit==='source_percent';
    const target=Math.min(percent?Math.round(characters*choice.value/100):choice.value,characters);
    const delta=Math.max(1,Math.round(target*choice.tolerancePercent/100));
    const lo=Math.max(1,target-delta),hi=target+delta;
    actual=percent?text.length*100/characters:text.length;
    minimum=percent?lo*100/characters:lo;
    maximum=percent?hi*100/characters:hi;
  }
  return {...choice,isDefault,actual,minimum,maximum,withinTolerance:actual>=minimum&&actual<=maximum};
}

function normalize(payload:unknown,input:SemanticInput,length:Length,isDefault:boolean,mode:Mode):Summary{
  if(!isRecord(payload)||payload.documentId!==input.document.documentId||!Array.isArray(payload.processingLimits)
    ||payload.processingLimits.some(v=>!isRecord(v)||typeof v.code!=='string'||typeof v.message!=='string'))
    throw failed();
  const value=payload.summary;
  if(value!==undefined&&(!isRecord(value)||typeof value.text!=='string'||!value.text.isWellFormed()||
    value.text.length>maxTextChars||!Array.isArray(value.sourceBlockIds)||value.sourceBlockIds.some(id=>typeof id!=='string')))
    throw failed();
  const normalizedValue=value as {text:string;sourceBlockIds:string[]}|undefined;
  const text=normalizedValue?.text.trim()??'';
  const ids=new Set(normalizedValue?.sourceBlockIds??[]);
  const citations=text?[...ids].flatMap(id=>input.citations.get(id)??[]):[];
  const outputFlags=[];
  if(input.s1Partial)outputFlags.push(flags.s1);
  if(input.inputPartial)outputFlags.push(flags.coverage);
  if(payload.processingLimits.some(limit=>limit.code!=='S1_PREPARATION_LIMITED'))outputFlags.push(flags.external);
  if(text&&citations.length<ids.size)outputFlags.push(flags.citations);
  if(text&&!citations.length)outputFlags.push(flags.missingCitations);
  const measured=measure(text,length,input.document.fullText.length,isDefault);
  if(text&&!measured.withinTolerance)outputFlags.push(flags.tolerance);
  return {status:!text?'empty':outputFlags.length?'partial':'ready',text,citations,flags:outputFlags,length:measured,mode,
    createdAt:new Date().toISOString()};
}

async function parseResponse(response:Response):Promise<unknown>{
  const reader=response.body?.getReader();
  if(!reader)throw failed();
  let total=0; const chunks:Buffer[]=[];
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>maxResultBytes){await reader.cancel();throw failed();}
      chunks.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total))) as unknown;
}

export async function makeSummaryStore(dataDir:string,sources:SourceStore,options:{port?:number;mode?:Mode;timeoutMs?:number}={}){
  const dir=join(await realpath(dataDir),'summaries');
  await mkdir(dir,{mode:0o700,recursive:true});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
    throw new Error('Choisis un dossier privé pour les résumés Knowledge.');
  const port=options.port;
  if(port!==undefined&&(!Number.isSafeInteger(port)||port<1||port>65535))throw new Error('Port S2 invalide.');
  const mode=options.mode??'mock';
  if(!kindMode(mode))throw new Error('Mode S2 invalide.');
  const jobs=new Set<string>();
  const readFrom=(id:string)=>join(dir,id+'.json');
  const enabled=port!==undefined;

  async function load(id:string,input:SemanticInput|null):Promise<Summary|null>{
    if(!input)return null;
    try{
      const file=await open(readFrom(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>maxResultBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
          return null;
        const value:unknown=JSON.parse(await file.readFile('utf8'));
        if(!isRecord(value)||value.schemaVersion!==1||value.fingerprint!==input.fingerprint||!isRecord(value.summary))return null;
        const v=value.summary;
        const isDefault=isRecord(v.length)?v.length.isDefault:undefined;
        if(!['ready','partial','empty'].includes(String(v.status))||typeof v.text!=='string'||!v.text.isWellFormed()||
          v.text.length>maxTextChars||!Array.isArray(v.citations)||!Array.isArray(v.flags)||v.flags.some(f=>!maxFlags.includes(f))||
          typeof isDefault!=='boolean'||!validLength(v.length)||!kindMode(v.mode)||
          typeof v.createdAt!=='string'||!Number.isFinite(Date.parse(v.createdAt)))return null;
        if((v.status==='empty')!==(!v.text))return null;
        const refs=new Map<string,Citation>();
        for(const ref of v.citations){
          if(!isRecord(ref)||typeof ref.blockId!=='string'||!input.citations.has(ref.blockId))return null;
          refs.set(ref.blockId,input.citations.get(ref.blockId)!);
        }
        const {unit,value:target,tolerancePercent}=v.length;
        return {status:v.status as Status,text:v.text,citations:[...refs.values()],flags:v.flags,
          length:measure(v.text,{unit,value:target,tolerancePercent},input.document.fullText.length,isDefault),
          mode:v.mode,createdAt:v.createdAt};
      }finally{await file.close();}
    }catch{return null;}
  }

  async function save(id:string,input:SemanticInput,summary:Summary){
    const body=JSON.stringify({schemaVersion:1,fingerprint:input.fingerprint,summary} satisfies Cache);
    if(Buffer.byteLength(body,'utf8')>maxResultBytes)throw failed();
    const temp=join(dir,'.summary-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(body);await file.sync();}finally{await file.close();}
      await rename(temp,readFrom(id));
    }finally{await rm(temp,{force:true});}
  }

  function buildRequest(input:SemanticInput,length:Length){
    const wire=JSON.stringify({document:input.document,options:{outputs:['summary'],summary:{length}}} satisfies SemanticRequest);
    if(Buffer.byteLength(wire,'utf8')>maxRequestBytes)throw tooLarge();
    return wire;
  }
  async function sourceInput(id:string){
    if(!sourceIdPattern.test(id))throw new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');
    return projectInput((await sources.get(id)).prepared);
  }

  return {
    async read(id:string){
      const input=await sourceInput(id);
      let reason:'disabled'|'not_prepared'|'too_large'|null=!enabled?'disabled':!input?'not_prepared':null;
      if(input&&enabled){
        try{buildRequest(input,defaultLength(input.document.fullText.length));}
        catch(error){if(error instanceof ApiError&&error.code==='SUMMARY_TOO_LARGE')reason='too_large';else throw error;}
      }
      return {enabled,mode:enabled?mode:null,canSummarize:reason===null,reason,summary:await load(id,input)};
    },
    async generate(id:string,request:unknown){
      const requested=requestedLength(request);
      if(!enabled)throw new ApiError(503,'S2_SUMMARY_DISABLED','La génération de résumés est désactivée sur ce pilote.');
      if(jobs.has(id))throw new ApiError(409,'SUMMARY_IN_PROGRESS','Un résumé de cette source est déjà en cours.');
      if(jobs.size>=2)throw new ApiError(503,'SUMMARY_BUSY','Deux résumés sont déjà en cours. Tu peux réessayer.');
      jobs.add(id);
      try{
        const input=await sourceInput(id);
        if(!input)throw new ApiError(409,'SUMMARY_NOT_READY','Prépare d’abord une source avec des blocs de texte exploitables.');
        const length=requested??defaultLength(input.document.fullText.length);
        const wire=buildRequest(input,length);
        const signal=AbortSignal.timeout(options.timeoutMs??60_000);
        let summary:Summary;
        try{
          const response=await fetch('http://127.0.0.1:'+port+'/v1/semantic/analyze',{
            method:'POST',redirect:'error',signal,body:wire,
            headers:{'content-type':'application/json',accept:'application/json','x-execution-mode':mode},
          });
          if(!response.ok){await response.body?.cancel();throw failed();}
          summary=normalize(await parseResponse(response),input,length,requested===null,mode);
        }catch{
          if(signal.aborted)throw new ApiError(504,'S2_SUMMARY_TIMEOUT','S2 n’a pas répondu à temps. La source et le dernier résumé sont conservés.');
          throw failed();
        }
        const latest=await sourceInput(id);
        if(latest?.fingerprint!==input.fingerprint)
          throw new ApiError(409,'SUMMARY_PREPARATION_CHANGED','La préparation S1 a changé. Relance le résumé sur la nouvelle version.');
        await save(id,input,summary);
        return {enabled,mode,canSummarize:true,reason:null,summary};
      }finally{jobs.delete(id);}
    },
  };
}
