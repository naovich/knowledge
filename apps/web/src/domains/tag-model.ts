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

const suggestionKey=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr')
  .trim().replace(/\s+/gu,' ');

function oneEdit(a:string,b:string){
  const first=Array.from(a),second=Array.from(b);
  if(first.length>second.length)return oneEdit(b,a);
  if(second.length-first.length>1)return false;
  let i=0,j=0,edits=0;
  while(i<first.length&&j<second.length){
    if(first[i]===second[j]){i++;j++;continue;}
    if(++edits>1)return false;
    if(first.length===second.length)i++;
    j++;
  }
  return edits+(second.length-j)<=1;
}

/** Local, optional text hints. Same spelling never implies identical scope or meaning. */
export function suggestExistingTags(label:string,tags:readonly Tag[]){
  const key=suggestionKey(label);
  if(key.length<2||key.length>120)return [];
  return tags.flatMap(tag=>{
    const current=suggestionKey(tag.label);
    return key===current?[{tag,rank:0}]:key.length>=5&&current.length>=5&&oneEdit(key,current)?[{tag,rank:1}]:[];
  }).sort((a,b)=>a.rank-b.rank||a.tag.label.localeCompare(b.tag.label,'fr')||a.tag.id.localeCompare(b.tag.id))
    .slice(0,5).map(row=>row.tag);
}
