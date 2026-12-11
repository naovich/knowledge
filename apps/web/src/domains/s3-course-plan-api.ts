import type {TargetLevel} from './course-model.ts';
import {parseTopicPlanPreview,topicModelPlanDisclosure,TopicPlanResponseError,type TopicPlanInput,type TopicPlanMode,type TopicPlanPreview} from './topic-plan-model.ts';

export type S3MockCoursePlanRef={
  sourceId:string;sourceName:string;blockId:string;preparedVersion:string;page?:number;
};
/** E3-US03: a notion the model suggests for a source-backed item. Read-only: never adopted by the preview. */
export type S3SuggestedNotion={id:string;label:string;definition?:string;refs:S3MockCoursePlanRef[]};
export type S3MockCoursePlanAdoption=
  |{eligible:true;status:'eligible';proposalId:string;expiresAt:string;disclosure:'S3 mock — pas une IA'}
  |{eligible:false;status:'unusable';reasonCode:'ADOPTION_PLAN_UNUSABLE';reason:string;disclosure:'S3 mock — pas une IA'};
export type S3MockCoursePlanProposal={
  schemaVersion:1;proposalKind:'s3-mock-preview';executionMode:'mock';disclosure:'S3 mock — pas une IA';
  courseId:string;courseRevision:number;targetLevel:TargetLevel;title:string;sourceIds:string[];
  sourceVersions:Array<{sourceId:string;preparedVersion:string}>;
  modules:Array<{id:string;title:string;items:Array<{
    id:string;title:string;description:string;provenance:'source'|'generated';refs:S3MockCoursePlanRef[];
    /** Model preview only (rejected on the mock preview). */
    suggestedNotions?:S3SuggestedNotion[];
  }>}>;
  warnings:Array<{code:string;message:string;sourceId?:string}>;
  unusableSources:Array<{sourceId:string;reason:string;message:string}>;
  adoption?:S3MockCoursePlanAdoption;
};
const modelDisclosure='Aperçu produit en mode modèle S3, sans intégration automatique.' as const;
const modelStructureDisclosure='Plan proposé par IA (S3)' as const;
export type S3ModelApplyOutline=readonly {name:string;moduleId?:string;chapters:readonly {
  name:string;blockId?:string;origin:'source'|'generated';sections:readonly string[];
}[]}[];
export type S3ModelStructureApplication=
  | {eligible:true;status:'eligible';proposalId:string;expiresAt:string;counts:{modules:number;chapters:number;sections:number};outline?:S3ModelApplyOutline;disclosure:typeof modelStructureDisclosure}
  | {eligible:false;status:'unusable';reasonCode:'ADOPTION_PLAN_UNUSABLE';reason:string;disclosure:typeof modelStructureDisclosure};
export type S3SuggestedNotionLink={fromNotionId:string;toNotionId:string};
export type S3SuggestedTag={notionId:string;label:string;context:string;scope:'course';
  match:'exact-context'|'compare'|'none';count:number;comparisonVersion:string;confirmation:'create'|'reuse'|null;
  candidates:Array<{label:string;description:string;scope:'global'|'domain'|'course';exactContext:boolean}>};
export type S3ModelCoursePlanProposal=Omit<S3MockCoursePlanProposal,'proposalKind'|'executionMode'|'disclosure'|'adoption'>&{
  proposalKind:'s3-model-preview';executionMode:'model';disclosure:typeof modelDisclosure;readOnly:true;reportReceipt?:string;
  notionReceipt?:{id:string;expiresAt:number};structureApplication?:S3ModelStructureApplication;suggestedLinks?:S3SuggestedNotionLink[];suggestedTags?:S3SuggestedTag[];
};
type PlanContent=Omit<S3ModelCoursePlanProposal,'proposalKind'|'executionMode'|'disclosure'|'readOnly'|'reportReceipt'|'notionReceipt'|'structureApplication'|'suggestedLinks'|'suggestedTags'>;
export type S3MockCoursePlanApplied={
  proposalId:string;courseId:string;courseRevision:number;structureRevision:number;
  replayed:boolean;createdCount:number;firstSectionId?:string;disclosure:'S3 mock — pas une IA';
};
export type S3Capability={enabled:boolean;mode:'mock'|'off';disclosure:'S3 mock — pas une IA'};

const levels=new Set<TargetLevel>(['beginner','intermediate','advanced','expert']);
const id=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const version=/^[a-f0-9]{64}$/;
const proposalIdPattern=/^[A-Za-z0-9_-]{32}$/;
const isoTimestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const text=(value:unknown,maximum:number):value is string=>typeof value==='string'&&value.length>0&&value.length<=maximum&&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);

export class S3CoursePlanApiError extends Error{
  constructor(public readonly status:number,public readonly code:string,serverMessage?:string){
    const labels:Record<string,string>={
      S3_DISABLED:'La création de plan n’est pas activée. Le plan automatique reste disponible.',
      INVALID_S3_SELECTION:'La sélection est invalide. Choisis à nouveau les sources et le niveau.',
      S3_SOURCE_INCOMPATIBLE:'Un document n’est plus lisible de façon fiable. Relance sa préparation.',
      S3_MOCK_ARTIFACT_INVALID:'Une analyse de démonstration ne correspond plus à son document. Relance l’analyse.',
      S3_SOURCE_UNAVAILABLE:'Une source sélectionnée n’est plus disponible. Recharge la liste puis réessaie.',
      S3_SOURCE_CHANGED:'Une source a changé pendant la préparation. La prévisualisation actuelle est conservée.',
      S3_COURSE_CHANGED:'Le cours a changé pendant la préparation. La prévisualisation actuelle est conservée.',
      S3_TIMEOUT:'Le plan n’a pas été prêt à temps. La prévisualisation actuelle est conservée.',
      S3_UNAVAILABLE:'La création de plan est indisponible pour le moment. Le plan automatique reste disponible.',
      S3_INVALID_RESPONSE:'La proposition reçue est invalide. Aucun résultat n’a été publié.',
      ADOPTION_PLAN_UNUSABLE:'Cette proposition ne peut pas être intégrée dans la structure.',
      INVALID_S3_ADOPTION:'La demande d’ajout au cours est invalide.',
      S3_PROPOSAL_EXPIRED:'Cette proposition a expiré. Génère une nouvelle prévisualisation.',
      S3_PROPOSAL_STALE:'Cette proposition n’est plus à jour. Génère une nouvelle prévisualisation.',
      S3_PROPOSAL_NOT_FOUND:'Cette proposition est introuvable ou expirée. Génère une nouvelle prévisualisation.',
      S3_STRUCTURE_CHANGED:'La structure du cours a changé depuis la prévisualisation. Génère une nouvelle prévisualisation.',
      STALE_COURSE_REVISION:'Le cours a changé depuis la prévisualisation. Génère une nouvelle prévisualisation.',
      STALE_STRUCTURE_REVISION:'La structure du cours a changé depuis la prévisualisation. Génère une nouvelle prévisualisation.',
      INVALID_S3_TOPIC_REQUEST:'Le sujet, l’objectif ou le niveau cible est invalide. Corrige-les puis relance l’aperçu.',
    };
    super(labels[code]??(status>=500?'La création de plan est indisponible pour le moment. Réessaie, l’aperçu actuel est conservé.':serverMessage??'Le plan de démonstration n’a pas pu être créé.'));
  }
}

function path(domainId:string,courseId:string,mode:'mock'|'model'='mock'){
  return '/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/plan-proposals/s3-'+mode;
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

function adoption(value:unknown):S3MockCoursePlanAdoption|undefined{
  if(value===undefined)return undefined;
  if(!record(value)||value.disclosure!=='S3 mock — pas une IA')throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  if(value.eligible===true){
    if(value.status!=='eligible'||typeof value.proposalId!=='string'||!proposalIdPattern.test(value.proposalId)||
      typeof value.expiresAt!=='string'||!isoTimestamp.test(value.expiresAt)||!Number.isFinite(Date.parse(value.expiresAt)))
      throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
    return value as S3MockCoursePlanAdoption;
  }
  if(value.eligible===false){
    if(value.status!=='unusable'||value.reasonCode!=='ADOPTION_PLAN_UNUSABLE'||!text(value.reason,2000))
      throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
    return value as S3MockCoursePlanAdoption;
  }
  throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
}

function validNotionReceipt(value:unknown):value is NonNullable<S3ModelCoursePlanProposal['notionReceipt']>{
  return record(value)&&Object.keys(value).length===2&&typeof value.id==='string'&&proposalIdPattern.test(value.id)&&
    Number.isSafeInteger(value.expiresAt)&&Number(value.expiresAt)>=1;
}

function validStructureApplication(value:unknown){
  if(!record(value)||value.disclosure!==modelStructureDisclosure)return false;
  if(value.eligible===false)return value.status==='unusable'&&value.reasonCode==='ADOPTION_PLAN_UNUSABLE'&&text(value.reason,2000);
  if(value.eligible!==true||value.status!=='eligible'||typeof value.proposalId!=='string'||!proposalIdPattern.test(value.proposalId)||
    typeof value.expiresAt!=='string'||!isoTimestamp.test(value.expiresAt)||!Number.isFinite(Date.parse(value.expiresAt)))return false;
  const counts=value.counts;
  if(!record(counts)||Object.keys(counts).length!==3||
    ![counts.modules,counts.chapters,counts.sections].every(n=>Number.isSafeInteger(n)&&Number(n)>=0)||Number(counts.modules)<1)return false;
  if(value.outline===undefined)return true; // Older servers only returned counts.
  if(!Array.isArray(value.outline)||value.outline.length!==counts.modules||value.outline.length>32||
    Number(counts.chapters)+Number(counts.sections)>256)return false;
  let chapters=0,sections=0;
  for(const module of value.outline){
    if(!record(module)||Object.keys(module).length!==(module.moduleId===undefined?2:3)||(module.moduleId!==undefined&&!text(module.moduleId,256))||!text(module.name,160)||!Array.isArray(module.chapters)||module.chapters.length>256)return false;
    chapters+=module.chapters.length;
    if(chapters>Number(counts.chapters))return false;
    for(const chapter of module.chapters){
      if(!record(chapter)||Object.keys(chapter).length!==(chapter.blockId===undefined?3:4)||(chapter.blockId!==undefined&&!text(chapter.blockId,256))||!text(chapter.name,160)||
        (chapter.origin!=='source'&&chapter.origin!=='generated')||!Array.isArray(chapter.sections)||chapter.sections.length>256||
        (chapter.origin==='generated'&&chapter.sections.length>0)||chapter.sections.some(section=>!text(section,160)))return false;
      sections+=chapter.sections.length;
      if(sections>Number(counts.sections))return false;
    }
  }
  return chapters===counts.chapters&&sections===counts.sections;
}

function validRef(ref:unknown,versions:ReadonlyMap<string,string>){
  return record(ref)&&typeof ref.sourceId==='string'&&typeof ref.blockId==='string'&&id.test(ref.blockId)&&
    text(ref.sourceName,240)&&typeof ref.preparedVersion==='string'&&versions.get(ref.sourceId)===ref.preparedVersion&&
    (ref.page===undefined||(Number.isSafeInteger(ref.page)&&Number(ref.page)>=1));
}

/** Suggested notions must stay within the passages their own item already cites. */
function validateSuggestedNotions(value:unknown,item:Record<string,unknown>&{refs:unknown[]},versions:ReadonlyMap<string,string>){
  if(!Array.isArray(value)||value.length<1||value.length>16||item.provenance!=='source')throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  const cited=new Set(item.refs.map(ref=>record(ref)?ref.sourceId+'\u0000'+ref.blockId:''));
  const ids=new Set<string>();
  for(const notion of value){
    if(!record(notion)||Object.keys(notion).some(key=>!['id','label','definition','refs'].includes(key))||
      !text(notion.id,128)||!id.test(notion.id)||ids.has(notion.id)||!text(notion.label,300)||
      (notion.definition!==undefined&&!text(notion.definition,4000))||!Array.isArray(notion.refs)||notion.refs.length<1||
      notion.refs.some(ref=>!validRef(ref,versions)||!cited.has((ref as {sourceId:string}).sourceId+'\u0000'+(ref as {blockId:string}).blockId)))
      throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
    ids.add(notion.id);
  }
}

function validatePlanContent(value:unknown,courseId:string,allowNotions=false):asserts value is PlanContent&Record<string,unknown>{
  if(!record(value)||value.schemaVersion!==1||value.courseId!==courseId||!Number.isSafeInteger(value.courseRevision)||Number(value.courseRevision)<1||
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
      for(const ref of item.refs)if(!validRef(ref,versions))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
      if(Object.hasOwn(item,'suggestedNotions')){
        if(!allowNotions)throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
        validateSuggestedNotions(item.suggestedNotions,item as Record<string,unknown>&{refs:unknown[]},versions);
      }
    }
  }
  if(value.warnings.length>100||value.unusableSources.length>16||value.warnings.some(warning=>!record(warning)||!text(warning.code,80)||!text(warning.message,2000)||
      (warning.sourceId!==undefined&&(typeof warning.sourceId!=='string'||!versions.has(warning.sourceId))))||
    value.unusableSources.some(source=>!record(source)||typeof source.sourceId!=='string'||!versions.has(source.sourceId)||!text(source.reason,80)||!text(source.message,2000)))
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
}
function validSuggestedLinks(value:unknown,modules:PlanContent['modules']){
  if(!Array.isArray(value)||!value.length||value.length>64)return false;
  const notions=modules.flatMap(module=>module.items.flatMap(item=>item.suggestedNotions??[]));
  const ids=new Set(notions.map(notion=>notion.id)),pairs=new Set<string>();
  if(ids.size!==notions.length)return false;
  for(const link of value){
    if(!record(link)||Object.keys(link).length!==2||typeof link.fromNotionId!=='string'||typeof link.toNotionId!=='string'||
      link.fromNotionId===link.toNotionId||!ids.has(link.fromNotionId)||!ids.has(link.toNotionId))return false;
    const pair=JSON.stringify([link.fromNotionId,link.toNotionId].sort());
    if(pairs.has(pair))return false;
    pairs.add(pair);
  }
  return true;
}

function validSuggestedTags(value:unknown,modules:PlanContent['modules']){
  if(!Array.isArray(value)||!value.length||value.length>64)return false;
  const ids=new Set(modules.flatMap(module=>module.items.flatMap(item=>(item.suggestedNotions??[]).map(notion=>notion.id))));
  return value.every(tag=>record(tag)&&Object.keys(tag).length===9&&typeof tag.comparisonVersion==='string'&&version.test(tag.comparisonVersion)&&
    (tag.confirmation==='create'||tag.confirmation==='reuse'||tag.confirmation===null)&&typeof tag.notionId==='string'&&ids.has(tag.notionId)&&
    text(tag.label,120)&&!/[\r\n\t]/u.test(tag.label)&&text(tag.context,1000)&&tag.scope==='course'&&
    (tag.match==='exact-context'||tag.match==='compare'||tag.match==='none')&&Number.isSafeInteger(tag.count)&&Number(tag.count)>=0&&
    Array.isArray(tag.candidates)&&tag.candidates.length===Math.min(Number(tag.count),5)&&
    tag.candidates.every(candidate=>record(candidate)&&Object.keys(candidate).length===4&&
      text(candidate.label,120)&&typeof candidate.description==='string'&&candidate.description.length<=2000&&
      (candidate.scope==='global'||candidate.scope==='domain'||candidate.scope==='course')&&typeof candidate.exactContext==='boolean'));
}

function proposal(value:unknown,courseId:string):S3MockCoursePlanProposal{
  validatePlanContent(value,courseId);
  if(value.proposalKind!=='s3-mock-preview'||value.executionMode!=='mock'||value.disclosure!=='S3 mock — pas une IA'||Object.hasOwn(value,'suggestedLinks')||Object.hasOwn(value,'suggestedTags'))
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  if(Object.hasOwn(value,'adoption'))adoption(value.adoption);
  return value as S3MockCoursePlanProposal;
}

export async function readS3ModelPlanEnabled(domainId:string,courseId:string,signal:AbortSignal){
  const value=await request(path(domainId,courseId,'model'),signal);
  return record(value)&&value.enabled===true&&value.mode==='model'&&value.disclosure===modelDisclosure;
}

export async function generateS3ModelCoursePlan(domainId:string,courseId:string,selection:{
  sourceIds:readonly string[];targetLevel:TargetLevel;authorizeSourceText:true;
},signal:AbortSignal):Promise<S3ModelCoursePlanProposal>{
  const {sourceIds,targetLevel,authorizeSourceText}=selection;
  if(authorizeSourceText!==true)throw new S3CoursePlanApiError(403,'S3_SOURCE_TEXT_AUTHORIZATION_REQUIRED');
  const body=await request(path(domainId,courseId,'model'),signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceIds,targetLevel,authorizeSourceText}),
  });
  const result=record(body)?body.proposal:undefined;
  validatePlanContent(result,courseId,true);
  if(result.proposalKind!=='s3-model-preview'||result.executionMode!=='model'||result.disclosure!==modelDisclosure||result.readOnly!==true||
    (Object.hasOwn(result,'structureApplication')&&!validStructureApplication(result.structureApplication))||
    Object.hasOwn(result,'adoption')||Object.hasOwn(result,'draftId')||Object.hasOwn(result,'proposalId')||
    (Object.hasOwn(result,'notionReceipt')&&!validNotionReceipt(result.notionReceipt))||
    (Object.hasOwn(result,'suggestedLinks')&&!validSuggestedLinks(result.suggestedLinks,result.modules))||
    (Object.hasOwn(result,'suggestedTags')&&!validSuggestedTags(result.suggestedTags,result.modules))||
    (Object.hasOwn(result,'reportReceipt')&&(typeof result.reportReceipt!=='string'||!reportIdPattern.test(result.reportReceipt)))||
    result.targetLevel!==targetLevel||result.sourceIds.length!==sourceIds.length||!result.sourceIds.every(sourceId=>sourceIds.includes(sourceId)))
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return result as S3ModelCoursePlanProposal;
}

export async function adoptS3ModelNotion(domainId:string,courseId:string,sectionId:string,
  input:{receipt:string;notionId:string;confirm:true},signal:AbortSignal){
  const href='/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+
    '/sections/'+encodeURIComponent(sectionId)+'/notions/from-s3-model';
  const body=await request(href,signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
  });
  if(!record(body)||body.sectionId!==sectionId||typeof body.notionId!=='string'||
    !reportIdPattern.test(body.notionId)||typeof body.replayed!=='boolean')
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return {sectionId,notionId:body.notionId,replayed:body.replayed};
}

const reportIdPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
export async function reportS3ModelPreview(domainId:string,courseId:string,input:{receipt:string;reason:string;comment:string},signal:AbortSignal){
  const body=await request(path(domainId,courseId,'model')+'/report',signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
  });
  if(!record(body)||body.reportId!==input.receipt||body.status!=='recorded')
    throw new S3CoursePlanApiError(502,'INVALID_MODEL_REPORT_RESPONSE');
  return {reportId:input.receipt};
}

export async function readS3CoursePlanCapability(domainId:string,courseId:string,signal:AbortSignal){
  return capability(await request(path(domainId,courseId),signal));
}

export async function generateS3MockCoursePlan(domainId:string,courseId:string,sourceIds:string[],targetLevel:TargetLevel,signal:AbortSignal){
  const body=await request(path(domainId,courseId),signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceIds,targetLevel})});
  if(!record(body)||!Object.hasOwn(body,'proposal'))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return proposal(body.proposal,courseId);
}

/** Whether this server writes outlines from a topic with the AI (KNOWLEDGE_S3_TOPIC_MODEL). */
export async function readS3TopicModelEnabled(domainId:string,courseId:string,signal:AbortSignal){
  const value=await request(path(domainId,courseId,'model')+'/topic',signal);
  return record(value)&&value.enabled===true&&value.mode==='model'&&value.disclosure===topicModelPlanDisclosure;
}

/** Topic-only, read-only preview (S3 mock or AI). Sends no source and accepts no source-shaped response. */
export async function generateS3MockTopicPlan(domainId:string,courseId:string,input:TopicPlanInput,signal:AbortSignal,mode:TopicPlanMode='mock'):Promise<TopicPlanPreview>{
  const body=await request((mode==='model'?path(domainId,courseId,'model'):path(domainId,courseId))+'/topic',signal,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({topic:input.topic,objective:input.objective,targetLevel:input.targetLevel}),
  });
  if(!record(body)||Object.keys(body).length!==1||!Object.hasOwn(body,'proposal'))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  try{return parseTopicPlanPreview(body.proposal,{courseId,input,mode});}
  catch(error){if(error instanceof TopicPlanResponseError)throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');throw error;}
}

function appliedProposal<D extends S3MockCoursePlanApplied['disclosure']|typeof modelStructureDisclosure>(
  value:unknown,proposalId:string,courseId:string,disclosure:D,
):Omit<S3MockCoursePlanApplied,'disclosure'>&{disclosure:D}{
  if(!record(value)||value.proposalId!==proposalId||value.courseId!==courseId||
    !Number.isSafeInteger(value.courseRevision)||Number(value.courseRevision)<1||
    !Number.isSafeInteger(value.structureRevision)||Number(value.structureRevision)<1||
    typeof value.replayed!=='boolean'||!Number.isSafeInteger(value.createdCount)||Number(value.createdCount)<0||
    value.disclosure!==disclosure)throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  const firstSection=Array.isArray(value.nodes)?value.nodes.find(node=>
    record(node)&&node.kind==='section'&&typeof node.id==='string'&&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(node.id)):undefined;
  return {
    ...(firstSection?{firstSectionId:firstSection.id as string}:{}),
    proposalId:value.proposalId,courseId:value.courseId,courseRevision:Number(value.courseRevision),
    structureRevision:Number(value.structureRevision),replayed:value.replayed,createdCount:Number(value.createdCount),
    disclosure,
  };
}

export async function applyS3MockCoursePlan(domainId:string,courseId:string,proposalId:string,signal:AbortSignal,selection?:S3ApplySelection){
  if(!proposalIdPattern.test(proposalId))throw new S3CoursePlanApiError(400,'INVALID_S3_ADOPTION');
  const body=await request(path(domainId,courseId)+'/apply',signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({proposalId,confirm:true,...(selection?{selection}:{})}),
  });
  if(!record(body)||!Object.hasOwn(body,'applied'))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return appliedProposal(body.applied,proposalId,courseId,'S3 mock — pas une IA');
}

/** E16-US04: items kept, in order, with optional new names (sections by position in their chapter). */
export type S3ApplySelection=Array<{moduleId:string;name?:string;chapters:Array<{blockId:string;name?:string;sections?:Array<{index:number;name?:string}>}>}>;
export type AppliedModelSection={sectionId:string;moduleId:string;blockId:string};
function appliedModelSections(value:unknown):AppliedModelSection[]{
  if(!record(value)||!Array.isArray(value.nodes)||value.nodes.length!==value.createdCount)return [];
  return value.nodes.flatMap(node=>{
    if(!record(node)||node.kind!=='section'||typeof node.id!=='string'||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(node.id)||
      !record(node.origin)||node.origin.kind!=='s3-learning-plan'||node.origin.proposalKind!=='s3-model-preview'||
      node.origin.executionMode!=='model'||node.origin.provenanceKind!=='source'||
      typeof node.origin.planModuleId!=='string'||typeof node.origin.planBlockId!=='string')return [];
    return [{sectionId:node.id,moduleId:node.origin.planModuleId,blockId:node.origin.planBlockId}];
  });
}
export function suggestedAppliedSection(sections:readonly AppliedModelSection[]|undefined,moduleId:string,blockId:string){
  const matches=sections?.filter(section=>section.moduleId===moduleId&&section.blockId===blockId);
  return matches?.length===1?matches[0]?.sectionId:undefined;
}

export async function applyS3ModelStructure(domainId:string,courseId:string,proposalId:string,signal:AbortSignal,omitUnsourcedChapters=false,selection?:S3ApplySelection){
  if(!proposalIdPattern.test(proposalId))throw new S3CoursePlanApiError(400,'INVALID_S3_ADOPTION');
  const body=await request(path(domainId,courseId,'model')+'/apply',signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({proposalId,confirm:true,...(omitUnsourcedChapters?{omitUnsourcedChapters:true}:{}),...(selection?{selection}:{})}),
  });
  const raw=record(body)?body.applied:undefined;
  const applied=appliedProposal(raw,proposalId,courseId,modelStructureDisclosure);
  const next=record(raw)?raw.notionReceipt:undefined;
  if(next!==undefined&&!validNotionReceipt(next))throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return {...applied,notionReceipt:next,sections:next&&!applied.replayed?appliedModelSections(raw):[]};
}

export async function adoptS3ModelNotionLink(domainId:string,courseId:string,
  input:S3SuggestedNotionLink&{receipt:string;confirm:true},signal:AbortSignal){
  const body=await request(path(domainId,courseId,'model')+'/notion-links',signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
  });
  const endpoint=(value:unknown)=>record(value)&&value.domainId===domainId&&value.courseId===courseId&&
    typeof value.sectionId==='string'&&reportIdPattern.test(value.sectionId)&&typeof value.notionId==='string'&&reportIdPattern.test(value.notionId);
  if(!record(body)||typeof body.linkId!=='string'||!reportIdPattern.test(body.linkId)||!endpoint(body.from)||!endpoint(body.to))
    throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return {linkId:body.linkId};
}

export async function adoptS3ModelNotionTag(domainId:string,courseId:string,
  input:{receipt:string;suggestionIndex:number;choice:'reuse'|'create';comparisonVersion:string;confirm:true},signal:AbortSignal){
  const body=await request(path(domainId,courseId,'model')+'/notion-tags',signal,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
  });
  if(!record(body)||typeof body.tagId!=='string'||!reportIdPattern.test(body.tagId)||typeof body.notionId!=='string'||
    !reportIdPattern.test(body.notionId)||typeof body.created!=='boolean'||body.created!==(input.choice==='create')||
    typeof body.replayed!=='boolean')throw new S3CoursePlanApiError(502,'S3_INVALID_RESPONSE');
  return {tagId:body.tagId,notionId:body.notionId,created:body.created,replayed:body.replayed};
}
