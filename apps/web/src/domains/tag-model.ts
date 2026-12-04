import {domainRequest} from './domain-model';

export type TagScope={kind:'global'}|{kind:'domain';domainId:string}|{kind:'course';domainId:string;courseId:string};
export type TagFields={label:string;description:string;color:string|null};
export type Tag=TagFields&{id:string;scope:TagScope;revision:number;createdAt:string;updatedAt:string};
export type TagTarget={id:string;label:string}&(
  {kind:'domain'}|{kind:'course';domainId:string}|{kind:'module'|'chapter'|'section';domainId:string;courseId:string}|
  {kind:'notion';domainId:string;courseId:string;sectionId:string}
);
export type TagAssociations={tags:Tag[];availableTags:Tag[]};
export type ScopeNames={domains?:Record<string,string>;courses?:Record<string,string>};

export function tagDescription(tag:Tag,names:ScopeNames={}){
  const scope=tag.scope;
  const label=scope.kind==='global'?'Globale':scope.kind==='domain'
    ?'Domaine : '+(names.domains?.[scope.domainId]??scope.domainId.slice(0,8))
    :'Cours : '+(names.courses?.[scope.courseId]??scope.courseId.slice(0,8));
  return tag.label+' · '+label+(tag.description?' · '+tag.description:'')+' · '+tag.id.slice(-8);
}

export function availableScopes(target:TagTarget):TagScope[]{
  const scopes:TagScope[]=[{kind:'global'},{kind:'domain',domainId:target.kind==='domain'?target.id:target.domainId}];
  if(target.kind!=='domain')scopes.push({kind:'course',domainId:target.domainId,courseId:target.kind==='course'?target.id:target.courseId});
  return scopes;
}
export function normalizedTag(fields:TagFields){
  const label=fields.label.trim().normalize('NFC'),description=fields.description.trim().normalize('NFC'),color=fields.color?.trim();
  if(!label)throw new Error('Renseigne un libellé pour le tag.');
  if(color&&!/^#[\da-f]{6}$/i.test(color))throw new Error('Utilise une couleur comme #4E9D76 ou laisse le champ vide.');
  return {label,description,color:color||null};
}

export async function listTags(signal:AbortSignal){
  return (await domainRequest<{tags:Tag[]}>('/api/tags',signal)).tags;
}
export async function createTag(scope:TagScope,fields:TagFields,signal:AbortSignal){
  return (await domainRequest<{tag:Tag}>('/api/tags',signal,'POST',{scope,...normalizedTag(fields)})).tag;
}
export async function updateTag(tag:Tag,fields:TagFields,signal:AbortSignal){
  return (await domainRequest<{tag:Tag}>('/api/tags/'+encodeURIComponent(tag.id),signal,'PATCH',{...normalizedTag(fields),expectedRevision:tag.revision})).tag;
}
export async function deleteTag(tag:Tag,signal:AbortSignal){
  return domainRequest<{deleted:boolean}>('/api/tags/'+encodeURIComponent(tag.id)+'?expectedRevision='+tag.revision,signal,'DELETE');
}

export function associationPath(target:TagTarget,tagId?:string){
  const path='/api/tag-associations/'+target.kind+'/'+encodeURIComponent(target.id)+(tagId?'/'+encodeURIComponent(tagId):'');
  if(target.kind==='domain')return path;
  const query=new URLSearchParams({domainId:target.domainId});
  if(target.kind!=='course')query.set('courseId',target.courseId);
  if(target.kind==='notion')query.set('sectionId',target.sectionId);
  return path+'?'+query;
}
export function listAssociations(target:TagTarget,signal:AbortSignal){
  return domainRequest<TagAssociations>(associationPath(target),signal);
}
export function changeAssociation(target:TagTarget,tag:Tag,attach:boolean,signal:AbortSignal){
  return domainRequest<TagAssociations>(associationPath(target,tag.id),signal,attach?'PUT':'DELETE');
}

export type NamedTagContext={id:string;name:string};
export type TagContent={id:string;kind:TagTarget['kind'];name:string;context:{
  domain:NamedTagContext;course?:NamedTagContext;module?:NamedTagContext;chapter?:NamedTagContext;section?:NamedTagContext;
}};
export type TagUsage={count:number;examples:TagContent[]};
export type TagCatalog={tags:Tag[];usage?:Record<string,TagUsage>};
export const contentKindName={domain:'Domaine',course:'Cours',module:'Module',chapter:'Chapitre',section:'Section',notion:'Notion'};
export const contentBreadcrumb=(entry:TagContent)=>entry.kind==='domain'?'':[
  entry.context.domain,entry.context.course,entry.context.module,entry.context.chapter,entry.context.section,
].flatMap(level=>level?[level.name]:[]).join(' → ');
export function tagCatalog(signal:AbortSignal){
  return domainRequest<TagCatalog>('/api/tags',signal);
}
export function tagContents(id:string,signal:AbortSignal){
  return domainRequest<TagContents>('/api/tags/'+encodeURIComponent(id)+'/contents',signal);
}

export type TagMergeInput={targetId:string;sourceIds:string[];targetLabel?:string};
export type TagMerge={id:string;target:Tag;sources:Tag[];createdAt:string;affectedCount:number;duplicateCount:number};
export type TagMergePreview=Omit<TagMerge,'id'|'createdAt'>&{targetLabel:string;contents:TagContent[];token:string};
export type TagContents={tag:Tag;contents:TagContent[];mergedFrom?:{id:string;label:string}};
export async function previewTagMerge(input:TagMergeInput,signal:AbortSignal){
  return (await domainRequest<{preview:TagMergePreview}>('/api/tags/merge/preview',signal,'POST',input)).preview;
}
export function applyTagMerge(input:TagMergeInput,token:string,signal:AbortSignal){
  return domainRequest<{tag:Tag;merge:TagMerge}>('/api/tags/merge',signal,'POST',{...input,token,confirm:true});
}
export async function listTagMerges(signal:AbortSignal){
  return (await domainRequest<{merges:TagMerge[]}>('/api/tags/merges',signal)).merges;
}
