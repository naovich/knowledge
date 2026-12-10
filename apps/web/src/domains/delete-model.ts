import {domainRequest} from './domain-model.ts';
import type {StructureNode} from './structure-model.ts';

/** E1-US08: what a deletion removed, as reported by the server. */
export type DeleteResult={
  deleted:{kind:'domain'|'course'|'module'|'chapter'|'section';id:string;name:string;domainId?:string;courseId?:string};
  removed:{courses?:number;modules:number;chapters:number;sections:number;notions:number};
};
export const elementDeletedEvent='knowledge:element-deleted';

const base=(domainId:string)=>'/api/domains/'+encodeURIComponent(domainId);
/** The course IDs counted in the confirmation: a course added meanwhile makes the server refuse. */
export function deleteDomain(domainId:string,expectedRevision:number,expectedCourseIds:string[],signal:AbortSignal){
  return domainRequest<DeleteResult>(base(domainId),signal,'DELETE',{expectedRevision,expectedCourseIds,confirm:true});
}
/** The structure revision counted in the confirmation: structure added meanwhile makes the server refuse. */
export function deleteCourse(domainId:string,courseId:string,expectedRevision:number,expectedStructureRevision:number,signal:AbortSignal){
  return domainRequest<DeleteResult>(base(domainId)+'/courses/'+encodeURIComponent(courseId),signal,'DELETE',
    {expectedRevision,expectedStructureRevision,confirm:true});
}
export function deleteStructureNode(domainId:string,courseId:string,nodeId:string,expectedStructureRevision:number,signal:AbortSignal){
  return domainRequest<DeleteResult>(base(domainId)+'/courses/'+encodeURIComponent(courseId)+'/structure/delete',signal,'POST',
    {nodeId,expectedStructureRevision,confirm:true});
}

/** Descendants of a structure node, counted by kind (the node itself excluded). */
export function descendants(nodes:readonly StructureNode[],nodeId:string){
  const ids=new Set([nodeId]);
  for(let grew=true;grew;){
    grew=false;
    for(const node of nodes)if(!ids.has(node.id)&&ids.has(node.parentId)){ids.add(node.id);grew=true;}
  }
  const inside=nodes.filter(node=>node.id!==nodeId&&ids.has(node.id));
  return {modules:inside.filter(node=>node.kind==='module').length,chapters:inside.filter(node=>node.kind==='chapter').length,
    sections:inside.filter(node=>node.kind==='section').length};
}

const plural=(count:number,one:string,many:string)=>count+' '+(count>1?many:one);
/** "2 chapitres, 5 sections et leurs notions", or '' when nothing is below the element. */
export function affectedText(counts:{courses?:number;modules?:number;chapters?:number;sections?:number},withNotions:boolean){
  const parts=[
    counts.courses?plural(counts.courses,'cours','cours'):'',
    counts.modules?plural(counts.modules,'module','modules'):'',
    counts.chapters?plural(counts.chapters,'chapitre','chapitres'):'',
    counts.sections?plural(counts.sections,'section','sections'):'',
  ].filter(Boolean);
  if(!parts.length)return '';
  const list=parts.length>1?parts.slice(0,-1).join(', ')+' et '+parts.at(-1):parts[0]!;
  return list+(withNotions?' avec leurs notions':'');
}
