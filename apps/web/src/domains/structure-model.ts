import { domainRequest,maxDomainName } from './domain-model.ts';
import type {CoursePlanDraft,CoursePlanRef} from './course-plan-model.ts';

export const structureLabels={module:'Module',chapter:'Chapitre',section:'Section'} as const;
export type StructureKind=keyof typeof structureLabels;
export type StructureFields={name:string;description:string;goal:string};
type StructureOriginRef=CoursePlanRef&{preparedVersion?:string};
export type StructureOrigin={kind:'local-topic-skeleton';targetLevel:string;refs:[];generation?:'model'}|{kind:'course-plan-draft';draftId:string;proposalKind:'deterministic-preview';targetLevel:string;
  basis:'s2-mock'|'deterministic'|'s1-outline'|'s1-block';refs:StructureOriginRef[]}|
  ({kind:'s3-learning-plan';targetLevel:string;planModuleId:string;planBlockId?:string;
    provenanceKind:'module'|'source'|'generated';refs:StructureOriginRef[]}&(
      | {proposalKind:'s3-mock-preview';executionMode:'mock';disclosure:'S3 mock — pas une IA'}
      | {proposalKind:'s3-model-preview';executionMode:'model';disclosure:'Plan proposé par IA (S3)'}
    ));
export type StructureNode=StructureFields&{id:string;parentId:string;kind:StructureKind;position:number;revision:number;origin?:StructureOrigin};
export type StructureSnapshot={nodes:StructureNode[];structureRevision:number};
export const nextStructureKind:Record<StructureKind,StructureKind|null>={module:'chapter',chapter:'section',section:null};

export function orderedChildren(nodes:StructureNode[],parentId:string){
  return nodes.filter(node=>node.parentId===parentId)
    .sort((a,b)=>a.position-b.position||(a.id<b.id?-1:a.id>b.id?1:0));
}

export function neighboringOrder(nodes:StructureNode[],parentId:string,id:string,direction:-1|1){
  const before=orderedChildren(nodes,parentId).map(node=>node.id);
  const from=before.indexOf(id),to=from+direction;
  if(from<0||to<0||to>=before.length)return null;
  const order=[...before];
  [order[from],order[to]]=[order[to],order[from]];
  return {order,expectedOrder:before};
}

export function structureNameError(value:string){
  const name=value.trim().normalize('NFC');
  if(!name)return 'Renseigne un nom pour cet élément.';
  return name.length>maxDomainName?'Le nom ne doit pas dépasser '+maxDomainName+' caractères.':'';
}

const path=(domainId:string,courseId:string)=>'/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/structure';
export async function listStructure(domainId:string,courseId:string,signal:AbortSignal){
  return (await readStructureSnapshot(domainId,courseId,signal)).nodes;
}
export function readStructureSnapshot(domainId:string,courseId:string,signal:AbortSignal){
  return domainRequest<StructureSnapshot>(path(domainId,courseId),signal);
}
export async function addStructureNode(domainId:string,courseId:string,kind:StructureKind,parentId:string,fields:StructureFields,signal:AbortSignal){
  const name=fields.name.trim().normalize('NFC'),description=fields.description.trim().normalize('NFC'),goal=fields.goal.trim().normalize('NFC');
  return (await domainRequest<{node:StructureNode}>(path(domainId,courseId),signal,'POST',{
    kind,parentId,name,...(description?{description}:{}),...(kind!=='section'&&goal?{goal}:{}),
  })).node;
}
export async function saveStructureOrder(domainId:string,courseId:string,parentId:string,change:{order:string[];expectedOrder:string[]},signal:AbortSignal){
  return (await domainRequest<{nodes:StructureNode[]}>(path(domainId,courseId)+'/order',signal,'PATCH',{parentId,...change})).nodes;
}
export function applyCoursePlanDraft(domainId:string,courseId:string,draft:CoursePlanDraft,expectedStructureRevision:number,signal:AbortSignal){
  return domainRequest<{nodes:StructureNode[];structureRevision:number;replayed:boolean}>(path(domainId,courseId)+'/apply-draft',signal,'POST',{
    applicationId:draft.draftId,expectedStructureRevision,draft,
  });
}

/** E1-US07: moves a module, chapter or section with its content to another course (destinationId is the new parent). */
export function moveToCourse(domainId:string,courseId:string,command:{nodeId:string;destinationCourseId:string;destinationDomainId?:string;
  destinationId:string;expectedStructureRevision:number;name?:string},signal:AbortSignal){
  return domainRequest<StructureSnapshot&{node:StructureNode}>(path(domainId,courseId)+'/move-to-course',signal,'POST',{...command,confirm:true});
}
export function moveWithinCourse(domainId:string,courseId:string,command:{nodeId:string;destinationId:string;expectedStructureRevision:number;name?:string},signal:AbortSignal){
  return domainRequest<StructureSnapshot&{node:StructureNode}>(path(domainId,courseId)+'/move',signal,'POST',{...command,confirm:true});
}
