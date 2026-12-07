import type {TargetLevel} from './course-model.ts';

export type S3MockCoursePlanRef={
  sourceId:string;sourceName:string;blockId:string;preparedVersion:string;page?:number;
};
export type S3MockCoursePlanProposal={
  schemaVersion:1;proposalKind:'s3-mock-preview';executionMode:'mock';disclosure:'S3 mock — pas une IA';
  courseId:string;courseRevision:number;targetLevel:TargetLevel;title:string;sourceIds:string[];
  sourceVersions:Array<{sourceId:string;preparedVersion:string}>;
  modules:Array<{id:string;title:string;items:Array<{
    id:string;title:string;description:string;provenance:'source'|'generated';refs:S3MockCoursePlanRef[];
  }>}>;
  warnings:Array<{code:string;message:string;sourceId?:string}>;
  unusableSources:Array<{sourceId:string;reason:string;message:string}>;
};
export type S3Capability={enabled:boolean;mode:'mock'|'off';disclosure:'S3 mock — pas une IA'};

const levels=new Set<TargetLevel>(['beginner','intermediate','advanced','expert']);
const id=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const version=/^[a-f0-9]{64}$/;
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const text=(value:unknown,maximum:number):value is string=>typeof value==='string'&&value.length>0&&value.length<=maximum&&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);

export class S3CoursePlanApiError extends Error{
  constructor(public readonly status:number,public readonly code:string,serverMessage?:string){
    const labels:Record<string,string>={
      S3_DISABLED:'S3 est désactivé sur ce serveur. La prévisualisation déterministe reste disponible.',
      INVALID_S3_SELECTION:'La sélection S3 est invalide. Choisis à nouveau les sources et le niveau.',
      S3_SOURCE_INCOMPATIBLE:'Une source ne fournit plus des offsets S1 vérifiables. Relance sa préparation.',
      S3_MOCK_ARTIFACT_INVALID:'Un résultat S2 simulé n’est plus compatible avec sa source préparée.',
      S3_SOURCE_UNAVAILABLE:'Une source sélectionnée n’est plus disponible. Recharge la liste puis réessaie.',
      S3_SOURCE_CHANGED:'Une source a changé pendant la préparation. La prévisualisation actuelle est conservée.',
      S3_COURSE_CHANGED:'Le cours a changé pendant la préparation. La prévisualisation actuelle est conservée.',
      S3_TIMEOUT:'S3 mock n’a pas répondu à temps. La prévisualisation actuelle est conservée.',
      S3_UNAVAILABLE:'S3 mock local est indisponible. La prévisualisation déterministe reste disponible.',
      S3_INVALID_RESPONSE:'S3 mock a renvoyé une proposition invalide. Aucun résultat n’a été publié.',
    };
    super(labels[code]??(status>=500?'S3 mock local est indisponible. Réessaie sans perdre l’aperçu courant.':serverMessage??'La demande S3 mock n’a pas abouti.'));
  }
}

function path(domainId:string,courseId:string){
  return '/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/plan-proposals/s3-mock';
}

async function request(pathname:string,signal:AbortSignal,init?:RequestInit):Promise<unknown>{
  let response:Response;
  try{response=await fetch(pathname,{credentials:'same-origin',signal,...init,headers:{Accept:'application/json',...init?.headers}});}
  catch(error){if(signal.aborted)throw error;throw new S3CoursePlanApiError(503,'S3_UNAVAILABLE');}
  const body:unknown=await response.json().catch(()=>null);
  if(!response.ok){
    const raw=record(body)&&record(body.error)?body.error:null;
    throw new S3CoursePlanApiError(response.status,typeof raw?.code==='string'?raw.code:'S3_UNAVAILABLE',typeof raw?.message==='string'?raw.message:undefined);
  }
  return body;
}

function capability(value:unknown):S3Capability{
  if(!record(value)||typeof value.enabled!=='boolean'||(value.mode!=='mock'&&value.mode!=='off')||
    value.enabled!==(value.mode==='mock')||value.disclosure!=='S3 mock — pas une IA')throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return value as S3Capability;
}

function proposal(value:unknown,courseId:string):S3MockCoursePlanProposal{
  if(!record(value)||value.schemaVersion!==1||value.proposalKind!=='s3-mock-preview'||value.executionMode!=='mock'||
    value.disclosure!=='S3 mock — pas une IA'||value.courseId!==courseId||!Number.isSafeInteger(value.courseRevision)||Number(value.courseRevision)<1||
    !levels.has(value.targetLevel as TargetLevel)||!text(value.title,240)||!Array.isArray(value.sourceIds)||!Array.isArray(value.sourceVersions)||
    !Array.isArray(value.modules)||!Array.isArray(value.warnings)||!Array.isArray(value.unusableSources))
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  if(value.sourceIds.length<1||value.sourceIds.length>16||value.sourceIds.some(sourceId=>typeof sourceId!=='string'||!id.test(sourceId))||
    new Set(value.sourceIds).size!==value.sourceIds.length||value.sourceVersions.length!==value.sourceIds.length)
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  const versions=new Map<string,string>();
  for(const entry of value.sourceVersions){
    if(!record(entry)||typeof entry.sourceId!=='string'||!value.sourceIds.includes(entry.sourceId)||typeof entry.preparedVersion!=='string'||
      !version.test(entry.preparedVersion)||versions.has(entry.sourceId))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
    versions.set(entry.sourceId,entry.preparedVersion);
  }
  for(const module of value.modules){
    if(!record(module)||!text(module.id,128)||!text(module.title,240)||!Array.isArray(module.items))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
    for(const item of module.items){
      if(!record(item)||!text(item.id,128)||!text(item.title,240)||!text(item.description,4000)||
        (item.provenance!=='source'&&item.provenance!=='generated')||!Array.isArray(item.refs)||
        (item.provenance==='source')!==Boolean(item.refs.length))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
      for(const ref of item.refs){
        if(!record(ref)||typeof ref.sourceId!=='string'||typeof ref.blockId!=='string'||!id.test(ref.blockId)||
          !text(ref.sourceName,240)||typeof ref.preparedVersion!=='string'||versions.get(ref.sourceId)!==ref.preparedVersion||
          (ref.page!==undefined&&(!Number.isSafeInteger(ref.page)||Number(ref.page)<1)))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
      }
    }
  }
  if(value.warnings.length>100||value.unusableSources.length>16||value.warnings.some(warning=>!record(warning)||!text(warning.code,80)||!text(warning.message,2000)||
      (warning.sourceId!==undefined&&(typeof warning.sourceId!=='string'||!versions.has(warning.sourceId))))||
    value.unusableSources.some(source=>!record(source)||typeof source.sourceId!=='string'||!versions.has(source.sourceId)||!text(source.reason,80)||!text(source.message,2000)))
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return value as S3MockCoursePlanProposal;
}

export async function readS3CoursePlanCapability(domainId:string,courseId:string,signal:AbortSignal){
  return capability(await request(path(domainId,courseId),signal));
}

export async function generateS3MockCoursePlan(domainId:string,courseId:string,sourceIds:string[],targetLevel:TargetLevel,signal:AbortSignal){
  const body=await request(path(domainId,courseId),signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceIds,targetLevel})});
  if(!record(body)||!Object.hasOwn(body,'proposal'))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return proposal(body.proposal,courseId);
}
