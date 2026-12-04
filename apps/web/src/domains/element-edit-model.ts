import { domainRequest,maxDomainName } from './domain-model.ts';
import { targetLevels,type TargetLevel,type Course } from './course-model.ts';
import type { StructureNode } from './structure-model.ts';

export type EditableElement=Course|StructureNode;
export type EditKind='course'|StructureNode['kind'];
export type EditScope={domainId:string;courseId:string;nodeId?:string};
export type ElementFields={name:string;description:string;goal:string;level?:TargetLevel};
export type ElementChanges=Partial<ElementFields>;

export const editableElementKind=(element:EditableElement):EditKind=>'kind' in element?element.kind:'course';
const clean=(value:string)=>value.trim().normalize('NFC');

export function elementFields(element:EditableElement):ElementFields {
  const name=element.name,description=element.description,goal=element.goal;
  return {name,description,goal,...('level' in element?{level:element.level}:{})};
}

export function editableNameError(raw:string){
  const name=clean(raw);
  if(!name)return 'Renseigne un nom pour cet élément.';
  return name.length>maxDomainName||/[\r\n\t]/u.test(name)?'Le nom doit tenir sur une ligne de 160 caractères maximum.':'';
}

export function changedElementFields(kind:EditKind,base:ElementFields,draft:ElementFields):ElementChanges{
  const patch:ElementChanges={};
  if(!editableNameError(draft.name)&&clean(draft.name)!==base.name)patch.name=clean(draft.name);
  if(clean(draft.description)!==base.description)patch.description=clean(draft.description);
  if(kind!=='section'&&clean(draft.goal)!==base.goal)patch.goal=clean(draft.goal);
  if(kind==='course'&&draft.level&&Object.hasOwn(targetLevels,draft.level)&&draft.level!==base.level)patch.level=draft.level;
  return patch;
}

export function rebaseElementFields(kind:EditKind,base:ElementFields,local:ElementFields,remote:ElementFields):ElementFields {
  return {...remote,...changedElementFields(kind,base,local)};
}

export function preserveNewerNodeEdits(current:StructureNode[],incoming:StructureNode[]){
  const known=new Map(current.map(node=>[node.id,node]));
  return incoming.map(remote=>{
    const local=known.get(remote.id);
    // Keep parent and position from the authoritative tree snapshot, not from an
    // earlier edit response that may complete after a reordering request.
    return local&&local.revision>remote.revision
      ?{...remote,name:local.name,description:local.description,goal:local.goal,revision:local.revision}:remote;
  });
}

const itemPath=({domainId,courseId,nodeId}:EditScope)=>{
  const base='/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId);
  return nodeId?base+'/structure/'+encodeURIComponent(nodeId):base;
};
type ItemResult={course:Course}|{node:StructureNode};
const item=(value:ItemResult)=>'course' in value?value.course:value.node;
export async function getEditableElement(scope:EditScope,signal:AbortSignal){
  return item(await domainRequest<ItemResult>(itemPath(scope),signal));
}
export async function saveEditableElement(scope:EditScope,patch:ElementChanges,expectedRevision:number,signal:AbortSignal){
  return item(await domainRequest<ItemResult>(itemPath(scope),signal,'PATCH',{...patch,expectedRevision}));
}
