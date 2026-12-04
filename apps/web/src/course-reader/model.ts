import { domainRequest,type Domain } from '../domains/domain-model';
import { getEditableElement } from '../domains/element-edit-model';
import { orderedChildren,listStructure,type StructureNode } from '../domains/structure-model';

export type ReaderScope={domainId:string;courseId:string};
export type ReaderSearch={node?:string;section?:string;notion?:string;note?:string;focus?:boolean;fiche?:boolean;map?:boolean};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const readReaderSearch=(raw:Record<string,unknown>):ReaderSearch=>{
  const id=(value:unknown)=>typeof value==='string'&&uuid.test(value)?value.toLowerCase():undefined;
  const section=id(raw.section),node=section?undefined:id(raw.node),notion=section?id(raw.notion):undefined;
  const note=id(raw.note);
  const focus=!!notion&&(raw.focus===true||raw.focus==='true');
  const map=!focus&&(raw.map===true||raw.map==='true');
  const fiche=!!notion&&!focus&&!map&&(raw.fiche===true||raw.fiche==='true');
  return {...(node?{node}:{}),...(section?{section}:{}),...(notion?{notion}:{}),...(note&&!map?{note}:{}),...(focus?{focus:true}:{}),...(fiche?{fiche:true}:{}),...(map?{map:true}:{})};
};

export function orderedTree(nodes:StructureNode[],parentId:string,depth=0):Array<{node:StructureNode;children:ReturnType<typeof orderedTree>}>{
  // Exactly three structure levels; ignore malformed relationships defensively.
  const allowed=['module','chapter','section'][depth];
  if(!allowed)return [];
  return orderedChildren(nodes,parentId).filter(node=>node.kind===allowed).map(node=>({node,children:orderedTree(nodes,node.id,depth+1)}));
}

export function selectionPath(nodes:StructureNode[],courseId:string,id:string|undefined){
  if(!id)return [];
  const byId=new Map(nodes.map(node=>[node.id,node]));
  const picked=byId.get(id);
  if(!picked)return [];
  const path=[picked];
  while(path.at(0)?.parentId!==courseId&&path.length<3){
    const parent=byId.get(path[0].parentId);
    if(!parent||path.includes(parent))return [];
    path.unshift(parent);
  }
  const expected=['module','chapter','section'];
  return path[0].parentId===courseId&&path.every((step,i)=>step.kind===expected[i])?path:[];
}

export async function readCourse(scope:ReaderScope,signal:AbortSignal){
  const [domainResult,course,nodes]=await Promise.all([
    domainRequest<{domain:Domain}>('/api/domains/'+encodeURIComponent(scope.domainId),signal),
    getEditableElement(scope,signal),
    listStructure(scope.domainId,scope.courseId,signal),
  ]);
  if(!('level' in course))throw Error('Le cours demandé n’est pas disponible.');
  return {domain:domainResult.domain,course,nodes};
}

export type ReadingTarget=({kind:'course'}|{kind:'notion';sectionId:string;notionId:string})&ReaderScope;
export async function markAsRead(target:ReadingTarget,signal:AbortSignal){
  return (await domainRequest<{event:{id:string;occurredAt:string}}>('/api/learning-activity',signal,'POST',{target})).event;
}
