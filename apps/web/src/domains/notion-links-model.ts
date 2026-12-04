import {domainRequest} from './domain-model';
import {type NotionScope,type NotionSource} from './notion-model';

export type NotionIdentity=NotionScope&{notionId:string};
export type NotionTarget=NotionIdentity&{
  name:string;title:string;domainName:string;courseName:string;moduleName:string;chapterName:string;sectionName:string;sources:NotionSource[];
};
export type NotionLink={id:string;note:string;revision:number;createdAt:string;updatedAt:string;target:NotionTarget};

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
export async function createNotionLink(scope:NotionIdentity,target:NotionIdentity,note:string,signal:AbortSignal){
  return (await domainRequest<{link:NotionLink}>(path(scope)+'/links',signal,'POST',{target:identity(target),note})).link;
}
export async function updateNotionLink(scope:NotionIdentity,link:NotionLink,note:string,signal:AbortSignal){
  const {id,revision}=link;
  return (await domainRequest<{link:NotionLink}>(path(scope)+'/links/'+encodeURIComponent(id),signal,'PATCH',{note,expectedRevision:revision})).link;
}
export async function deleteNotionLink(scope:NotionIdentity,link:NotionLink,signal:AbortSignal){
  const {id,revision}=link;
  await domainRequest<{deleted:true}>(path(scope)+'/links/'+encodeURIComponent(id),signal,'DELETE',{expectedRevision:revision});
}
