import { domainRequest,maxDomainName,maxDomainText } from './domain-model.ts';
import { targetLevels,type TargetLevel,type Course } from './course-model.ts';
import type { StructureNode } from './structure-model.ts';

export type EditableElement=Course|StructureNode;
export type EditKind='course'|StructureNode['kind'];
export type EditScope={domainId:string;courseId:string;nodeId?:string};
export type ElementFields={name:string;description:string;goal:string;level?:TargetLevel};
export type ElementChanges=Partial<ElementFields>;
export type ElementEditDraft={baseline:EditableElement;draft:ElementFields;lastName:string};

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

const draftKey=({domainId,courseId,nodeId}:EditScope)=>'knowledge:course-element-draft:v1:'+
  [domainId,courseId,nodeId??'course'].map(encodeURIComponent).join(':');
const validText=(value:unknown,maximum:number):value is string=>typeof value==='string'&&value.length<=maximum;
function validFields(value:unknown,kind:EditKind):value is ElementFields {
  if(!value||typeof value!=='object')return false;
  const fields=value as Partial<ElementFields>;
  return validText(fields.name,maxDomainName)&&validText(fields.description,maxDomainText)&&validText(fields.goal,maxDomainText)&&
    (kind!=='course'||typeof fields.level==='string'&&Object.hasOwn(targetLevels,fields.level));
}
function sameElement(stored:unknown,current:EditableElement,scope:EditScope):stored is EditableElement {
  if(!stored||typeof stored!=='object')return false;
  const value=stored as Partial<EditableElement>,kind=editableElementKind(current);
  return value.id===current.id&&editableElementKind(value as EditableElement)===kind&&
    Number.isSafeInteger(value.revision)&&Number(value.revision)>=1&&Number(value.revision)<=current.revision&&
    (kind!=='course'||'domainId' in value&&value.domainId===scope.domainId&&'createdAt' in value&&'createdAt' in current&&value.createdAt===current.createdAt);
}

export function hasLocalElementDraft(kind:EditKind,baseline:EditableElement,draft:ElementFields,lastName:string){
  const fields=elementFields(baseline);
  return draft.name!==fields.name||draft.description!==fields.description||draft.goal!==fields.goal||
    (kind==='course'&&draft.level!==fields.level)||lastName!==fields.name;
}

/** Restore tab-local course content only; recovery never sends a PATCH by itself. */
export function readElementDraft(scope:EditScope,element:EditableElement):ElementEditDraft|null {
  try{
    const raw=sessionStorage.getItem(draftKey(scope));
    if(!raw||raw.length>100_000)return null;
    const value=JSON.parse(raw) as Partial<ElementEditDraft>|null,kind=editableElementKind(element);
    if(!value||!sameElement(value.baseline,element,scope)||!validFields(value.baseline,kind)||editableNameError(value.baseline.name)||!validFields(value.draft,kind)||
      !validText(value.lastName,maxDomainName)||editableNameError(value.lastName))return null;
    const baseline={...element,...elementFields(value.baseline),revision:value.baseline.revision} as EditableElement;
    const draft={name:value.draft.name,description:value.draft.description,goal:value.draft.goal,
      ...(kind==='course'?{level:value.draft.level}:{})};
    return {baseline,draft,lastName:value.lastName};
  }catch{return null;}
}

export function storeElementDraft(scope:EditScope,{baseline,draft,lastName}:ElementEditDraft):boolean {
  try{
    const key=draftKey(scope),kind=editableElementKind(baseline);
    if(!hasLocalElementDraft(kind,baseline,draft,lastName))sessionStorage.removeItem(key);
    else sessionStorage.setItem(key,JSON.stringify({baseline,draft,lastName}));
    return true;
  }catch{return false;}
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
