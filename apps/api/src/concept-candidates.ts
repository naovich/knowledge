import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import type { S2RequestGuard } from './s2-request-guard.ts';
import { maxS2RequestBytes, maxS2ResponseBytes, postS2, projectS2Input, type S2Citation, type S2Mode, type SemanticInput } from './s2-transport.ts';
import { sourceIdPattern, type SourceStore } from './storage.ts';

type Candidate = {label:string;definition?:string;aliases:string[];citations:S2Citation[];isInference:boolean};
type Analysis = {
  status:'ready'|'partial'|'empty';candidates:Candidate[];flags:string[]; mode:S2Mode;createdAt:string;
};
function withFeedbackVersion(id:string,fingerprint:string|undefined,analysis:Analysis|null):(Analysis&{feedbackVersion?:string})|null{
  if(!fingerprint||!analysis||analysis.status==='empty'||!analysis.candidates.length)return analysis;
  const {status,candidates,flags,mode,createdAt}=analysis;
  // Serialize every normalized field explicitly, including citation coordinates
  // and display order. Scope binds the receipt to this import and preparation.
  const feedbackVersion=createHash('sha256').update('knowledge-concept-analysis-feedback/v1\0').update(JSON.stringify([
    id,fingerprint,status,candidates.map(({label,definition,aliases,citations,isInference})=>[
      label,definition??null,aliases,citations.map(({blockId,page,timestampStartSec,timestampEndSec})=>
        [blockId,page??null,timestampStartSec??null,timestampEndSec??null]),isInference,
    ]),flags,mode,createdAt,
  ])).digest('hex');
  return {...analysis,feedbackVersion};
}
const isRecord=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const flags={
  s1:'La préparation S1 signale des limites.',
  coverage:'L’analyse repose sur les blocs de texte disponibles.',
  external:'S2 signale un résultat incomplet.',
  citations:'Des références non vérifiables ont été ignorées.',
  unverified:'Des propositions de S2 sans source vérifiable ont été ignorées.',
  invalid:'Des propositions de S2 incomplètes ou invalides ont été ignorées.',
  truncated:'La liste est limitée aux 100 premières propositions de S2.',
};
const allowedFlags=new Set(Object.values(flags));
const failed=()=>new ApiError(502,'S2_CONCEPTS_FAILED','S2 est indisponible ou a renvoyé un résultat invalide. La source et la dernière liste sont conservées.');
const tooLarge=()=>new ApiError(413,'CONCEPTS_TOO_LARGE','Le texte préparé dépasse la taille que S2 accepte pour l’analyse de notions.');
const invalid=()=>new ApiError(400,'INVALID_CONCEPTS_OPTIONS','L’analyse S2 des notions ne demande aucune option.');

function clean(value:unknown,max:number):string|undefined{
  if(typeof value!=='string'||value.length>max||!value.isWellFormed()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))
    return undefined;
  const text=value.trim();
  return text?text:undefined;
}

function readCandidate(value:unknown,input:SemanticInput,cached=false):{candidate?:Candidate;warnings:string[]}{
  if(!isRecord(value))return {warnings:[flags.invalid]};
  const label=clean(value.label,240);
  if(!label||value.isInference!==undefined&&typeof value.isInference!=='boolean')return {warnings:[flags.invalid]};
  const warnings:string[]=[];
  const definition=value.definition===undefined?undefined:clean(value.definition,4000);
  if(value.definition!==undefined&&!definition)warnings.push(flags.invalid);
  const rawAliases=value.aliases??[];
  const aliases=Array.isArray(rawAliases)
    ? [...new Set(rawAliases.flatMap(alias=>clean(alias,240)??[]))]
    : [];
  if(!Array.isArray(rawAliases)||rawAliases.some(alias=>!clean(alias,240))||aliases.length>20)warnings.push(flags.invalid);
  const rawIds=cached&&Array.isArray(value.citations)
    ?value.citations.map(ref=>isRecord(ref)?ref.blockId:undefined):value.sourceBlockIds;
  if(!Array.isArray(rawIds)||rawIds.some(id=>typeof id!=='string'))return {warnings:[flags.invalid]};
  const unique=new Set(rawIds as string[]);
  const citations=[...unique].flatMap(id=>input.citations.get(id)??[]);
  if(citations.length!==unique.size)warnings.push(flags.citations);
  const isInference=value.isInference===true;
  // S2 requires a source unless the candidate is explicitly marked as an inference.
  if(!citations.length&&!isInference)return {warnings:[...warnings,flags.unverified]};
  if(cached&&warnings.length)return {warnings};
  return {candidate:{label,...(definition?{definition}:{}),aliases:aliases.slice(0,20),citations,isInference},warnings};
}

function normalize(payload:unknown,input:SemanticInput,mode:S2Mode):Analysis{
  if(!isRecord(payload)||payload.documentId!==input.document.documentId||!Array.isArray(payload.processingLimits)
    ||payload.processingLimits.some(v=>!isRecord(v)||typeof v.code!=='string'||typeof v.message!=='string')
    ||(payload.conceptCandidates!==undefined&&!Array.isArray(payload.conceptCandidates)))throw failed();
  const candidates:Candidate[]=[];
  const seen=new Set<string>(),warnings=new Set<string>();
  if(input.s1Partial)warnings.add(flags.s1);
  if(input.inputPartial)warnings.add(flags.coverage);
  if(payload.processingLimits.some(limit=>limit.code!=='S1_PREPARATION_LIMITED'))warnings.add(flags.external);
  const incoming=payload.conceptCandidates??[];
  if(incoming.length>100)warnings.add(flags.truncated);
  for(const item of incoming.slice(0,100)){
    const {candidate,warnings:issues}=readCandidate(item,input);
    for(const issue of issues)warnings.add(issue);
    if(!candidate)continue;
    // Do not collapse candidates merely because their labels are equal.
    const key=JSON.stringify(candidate);
    if(!seen.has(key)){seen.add(key);candidates.push(candidate);}
  }
  return {status:!candidates.length?'empty':warnings.size?'partial':'ready',candidates,flags:[...warnings],mode,
    createdAt:new Date().toISOString()};
}

export async function makeConceptCandidateStore(dataDir:string,sources:SourceStore,options:{port?:number;mode?:S2Mode;timeoutMs?:number;guard?:S2RequestGuard}={}){
  const dir=join(await realpath(dataDir),'concept-candidates');
  await mkdir(dir,{mode:0o700,recursive:true});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
    throw new Error('Choisis un dossier privé pour les résultats S2.');
  const port=options.port;
  if(port!==undefined&&(!Number.isSafeInteger(port)||port<1||port>65535))throw new Error('Port S2 invalide.');
  const mode=options.mode??'mock';
  if(mode!=='mock'&&mode!=='llm')throw new Error('Mode S2 invalide.');
  const enabled=port!==undefined,jobs=new Set<string>();
  const path=(id:string)=>join(dir,id+'.json');

  async function load(id:string,input:SemanticInput|null):Promise<Analysis|null>{
    if(!input)return null;
    try{
      const file=await open(path(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>maxS2ResponseBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))return null;
        const value:unknown=JSON.parse(await file.readFile('utf8'));
        if(!isRecord(value)||value.schemaVersion!==1||value.fingerprint!==input.fingerprint||!isRecord(value.analysis))return null;
        const a=value.analysis;
        if(!['ready','partial','empty'].includes(String(a.status))||!Array.isArray(a.candidates)||a.candidates.length>100||
          !Array.isArray(a.flags)||a.flags.some(f=>!allowedFlags.has(f))||(a.mode!=='mock'&&a.mode!=='llm')||
          typeof a.createdAt!=='string'||!Number.isFinite(Date.parse(a.createdAt)))return null;
        if((a.status==='empty')!==(!a.candidates.length))return null;
        const candidates:Candidate[]=[];
        for(const row of a.candidates){
          const {candidate}=readCandidate(row,input,true);
          if(!candidate)return null;
          candidates.push(candidate);
        }
        return {status:a.status as Analysis['status'],candidates,flags:a.flags,mode:a.mode,createdAt:a.createdAt};
      }finally{await file.close();}
    }catch{return null;}
  }

  async function save(id:string,input:SemanticInput,analysis:Analysis){
    const body=JSON.stringify({schemaVersion:1,fingerprint:input.fingerprint,analysis});
    if(Buffer.byteLength(body,'utf8')>maxS2ResponseBytes)throw failed();
    const temp=join(dir,'.candidates-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(body);await file.sync();}finally{await file.close();}
      await rename(temp,path(id));
    }finally{await rm(temp,{force:true});}
  }

  function buildRequest(input:SemanticInput){
    const wire=JSON.stringify({document:input.document,options:{outputs:['conceptCandidates']}});
    if(Buffer.byteLength(wire,'utf8')>maxS2RequestBytes)throw tooLarge();
    return wire;
  }
  async function sourceInput(id:string){
    if(!sourceIdPattern.test(id))throw new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');
    return projectS2Input((await sources.get(id)).prepared);
  }

  return {
    async read(id:string){
      const input=await sourceInput(id);
      let reason:'disabled'|'not_prepared'|'too_large'|null=!enabled?'disabled':!input?'not_prepared':null;
      if(input&&enabled){
        try{buildRequest(input);}
        catch(error){if(error instanceof ApiError&&error.code==='CONCEPTS_TOO_LARGE')reason='too_large';else throw error;}
      }
      return {enabled,mode:enabled?mode:null,canAnalyze:reason===null,reason,analysis:withFeedbackVersion(id,input?.fingerprint,await load(id,input))};
    },
    async generate(id:string,request:unknown){
      if(!isRecord(request)||Object.keys(request).length!==0)throw invalid();
      if(port===undefined)throw new ApiError(503,'S2_CONCEPTS_DISABLED','L’analyse des notions par S2 est désactivée sur ce pilote.');
      if(jobs.has(id))throw new ApiError(409,'CONCEPTS_IN_PROGRESS','Une analyse de cette source est déjà en cours.');
      if(jobs.size>=2)throw new ApiError(503,'CONCEPTS_BUSY','Deux analyses de notions sont déjà en cours. Tu peux réessayer.');
      jobs.add(id);
      try{
        const input=await sourceInput(id);
        if(!input)throw new ApiError(409,'CONCEPTS_NOT_READY','Prépare d’abord une source avec des blocs de texte exploitables.');
        const wire=buildRequest(input);
        options.guard?.(mode);
        const signal=AbortSignal.timeout(options.timeoutMs??60_000);
        let analysis:Analysis;
        try{analysis=normalize(await postS2(port,mode,wire,signal),input,mode);}
        catch{
          if(signal.aborted)throw new ApiError(504,'S2_CONCEPTS_TIMEOUT','S2 n’a pas répondu à temps. La source et la dernière liste sont conservées.');
          throw failed();
        }
        const latest=await sourceInput(id);
        if(latest?.fingerprint!==input.fingerprint)
          throw new ApiError(409,'CONCEPTS_PREPARATION_CHANGED','La préparation S1 a changé. Relance l’analyse sur la nouvelle version.');
        await save(id,input,analysis);
        return {enabled,mode,canAnalyze:true,reason:null,analysis:withFeedbackVersion(id,input.fingerprint,analysis)};
      }finally{jobs.delete(id);}
    },
  };
}

export type ConceptCandidateStore=Awaited<ReturnType<typeof makeConceptCandidateStore>>;
