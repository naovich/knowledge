/**
 * Provisional Knowledge-side validation for a future real S3 response.
 * This module performs no analysis, ranking, I/O or Knowledge mutation.
 */
export const importantNotionStatuses=['new','close','already_present','mastered','weak','uncertain'] as const;
export type ImportantNotionStatus=typeof importantNotionStatuses[number];

type S1Reference={page?:number;timestampStartSec?:number;timestampEndSec?:number};
type S1Block={blockId:string;sourceRef?:S1Reference};
type ExistingNotion={id:string;name:string;domainId:string;courseId:string;sectionId:string};
type ContextNotion=ExistingNotion & {sourceBlockIds?:readonly string[]};
type Candidate={id:string;sourceBlockIds:readonly string[]};
export type ImportantNotionContext={
  documentId:string;
  blocks:readonly S1Block[];
  candidates:readonly Candidate[];
  existingNotions:readonly ContextNotion[];
};
type Origin={kind:'candidate'|'existing_notion';id:string};
type ResolvedReference=S1Reference & {documentId:string;blockId:string};
export type ImportantNotion={
  selectedFrom:Origin;
  label:string;
  description?:string;
  status?:ImportantNotionStatus;
  closeTo:ExistingNotion[];
  sourceRefs:ResolvedReference[];
  justification?:string;
};
type FailureCode='INVALID_CONTEXT'|'INVALID_RESPONSE'|'INVALID_STATUS'|'UNKNOWN_ORIGIN'|'INVALID_EXISTING_MATCH'|'INVALID_SOURCE_REF'|'AMBIGUOUS_RESULT';
type Result=
  | {ok:true;result:{kind:'important_notions';notions:ImportantNotion[]};aiOnlyParts?:{description:string}[]}
  | {ok:false;error:{code:FailureCode;path:string}};
type ResultFailure=Extract<Result,{ok:false}>;
const failure=(code:FailureCode,path:string):ResultFailure=>({ok:false,error:{code,path}});

const statuses=new Set<ImportantNotionStatus>(importantNotionStatuses);
const exactMatchStatuses=new Set<ImportantNotionStatus>(['already_present','mastered','weak']);
const notionId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const documentId=/^[a-f0-9]{16}$/;
const blockId=/^b\d{4,20}$/;
const candidateId=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const record=(v:unknown):v is Record<string,unknown>=>{
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const prototype=Object.getPrototypeOf(v);
  return prototype===null||prototype===Object.prototype;
};
const has=(v:Record<string,unknown>,key:string)=>Object.hasOwn(v,key);
const shape=(v:Record<string,unknown>,allowed:readonly string[])=>Object.keys(v).every(key=>allowed.includes(key));
const matches=(pattern:RegExp,v:unknown):v is string=>typeof v==='string'&&pattern.test(v);
const second=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const page=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const status=(v:unknown):v is ImportantNotionStatus=>statuses.has(v as ImportantNotionStatus);
const text=(v:unknown,max:number,singleLine=false):string|undefined=>{
  if(typeof v!=='string'||!v.isWellFormed()||v.length>max||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v)||(singleLine&&/[\r\n\t]/u.test(v)))return undefined;
  return v.trim()||undefined;
};

/** Reconcile untrusted S3 output with the exact request context, never by label.
 * A single invalid or ambiguous row rejects the complete batch. */
export function reconcileImportantNotions(payload:unknown,context:ImportantNotionContext):Result{
  if(!matches(documentId,context.documentId))return failure('INVALID_CONTEXT','documentId');
  if(!Array.isArray(context.blocks)||context.blocks.length>5000)return failure('INVALID_CONTEXT','blocks');
  if(!Array.isArray(context.candidates)||context.candidates.length>100)return failure('INVALID_CONTEXT','candidates');
  if(!Array.isArray(context.existingNotions)||context.existingNotions.length>500)return failure('INVALID_CONTEXT','existingNotions');

  const blockRefs=new Map<string,ResolvedReference>();
  for(const [i,block] of context.blocks.entries()){
    if(!record(block)||!matches(blockId,block.blockId)||blockRefs.has(block.blockId))
      return failure('INVALID_CONTEXT','blocks.'+i);
    const ref=block.sourceRef;
    const canonical={documentId:context.documentId,blockId:block.blockId} as ResolvedReference;
    if(ref!==undefined){
      if(!record(ref))return failure('INVALID_CONTEXT','blocks.'+i+'.sourceRef');
      const paged=has(ref,'page'),timed=has(ref,'timestampStartSec')||has(ref,'timestampEndSec');
      if(paged&&timed)return failure('INVALID_CONTEXT','blocks.'+i+'.sourceRef');
      if(paged){
        if(!page(ref.page))return failure('INVALID_CONTEXT','blocks.'+i+'.sourceRef.page');
        canonical.page=ref.page;
      }
      if(timed){
        if(!second(ref.timestampStartSec)||!second(ref.timestampEndSec)||ref.timestampEndSec<=ref.timestampStartSec)
          return failure('INVALID_CONTEXT','blocks.'+i+'.sourceRef');
        canonical.timestampStartSec=ref.timestampStartSec;
        canonical.timestampEndSec=ref.timestampEndSec;
      }
    }
    blockRefs.set(block.blockId,canonical);
  }

  function verified(ids:unknown):Set<string>|undefined{
    if(!Array.isArray(ids)||ids.length>5000)return undefined;
    const set=new Set<string>();
    for(const id of ids){
      if(typeof id!=='string'||!blockRefs.has(id)||set.has(id))return undefined;
      set.add(id);
    }
    return set;
  }
  const candidates=new Map<string,Set<string>>();
  for(const [i,candidate] of context.candidates.entries()){
    if(!record(candidate)||!matches(candidateId,candidate.id)||candidates.has(candidate.id))
      return failure('INVALID_CONTEXT','candidates.'+i);
    const allowed=verified(candidate.sourceBlockIds);
    if(!allowed)return failure('INVALID_CONTEXT','candidates.'+i+'.sourceBlockIds');
    candidates.set(candidate.id,allowed);
  }
  const existing=new Map<string,{identity:ExistingNotion;allowed:Set<string>}>();
  for(const [i,notion] of context.existingNotions.entries()){
    if(!record(notion)||!matches(notionId,notion.id)||existing.has(notion.id)||
      !matches(notionId,notion.domainId)||!matches(notionId,notion.courseId)||!matches(notionId,notion.sectionId))
      return failure('INVALID_CONTEXT','existingNotions.'+i);
    const name=text(notion.name,240,true);
    const allowed=verified(notion.sourceBlockIds===undefined?[]:notion.sourceBlockIds);
    if(!name||!allowed)return failure('INVALID_CONTEXT','existingNotions.'+i);
    existing.set(notion.id,{identity:{id:notion.id,name,domainId:notion.domainId,courseId:notion.courseId,sectionId:notion.sectionId},allowed});
  }

  if(!record(payload)||!shape(payload,['result','aiOnlyParts'])||!record(payload.result)||
    !shape(payload.result,['kind','notions'])||payload.result.kind!=='important_notions'||
    !Array.isArray(payload.result.notions)||payload.result.notions.length>100)
    return failure('INVALID_RESPONSE','result');

  let aiOnlyParts:{description:string}[]|undefined;
  if(has(payload,'aiOnlyParts')){
    if(!Array.isArray(payload.aiOnlyParts)||payload.aiOnlyParts.length>40)
      return failure('INVALID_RESPONSE','aiOnlyParts');
    aiOnlyParts=[];
    for(const [i,entry] of payload.aiOnlyParts.entries()){
      const description=record(entry)&&shape(entry,['description'])?text(entry.description,2000):undefined;
      if(!description)return failure('INVALID_RESPONSE','aiOnlyParts.'+i);
      aiOnlyParts.push({description});
    }
  }

  const notions:ImportantNotion[]=[];
  const selected=new Set<string>();
  for(const [i,row] of payload.result.notions.entries()){
    const path='result.notions.'+i;
    if(!record(row)||!shape(row,['selectedFrom','label','description','status','closeTo','sourceRefs','justification']))
      return failure('INVALID_RESPONSE',path);
    const label=text(row.label,240,true);
    const description=has(row,'description')?text(row.description,4000):undefined;
    const justification=has(row,'justification')?text(row.justification,4000):undefined;
    if(!label||(has(row,'description')&&!description)||(has(row,'justification')&&!justification))
      return failure('INVALID_RESPONSE',path);

    const origin=row.selectedFrom;
    if(!record(origin)||!shape(origin,['kind','id'])||typeof origin.id!=='string'||
      (origin.kind!=='candidate'&&origin.kind!=='existing_notion'))return failure('UNKNOWN_ORIGIN',path+'.selectedFrom');
    const allowed=origin.kind==='candidate'?candidates.get(origin.id):existing.get(origin.id)?.allowed;
    if(!allowed)return failure('UNKNOWN_ORIGIN',path+'.selectedFrom.id');
    const originKey=origin.kind+':'+origin.id;
    if(selected.has(originKey))return failure('AMBIGUOUS_RESULT',path+'.selectedFrom');
    selected.add(originKey);

    const notionStatus=row.status;
    if(has(row,'status')&&!status(notionStatus))return failure('INVALID_STATUS',path+'.status');
    const verifiedStatus=status(notionStatus)?notionStatus:undefined;

    const closeTo:ExistingNotion[]=[];
    const matchIds=new Set<string>();
    const matchesRaw=has(row,'closeTo')?row.closeTo:[];
    if(!Array.isArray(matchesRaw)||matchesRaw.length>25)return failure('INVALID_EXISTING_MATCH',path+'.closeTo');
    for(const [j,match] of matchesRaw.entries()){
      const refPath=path+'.closeTo.'+j;
      if(!record(match)||!shape(match,['notionId'])||typeof match.notionId!=='string'||matchIds.has(match.notionId))
        return failure('INVALID_EXISTING_MATCH',refPath);
      const item=existing.get(match.notionId);
      if(!item)return failure('INVALID_EXISTING_MATCH',refPath);
      matchIds.add(match.notionId);
      closeTo.push({...item.identity});
    }
    if(verifiedStatus==='new'&&(closeTo.length||origin.kind==='existing_notion'))
      return failure('INVALID_EXISTING_MATCH',path+'.status');
    if(verifiedStatus&&exactMatchStatuses.has(verifiedStatus)&&(closeTo.length!==1||
      (origin.kind==='existing_notion'&&origin.id!==closeTo[0]?.id)))
      return failure('INVALID_EXISTING_MATCH',path+'.closeTo');

    const sourceRefs:ResolvedReference[]=[];
    const cited=new Set<string>();
    const refsRaw=has(row,'sourceRefs')?row.sourceRefs:[];
    if(!Array.isArray(refsRaw)||refsRaw.length>5000)return failure('INVALID_SOURCE_REF',path+'.sourceRefs');
    for(const [j,ref] of refsRaw.entries()){
      const refPath=path+'.sourceRefs.'+j;
      if(!record(ref)||!shape(ref,['documentId','blockId'])||ref.documentId!==context.documentId||
        typeof ref.blockId!=='string'||!allowed.has(ref.blockId)||cited.has(ref.blockId))
        return failure('INVALID_SOURCE_REF',refPath);
      const canonical=blockRefs.get(ref.blockId);
      if(!canonical)return failure('INVALID_SOURCE_REF',refPath);
      cited.add(ref.blockId);
      sourceRefs.push({...canonical});
    }

    notions.push({
      selectedFrom:{kind:origin.kind,id:origin.id},label,
      ...(description?{description}:{}),...(verifiedStatus?{status:verifiedStatus}:{}),
      closeTo,sourceRefs,...(justification?{justification}:{}),
    });
  }
  return {ok:true,result:{kind:'important_notions',notions},...(aiOnlyParts?{aiOnlyParts}:{})};
}
