import type {ConceptState,DocumentBlock,Source,SummaryState} from '../api.ts';
import type {TargetLevel} from './course-model.ts';

export type CoursePlanRef={sourceId:string;sourceName:string;blockId:string;page?:number};
export type CoursePlanItem={id:string;title:string;description:string;refs:CoursePlanRef[];basis:'s2-mock'|'s1-outline'|'s1-block'};
export type CoursePlanModule={id:string;title:string;description:string;items:CoursePlanItem[];refs:CoursePlanRef[];basis:'s2-mock'|'deterministic'};
export type CoursePlanDraft={
  schemaVersion:1;draftId:string;courseId:string;title:string;targetLevel:TargetLevel;sourceIds:string[];
  modules:CoursePlanModule[];createdAt:string;updatedAt:string;proposalKind:'deterministic-preview';
};
export type CoursePlanArtifact={source:Source;summary:SummaryState|null;concepts:ConceptState|null};

export const coursePlanLevelLabels:Record<TargetLevel,string>={
  beginner:'Débutant',intermediate:'Intermédiaire',advanced:'Avancé',expert:'Expert',
};

const storagePrefix='knowledge.course-plan-preview.v1.';
const sourceName=(source:Source)=>source.kind==='text'?source.title||'Texte sans titre':source.kind==='web'?source.title||source.filename:source.filename;
const clean=(value:string|undefined,fallback:string)=>value?.trim().normalize('NFC').slice(0,4000)||fallback;
const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const isLevel=(value:unknown):value is TargetLevel=>typeof value==='string'&&Object.hasOwn(coursePlanLevelLabels,value);
const isSafeSourceId=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const isPositivePage=(value:unknown)=>value===undefined||Number.isSafeInteger(value)&&Number(value)>0;
const isUuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const freshDraftId=()=>crypto.randomUUID();
const isMockResult=(state:unknown,result:unknown)=>isRecord(state)&&state.simulated===true&&isRecord(result)&&
  (!Object.hasOwn(result,'executionMode')||result.executionMode==='mock');

function verifiedRefs(source:Source,blocks:Map<string,DocumentBlock>,citations:Array<{blockId:string;page?:number}>):CoursePlanRef[]{
  const seen=new Set<string>();
  return citations.flatMap(citation=>{
    const block=blocks.get(citation.blockId);
    if(!block||seen.has(citation.blockId))return [];
    seen.add(citation.blockId);
    const rawPage=citation.page===block.sourceRef?.page?citation.page:block.sourceRef?.page;
    const page=Number.isSafeInteger(rawPage)&&Number(rawPage)>0?rawPage:undefined;
    return [{sourceId:source.id,sourceName:sourceName(source),blockId:citation.blockId,...(page?{page}:{})}];
  });
}

function sourceItems(artifact:CoursePlanArtifact):CoursePlanItem[]{
  const {source}=artifact,blocks=new Map((source.prepared?.blocks??[]).map(block=>[block.blockId,block]));
  const analysis=artifact.concepts?.analysis;
  const candidates=isMockResult(artifact.concepts,analysis)&&analysis?.status!=='empty'?analysis?.candidates??[]:[];
  const verifiedCandidates=candidates.slice(0,8).flatMap((candidate,index)=>{
    const refs=verifiedRefs(source,blocks,candidate.citations);
    return candidate.title.trim()&&refs.length?[{
      id:source.id+'-concept-'+index,title:clean(candidate.title,'Notion à préciser'),
      description:clean(candidate.description,'À préciser à partir des passages cités.'),refs,basis:'s2-mock' as const,
    }]:[];
  });
  if(verifiedCandidates.length)return verifiedCandidates;
  const outline=(source.prepared?.tableOfContents??[]).flatMap(entry=>{
    if(!entry.title||!entry.blockId)return [];
    const refs=verifiedRefs(source,blocks,[{blockId:entry.blockId,page:entry.sourceRef?.page}]);
    return refs.length?[{entry,refs}]:[];
  }).slice(0,8);
  if(outline.length)return outline.map(({entry,refs},index)=>({
    id:source.id+'-outline-'+index,title:clean(entry.title,'Partie à préciser'),
    description:'Partie repérée dans la structure préparée par S1.',refs,basis:'s1-outline',
  }));
  return [...blocks.values()].filter(block=>Boolean(block.text?.trim())).slice(0,5).map((block,index)=>({
    id:source.id+'-block-'+index,
    title:'Passage '+(index+1),description:clean(block.text,'Passage à relire.').slice(0,280),
    refs:verifiedRefs(source,blocks,[{blockId:block.blockId,page:block.sourceRef?.page}]),basis:'s1-block',
  }));
}

/**
 * Explicit seam for a future verified S3 adapter. This implementation only arranges
 * already prepared S1 blocks and previously stored S2 mock artifacts.
 */
export function proposeCoursePlan(input:{courseId:string;courseName:string;targetLevel:TargetLevel;artifacts:CoursePlanArtifact[];now?:string}):CoursePlanDraft{
  const now=input.now??new Date().toISOString();
  return {
    schemaVersion:1,draftId:freshDraftId(),courseId:input.courseId,
    title:('Plan proposé — '+input.courseName).slice(0,160),
    targetLevel:input.targetLevel,sourceIds:input.artifacts.map(({source})=>source.id),
    modules:input.artifacts.map((artifact,index)=>{
      const candidateSummary=artifact.summary?.summary,blocks=new Map((artifact.source.prepared?.blocks??[]).map(block=>[block.blockId,block]));
      const summaryRefs=candidateSummary?verifiedRefs(artifact.source,blocks,candidateSummary.citations):[];
      const summary=isMockResult(artifact.summary,candidateSummary)&&candidateSummary?.status!=='empty'&&
        candidateSummary?.text.trim()&&summaryRefs.length?candidateSummary:null;
      return {
        id:artifact.source.id+'-module',title:'Module '+(index+1)+' — '+sourceName(artifact.source),
        description:clean(summary?.text,'Organisation provisoire des passages de cette source.'),
        items:sourceItems(artifact),refs:summary?summaryRefs:[],
        basis:summary?'s2-mock' as const:'deterministic' as const,
      };
    }),
    createdAt:now,updatedAt:now,proposalKind:'deterministic-preview',
  };
}

function isDraft(value:unknown,courseId:string):value is CoursePlanDraft{
  const isRef=(ref:unknown)=>isRecord(ref)&&isSafeSourceId(ref.sourceId)&&typeof ref.sourceName==='string'&&
    typeof ref.blockId==='string'&&isPositivePage(ref.page);
  return isRecord(value)&&value.schemaVersion===1&&isUuid(value.draftId)&&value.courseId===courseId&&typeof value.title==='string'&&
    isLevel(value.targetLevel)&&Array.isArray(value.sourceIds)&&value.sourceIds.every(isSafeSourceId)&&
    Array.isArray(value.modules)&&value.modules.every(module=>isRecord(module)&&typeof module.id==='string'&&
      typeof module.title==='string'&&typeof module.description==='string'&&['s2-mock','deterministic'].includes(String(module.basis))&&
      Array.isArray(module.refs)&&module.refs.every(isRef)&&Array.isArray(module.items)&&
      module.items.every(item=>isRecord(item)&&typeof item.id==='string'&&typeof item.title==='string'&&
        typeof item.description==='string'&&['s2-mock','s1-outline','s1-block'].includes(String(item.basis))&&
        Array.isArray(item.refs)&&item.refs.every(isRef)))&&
    typeof value.createdAt==='string'&&typeof value.updatedAt==='string'&&value.proposalKind==='deterministic-preview';
}

export function readCoursePlanDraft(courseId:string,storage:Pick<Storage,'getItem'>=localStorage){
  try{
    const raw=storage.getItem(storagePrefix+courseId),value=raw?JSON.parse(raw):null;
    if(isRecord(value)&&value.schemaVersion===1&&value.courseId===courseId&&!Object.hasOwn(value,'draftId'))value.draftId=freshDraftId();
    return isDraft(value,courseId)?value:null;
  }catch{return null;}
}

export function storeCoursePlanDraft(draft:CoursePlanDraft,storage:Pick<Storage,'setItem'>=localStorage){
  try{storage.setItem(storagePrefix+draft.courseId,JSON.stringify({...draft,updatedAt:new Date().toISOString()}));return true;}
  catch{return false;}
}

export function removeCoursePlanDraft(courseId:string,storage:Pick<Storage,'removeItem'>=localStorage){
  try{storage.removeItem(storagePrefix+courseId);return true;}catch{return false;}
}
