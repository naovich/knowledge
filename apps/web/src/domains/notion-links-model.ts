import {domainRequest} from './domain-model';
import {type NotionScope,type NotionSource} from './notion-model';

export type NotionIdentity=NotionScope&{notionId:string};
export type NotionTarget=NotionIdentity&{
  name:string;title:string;domainName:string;courseName:string;moduleName:string;chapterName:string;sectionName:string;sources:NotionSource[];
};
export const relations={
  related:'Lien sans type',
  prerequisite:'Cette notion demande d’abord la notion liée',
  prerequisite_for:'Cette notion prépare à la notion liée',
  depends_on:'Cette notion dépend de la notion liée',
  dependency_of:'La notion liée dépend de cette notion',
  contradicts:'Les deux notions se contredisent',
  deepens:'Cette notion approfondit la notion liée',
  deepened_by:'La notion liée approfondit cette notion',
  based_on:'Cette notion s’appuie sur la notion liée',
  basis_of:'La notion liée s’appuie sur cette notion',
} as const;
export type LinkRelation=keyof typeof relations;
export const relationGroup:Record<LinkRelation,string>={
  related:'Sans type',prerequisite:'Prérequis',prerequisite_for:'Prérequis',depends_on:'Dépendance',dependency_of:'Dépendance',
  contradicts:'Contradiction',deepens:'Approfondissement',deepened_by:'Approfondissement',based_on:'Source',basis_of:'Source',
};
export type NotionLink={relation:LinkRelation;id:string;note:string;revision:number;createdAt:string;updatedAt:string;target:NotionTarget;citation?:NotionSource};

export function hierarchy(target:NotionTarget){
  return [target.domainName,target.courseName,target.moduleName,target.chapterName,target.sectionName].filter(Boolean).join(' → ');
}
export function normalizedSearch(text:string){
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim();
}
export function matchesTarget(target:NotionTarget,text:string){
  return normalizedSearch([target.name,target.title,hierarchy(target)].join(' ')).includes(normalizedSearch(text));
}
export function identity({domainId,courseId,sectionId,notionId}:NotionIdentity){return {domainId,courseId,sectionId,notionId};}

const path=(scope:NotionIdentity)=>{
  const {domainId,courseId,sectionId,notionId}=scope;
  return '/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/sections/'+encodeURIComponent(sectionId)+'/notions/'+encodeURIComponent(notionId);
};
export async function listNotionLinks(scope:NotionIdentity,signal:AbortSignal){
  return (await domainRequest<{links:NotionLink[]}>(path(scope)+'/links',signal)).links;
}
export async function listLinkCandidates(scope:NotionIdentity,signal:AbortSignal){
  return (await domainRequest<{notions:NotionTarget[]}>(path(scope)+'/link-candidates',signal)).notions;
}
export async function createNotionLink(scope:NotionIdentity,target:NotionIdentity,note:string,signal:AbortSignal,relation:LinkRelation='related',citation?:NotionSource){
  return (await domainRequest<{link:NotionLink}>(path(scope)+'/links',signal,'POST',{target:identity(target),note,relation,...(citation?{citation}:{})})).link;
}
export async function updateNotionLink(scope:NotionIdentity,link:NotionLink,changes:{note?:string;relation?:LinkRelation;citation?:NotionSource|null},signal:AbortSignal){
  const {id,revision}=link;
  return (await domainRequest<{link:NotionLink}>(path(scope)+'/links/'+encodeURIComponent(id),signal,'PATCH',{...changes,expectedRevision:revision})).link;
}
export async function deleteNotionLink(scope:NotionIdentity,link:NotionLink,signal:AbortSignal){
  const {id,revision}=link;
  await domainRequest<{deleted:true}>(path(scope)+'/links/'+encodeURIComponent(id),signal,'DELETE',{expectedRevision:revision});
}
