import {comparePlanTag} from './s3-plan-tag-preview.ts';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import { resolveTagContents, type TagContentItem, type TagContentsLimits, type TagLibrary } from './tag-contents.ts';

export type TagScope = {kind:'global'} | {kind:'domain';domainId:string} | {kind:'course';domainId:string;courseId:string};
export type TagTarget =
  | {kind:'domain';id:string}
  | {kind:'course';id:string;domainId:string}
  | {kind:'module'|'chapter'|'section';id:string;domainId:string;courseId:string}
  | {kind:'notion';id:string;domainId:string;courseId:string;sectionId:string};
type Fields = {label:string;description:string;color:string|null};
export type Tag = Fields & {id:string;scope:TagScope;revision:number;createdAt:string;updatedAt:string};
type Association = {kind:TagTarget['kind'];targetId:string;tagId:string};
// A merge archives the exact source tags (as they were) and the target tag as saved at merge time.
export type TagMerge = {id:string;targetTag:Tag;sourceTags:Tag[];affectedCount:number;mergedAt:string};
// `merges` is optional on disk so snapshots written before E1-US13 still load unchanged.
type Snapshot = {schemaVersion:1;tags:Tag[];associations:Association[];merges:TagMerge[]};
export type TagMergePreview = {token:string;sourceTags:Tag[];targetTag:Tag;affectedCount:number;items:TagContentItem[]};

export class TagMergedError extends ApiError {
  readonly mergedInto:{mergeId:string;tagId:string;label:string};
  constructor(label:string,mergedInto:{mergeId:string;tagId:string;label:string}){
    super(410,'TAG_MERGED','Le tag « '+label+' » a été fusionné dans « '+mergedInto.label+' ». Utilise le tag final.');
    this.mergedInto=mergedInto;
  }
}

const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid=(value:unknown):value is string=>typeof value==='string'&&idPattern.test(value);
const record=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const invalid=(message:string)=>new ApiError(400,'INVALID_TAG_FIELDS',message);
const invalidTarget=()=>new ApiError(400,'INVALID_TAG_TARGET','Le type, l’identifiant ou le contexte du contenu est invalide.');
const missing=()=>new ApiError(404,'TAG_NOT_FOUND','Ce tag n’existe pas.');
const stale=()=>new ApiError(409,'STALE_REVISION','Ce tag a changé. Recharge-le avant de reprendre.');
const duplicate=()=>new ApiError(409,'DUPLICATE_TAG','Un tag possède déjà ce libellé et cette description dans la même portée.');
const incompatible=()=>new ApiError(409,'TAG_SCOPE_MISMATCH','Ce tag ne peut pas être associé en dehors de sa portée.');
const targetKinds=new Set<TagTarget['kind']>(['domain','course','module','chapter','section','notion']);
const colorPattern=/^#[0-9a-f]{6}$/i;
const maxSnapshotBytes=4*1024*1024;
const maxMergeSources=19;
const maxMerges=1000;
const invalidMerge=(message:string)=>new ApiError(400,'INVALID_TAG_MERGE',message);
const writes=new Map<string,Promise<void>>();

function text(value:unknown,field:'label'|'description'){
  if(typeof value!=='string'||!value.isWellFormed())throw invalid('Le libellé et la description doivent être du texte.');
  const cleaned=value.normalize('NFC').trim();
  if(field==='label'&&!cleaned)throw new ApiError(400,'TAG_LABEL_REQUIRED','Renseigne un libellé.');
  if(cleaned.length>(field==='label'?120:2000)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(cleaned)
    ||(field==='label'&&/[\n\r\t]/u.test(cleaned)))
    throw invalid('Le libellé est limité à 120 caractères sur une ligne et la description à 2 000 caractères.');
  return cleaned;
}

function readColor(value:unknown):string|null{
  if(value===null)return null;
  if(typeof value!=='string'||!colorPattern.test(value))throw invalid('La couleur doit être un code hexadécimal #RRGGBB.');
  return value.toLowerCase();
}

function readScope(input:unknown):TagScope{
  if(!record(input))throw invalid('Définis une portée globale, de domaine ou de cours.');
  if(input.kind==='global'&&Object.keys(input).length===1)return {kind:'global'};
  if(input.kind==='domain'&&uuid(input.domainId)&&Object.keys(input).length===2)
    return {kind:'domain',domainId:input.domainId};
  if(input.kind==='course'&&uuid(input.domainId)&&uuid(input.courseId)&&Object.keys(input).length===3)
    return {kind:'course',domainId:input.domainId,courseId:input.courseId};
  throw invalid('Les identifiants de portée sont invalides.');
}

function revision(value:unknown):value is number{return Number.isSafeInteger(value)&&Number(value)>0;}
function scopeKey(scope:TagScope){
  return scope.kind==='global'?scope.kind:scope.kind==='domain'?scope.kind+':'+scope.domainId:scope.kind+':'+scope.domainId+':'+scope.courseId;
}
function normalized(value:string){return value.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();}
function meaningKey(tag:Pick<Tag,'label'|'scope'|'description'>){
  return JSON.stringify([scopeKey(tag.scope),normalized(tag.label),normalized(tag.description)]);
}
function pairKey(a:Association){return a.kind+':'+a.targetId+':'+a.tagId;}
function fits(scope:TagScope,target:TagTarget):boolean{
  if(scope.kind==='global')return true;
  const domainId=target.kind==='domain'?target.id:target.domainId;
  if(domainId!==scope.domainId)return false;
  if(scope.kind==='domain')return true;
  const courseId=target.kind==='domain'?null:target.kind==='course'?target.id:target.courseId;
  return courseId===scope.courseId;
}

function readFields(input:Record<string,unknown>):Partial<Fields>{
  const fields:Partial<Fields>={};
  if(Object.hasOwn(input,'label'))fields.label=text(input.label,'label');
  if(Object.hasOwn(input,'description'))fields.description=text(input.description,'description');
  if(Object.hasOwn(input,'color'))fields.color=readColor(input.color);
  return fields;
}
function date(value:unknown):value is string{return typeof value==='string'&&Number.isFinite(Date.parse(value));}
function parseTag(v:unknown):Tag{
  if(!record(v)||!uuid(v.id)||!revision(v.revision)||!date(v.createdAt)||!date(v.updatedAt))
    throw new Error('Tag stocké invalide.');
  return {id:v.id,scope:readScope(v.scope),label:text(v.label,'label'),description:text(v.description,'description'),
    color:readColor(v.color),revision:v.revision,createdAt:v.createdAt,updatedAt:v.updatedAt};
}
function parseMerges(input:unknown,activeIds:Set<string>):TagMerge[]{
  if(input===undefined)return [];
  if(!Array.isArray(input)||input.length>maxMerges)throw new Error('Historique de fusion invalide.');
  const mergeIds=new Set<string>(),consumed=new Set<string>();
  return input.map((v:unknown):TagMerge=>{
    if(!record(v)||!uuid(v.id)||mergeIds.has(v.id)||!date(v.mergedAt)||!Number.isSafeInteger(v.affectedCount)
      ||Number(v.affectedCount)<0||!Array.isArray(v.sourceTags)||v.sourceTags.length<1||v.sourceTags.length>maxMergeSources)
      throw new Error('Fusion stockée invalide.');
    mergeIds.add(v.id);
    const targetTag=parseTag(v.targetTag),sourceTags=v.sourceTags.map(parseTag);
    for(const source of sourceTags){
      // A consumed ID is archived exactly once and never comes back as an active tag.
      if(source.id===targetTag.id||consumed.has(source.id)||activeIds.has(source.id)||scopeKey(source.scope)!==scopeKey(targetTag.scope))
        throw new Error('Fusion stockée incohérente.');
      consumed.add(source.id);
    }
    return {id:v.id,targetTag,sourceTags,affectedCount:Number(v.affectedCount),mergedAt:v.mergedAt};
  });
}
function parseSnapshot(input:unknown):Snapshot{
  if(!record(input)||input.schemaVersion!==1||!Array.isArray(input.tags)||!Array.isArray(input.associations))
    throw new Error('Données de tags invalides.');
  const tags=input.tags.map(parseTag);
  const ids=new Set(tags.map(t=>t.id)),meanings=new Set(tags.map(meaningKey));
  if(ids.size!==tags.length||meanings.size!==tags.length)throw new Error('Tags stockés en double.');
  const associations=input.associations.map((v:unknown):Association=>{
    if(!record(v)||!targetKinds.has(v.kind as TagTarget['kind'])||!uuid(v.targetId)||!uuid(v.tagId)||!ids.has(v.tagId))
      throw new Error('Association stockée invalide.');
    return {kind:v.kind as TagTarget['kind'],targetId:v.targetId,tagId:v.tagId};
  });
  if(new Set(associations.map(pairKey)).size!==associations.length)throw new Error('Associations stockées en double.');
  return {schemaVersion:1,tags,associations,merges:parseMerges(input.merges,ids)};
}

function uniqueIds(value:unknown):string[]|null{
  if(!Array.isArray(value)||!value.every(uuid)||new Set(value).size!==value.length)return null;
  return value;
}
function readMergeSelection(input:unknown,keys:string[]){
  if(!record(input)||Object.keys(input).length!==keys.length||!keys.every(k=>Object.hasOwn(input,k)))
    throw invalidMerge('La fusion attend exactement les champs '+keys.join(', ')+'.');
  const targetTagId=input.targetTagId;
  if(!uuid(targetTagId))throw invalidMerge('Choisis le tag final par son identifiant.');
  const sourceTagIds=uniqueIds(input.sourceTagIds);
  if(!sourceTagIds)throw invalidMerge('Les tags à fusionner doivent être des identifiants distincts.');
  if(sourceTagIds.length<1||sourceTagIds.length>maxMergeSources)
    throw invalidMerge('Sélectionne entre 1 et '+maxMergeSources+' tags à fusionner en plus du tag final.');
  if(sourceTagIds.includes(targetTagId))throw invalidMerge('Le tag final ne peut pas faire partie des tags fusionnés.');
  return {input,sourceTagIds,targetTagId};
}

export async function makeTagStore(dataDir:string,requireTarget:(target:TagTarget)=>Promise<unknown>,library?:TagLibrary,
  contentLimits?:TagContentsLimits){
  const dir=join(await realpath(dataDir),'tags');
  await mkdir(dir,{mode:0o700,recursive:true});
  const stat=await lstat(dir);
  if(!stat.isDirectory()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
    throw new Error('Choisis un dossier privé pour les tags Knowledge.');
  const snapshot=join(dir,'library.json');

  async function read():Promise<Snapshot>{
    try{
      const file=await open(snapshot,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>maxSnapshotBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
          throw new Error('Le fichier des tags Knowledge est invalide.');
        return parseSnapshot(JSON.parse(await file.readFile('utf8')));
      }finally{await file.close();}
    }catch(error){
      if(record(error)&&error.code==='ENOENT')return {schemaVersion:1,tags:[],associations:[],merges:[]};
      throw new ApiError(422,'TAGS_UNREADABLE','Les données locales des tags sont illisibles.');
    }
  }

  async function persist(value:Snapshot){
    const body=JSON.stringify(value);
    if(Buffer.byteLength(body,'utf8')>maxSnapshotBytes)
      throw new ApiError(507,'TAG_STORAGE_LIMIT','La bibliothèque locale de tags a atteint sa limite.');
    const temp=join(dir,'.library-'+randomUUID());
    try{
      const file=await open(temp,'wx',0o600);
      try{await file.writeFile(body);await file.sync();}finally{await file.close();}
      await rename(temp,snapshot);
    }finally{await rm(temp,{force:true});}
  }

  async function write<T>(mutate:(data:Snapshot)=>{value:T;changed:boolean}|Promise<{value:T;changed:boolean}>):Promise<T>{
    const pending=(writes.get(snapshot)??Promise.resolve()).then(async()=>{
      const data=await read();
      const {value,changed}=await mutate(data);
      if(changed)await persist(data);
      return value;
    });
    const tail=pending.then(()=>undefined,()=>undefined);
    writes.set(snapshot,tail);
    try{return await pending;}finally{if(writes.get(snapshot)===tail)writes.delete(snapshot);}
  }

  function index(data:Snapshot,id:string){
    const i=uuid(id)?data.tags.findIndex(tag=>tag.id===id):-1;
    if(i<0)throw merged(data,id)??missing();
    return i;
  }

  // Explains why a consumed tag ID is gone, following later merges to the currently active survivor.
  function merged(data:Snapshot,id:string):TagMergedError|null{
    const consumedBy=(tagId:string)=>data.merges.find(m=>m.sourceTags.some(t=>t.id===tagId));
    const first=consumedBy(id);
    if(!first)return null;
    let merge=first;
    for(let hops=0;hops<data.merges.length;hops++){
      const next=consumedBy(merge.targetTag.id);
      if(!next)break;
      merge=next;
    }
    const survivor=data.tags.find(t=>t.id===merge.targetTag.id)??merge.targetTag;
    return new TagMergedError(first.sourceTags.find(t=>t.id===id)!.label,{mergeId:first.id,tagId:survivor.id,label:survivor.label});
  }

  function mergeSelection(data:Snapshot,sourceTagIds:string[],targetTagId:string){
    const targetTag=data.tags[index(data,targetTagId)]!;
    const sourceTags=sourceTagIds.map(id=>data.tags[index(data,id)]!);
    // Same scope only: merging must never broaden where the surviving tag can be applied.
    if(sourceTags.some(t=>scopeKey(t.scope)!==scopeKey(targetTag.scope)))
      throw new ApiError(409,'TAG_MERGE_SCOPE_MISMATCH','Seuls des tags de la même portée peuvent être fusionnés.');
    const selected=new Set([targetTag.id,...sourceTagIds]);
    const sources=new Set(sourceTagIds);
    // Digest of exact IDs, revisions and associations — never labels, so a homonym cannot be swapped in.
    const token=createHash('sha256').update(JSON.stringify({
      target:[targetTag.id,targetTag.revision,scopeKey(targetTag.scope)],
      sources:sourceTags.map((t):[string,number]=>[t.id,t.revision]).sort((a,b)=>a[0]<b[0]?-1:1),
      associations:data.associations.filter(a=>selected.has(a.tagId)).map(pairKey).sort(),
    })).digest('hex');
    const refs=new Map<string,{kind:TagTarget['kind'];targetId:string}>();
    for(const a of data.associations)if(sources.has(a.tagId))refs.set(a.kind+':'+a.targetId,{kind:a.kind,targetId:a.targetId});
    return {targetTag,sourceTags,token,refs:[...refs.values()]};
  }

  async function mergeImpact(targetTag:Tag,refs:{kind:TagTarget['kind'];targetId:string}[]){
    if(!library)throw new ApiError(501,'TAG_MERGE_UNAVAILABLE','La fusion de tags n’est pas disponible.');
    const resolved=await resolveTagContents(library,targetTag,refs,contentLimits);
    if(!resolved.complete||resolved.items.length!==refs.length||resolved.items.some(item=>!fits(targetTag.scope,item.target)))
      throw new ApiError(422,'TAG_MERGE_PREVIEW_INCOMPLETE',
        'L’aperçu des contenus concernés est incomplet : la fusion est refusée pour ne rien rattacher à l’aveugle.');
    return resolved.items;
  }

  function previewToken(selectionToken:string,items:TagContentItem[]){
    const visible=items.map(item=>JSON.stringify([item.target,item.name,item.context])).sort();
    return createHash('sha256').update(JSON.stringify([selectionToken,visible])).digest('hex');
  }

  function checked(data:Snapshot,next:Tag){
    if(data.tags.some(other=>other.id!==next.id&&meaningKey(other)===meaningKey(next)))throw duplicate();
    return next;
  }

  function targetTags(data:Snapshot,target:TagTarget){
    const ids=new Set(data.associations.filter(a=>a.kind===target.kind&&a.targetId===target.id).map(a=>a.tagId));
    // Existing links remain attached even if a future move changes the item's context.
    return {tags:data.tags.filter(t=>ids.has(t.id)),availableTags:data.tags.filter(t=>fits(t.scope,target))};
  }

  return {
    /**
     * E1-US07: active tags of a notion that could not follow it to another place (course or domain scope elsewhere).
     * A move is refused while any remains, so no association ever ends up outside its tag's scope.
     */
    async notionTagsOutside(notionId:string,place:{domainId:string;courseId:string;sectionId:string}){
      return await this.tagsOutside([{kind:'notion',id:notionId,domainId:place.domainId,courseId:place.courseId,sectionId:place.sectionId}]);
    },
    /** Same check for several items at their future place (a moved module, chapter or section and its content). */
    async tagsOutside(targets:readonly TagTarget[]){
      const data=await read();
      const out=new Map<string,Tag>();
      for(const target of targets){
        const ids=new Set(data.associations.filter(a=>a.kind===target.kind&&a.targetId===target.id).map(a=>a.tagId));
        for(const tag of data.tags)if(ids.has(tag.id)&&!fits(tag.scope,target))out.set(tag.id,tag);
      }
      return [...out.values()];
    },
    /**
     * E1-US07: after a course moved to another domain, its course-scoped tags (and their merge history) follow it.
     * Idempotent; returns how many tags were rescoped.
     */
    async relocateCourseScope(courseId:string,fromDomainId:string,toDomainId:string){
      if(![courseId,fromDomainId,toDomainId].every(uuid))throw invalid('Le déplacement du cours est invalide.');
      const follows=(scope:TagScope)=>scope.kind==='course'&&scope.courseId===courseId&&scope.domainId===fromDomainId;
      const moved=(tag:Tag):Tag=>follows(tag.scope)?{...tag,scope:{kind:'course',domainId:toDomainId,courseId}}:tag;
      return write(data=>{
        const count=data.tags.filter(tag=>follows(tag.scope)).length;
        const archived=data.merges.some(merge=>follows(merge.targetTag.scope));
        if(!count&&!archived)return {value:0,changed:false};
        data.tags=data.tags.map(moved);
        data.merges=data.merges.map(merge=>({...merge,targetTag:moved(merge.targetTag),sourceTags:merge.sourceTags.map(moved)}));
        return {value:count,changed:true};
      });
    },
    /**
     * E1-US08: forgets the associations of elements removed from the active library, and the tags scoped to a deleted
     * course or domain (they could no longer be used anywhere). Tags themselves never delete contents. Idempotent.
     */
    async dropRemoved(removed:{targetIds:readonly string[];courseIds?:readonly string[];domainIds?:readonly string[]}){
      const targets=new Set(removed.targetIds),courses=new Set(removed.courseIds??[]),domainIds=new Set(removed.domainIds??[]);
      if(![...targets,...courses,...domainIds].every(uuid))throw invalid('La suppression est invalide.');
      const gone=(scope:TagScope)=>(scope.kind==='course'&&(courses.has(scope.courseId)||domainIds.has(scope.domainId)))||
        (scope.kind==='domain'&&domainIds.has(scope.domainId));
      return write(data=>{
        const droppedTags=new Set(data.tags.filter(tag=>gone(tag.scope)).map(tag=>tag.id));
        const before=data.associations.length;
        data.tags=data.tags.filter(tag=>!droppedTags.has(tag.id));
        data.associations=data.associations.filter(a=>!targets.has(a.targetId)&&!droppedTags.has(a.tagId));
        const changed=droppedTags.size>0||data.associations.length!==before;
        return {value:{tags:droppedTags.size,associations:before-data.associations.length},changed};
      });
    },
    async list(){return (await read()).tags;},
    async get(id:string){const data=await read();return data.tags[index(data,id)]!;},
    async create(input:unknown){
      if(!record(input)||Object.keys(input).some(k=>!['label','description','color','scope'].includes(k)))
        throw invalid('Les informations ne correspondent pas aux champs d’un tag.');
      const scope=readScope(input.scope);
      const fields=readFields(input);
      if(fields.label===undefined)throw new ApiError(400,'TAG_LABEL_REQUIRED','Renseigne un libellé.');
      const label=fields.label;
      return write(async data=>{
        if(scope.kind==='domain')await requireTarget({kind:'domain',id:scope.domainId});
        else if(scope.kind==='course')await requireTarget({kind:'course',id:scope.courseId,domainId:scope.domainId});
        const now=new Date().toISOString();
        const value=checked(data,{id:randomUUID(),label,description:fields.description??'',color:fields.color??null,
          scope,revision:1,createdAt:now,updatedAt:now});
        data.tags.push(value);
        return {value,changed:true};
      });
    },
    async update(id:string,input:unknown){
      if(!record(input)||Object.keys(input).some(k=>!['label','description','color','expectedRevision'].includes(k))
         ||!revision(input.expectedRevision))
        throw invalid('La modification doit fournir une révision et des champs modifiables.');
      const fields=readFields(input);
      if(!Object.keys(fields).length)throw invalid('Aucune modification à enregistrer.');
      return write(data=>{
        const i=index(data,id),current=data.tags[i]!;
        if(input.expectedRevision!==current.revision)throw stale();
        const next={...current,...fields};
        const changed=next.label!==current.label||next.description!==current.description||next.color!==current.color;
        if(!changed)return {value:current,changed};
        const value=checked(data,{...next,revision:current.revision+1,updatedAt:new Date().toISOString()});
        data.tags[i]=value;
        return {value,changed};
      });
    },
    async delete(id:string,expectedRevision:number){
      return write(data=>{
        const i=index(data,id);
        if(data.tags[i]!.revision!==expectedRevision)throw stale();
        data.tags.splice(i,1);
        data.associations=data.associations.filter(a=>a.tagId!==id);
        return {value:{deleted:true},changed:true};
      });
    },
    // Read-only: filters the active library by this exact tag ID, never by its label.
    async contents(id:string){
      if(!library)throw new ApiError(501,'TAG_CONTENTS_UNAVAILABLE','Le filtrage par tag n’est pas disponible.');
      const data=await read();
      const tag=data.tags[index(data,id)]!;
      const refs=data.associations.filter(a=>a.tagId===tag.id).map(a=>({kind:a.kind,targetId:a.targetId}));
      return resolveTagContents(library,tag,refs,contentLimits);
    },
    async previewMerge(input:unknown):Promise<TagMergePreview>{
      const {sourceTagIds,targetTagId}=readMergeSelection(input,['sourceTagIds','targetTagId']);
      const {targetTag,sourceTags,token,refs}=mergeSelection(await read(),sourceTagIds,targetTagId);
      const items=await mergeImpact(targetTag,refs);
      return {token:previewToken(token,items),sourceTags,targetTag,affectedCount:items.length,items};
    },
    async merge(input:unknown):Promise<TagMerge>{
      const selection=readMergeSelection(input,['sourceTagIds','targetTagId','token','confirm']);
      if(selection.input.confirm!==true)throw invalidMerge('Confirme explicitement la fusion.');
      const token=selection.input.token;
      if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw invalidMerge('Affiche l’aperçu de la fusion avant de confirmer.');
      return write(async data=>{
        // Recomputed inside the serialized write: any change since the preview invalidates the confirmation.
        const {targetTag,sourceTags,token:current,refs}=mergeSelection(data,selection.sourceTagIds,selection.targetTagId);
        if(data.merges.length>=maxMerges)
          throw new ApiError(507,'TAG_STORAGE_LIMIT','L’historique local des fusions de tags a atteint sa limite.');
        const items=await mergeImpact(targetTag,refs);
        if(previewToken(current,items)!==token)
          throw new ApiError(409,'TAG_MERGE_STALE','Les tags sélectionnés ou leurs contenus ont changé. Affiche un nouvel aperçu avant de confirmer.');
        const sources=new Set(selection.sourceTagIds);
        const kept=data.associations.filter(a=>!sources.has(a.tagId));
        const present=new Set(kept.map(pairKey));
        for(const ref of refs){
          // Union by exact kind+ID: a content linked to several merged tags receives the final tag once.
          const pair={kind:ref.kind,targetId:ref.targetId,tagId:targetTag.id};
          if(!present.has(pairKey(pair))){present.add(pairKey(pair));kept.push(pair);}
        }
        data.associations=kept;
        data.tags=data.tags.filter(t=>!sources.has(t.id));
        const value:TagMerge={id:randomUUID(),targetTag:structuredClone(targetTag),sourceTags:structuredClone(sourceTags),
          affectedCount:items.length,mergedAt:new Date().toISOString()};
        data.merges.push(value);
        return {value,changed:true};
      });
    },
    // Newest first.
    async merges(){return (await read()).merges.reverse();},
    async forTarget(target:TagTarget){
      await requireTarget(target);
      return targetTags(await read(),target);
    },
    async applySuggestedToNotion(target:Extract<TagTarget,{kind:'notion'}>,suggestion:{label:string;context:string},
      choice:'reuse'|'create',expectedComparison:string,verify:()=>Promise<void>){
      const label=text(suggestion.label,'label'),description=text(suggestion.context,'description');
      if(!description)throw invalid('Un tag suggéré doit garder son contexte.');
      return write(async data=>{
        await requireTarget(target);
        const scope={kind:'course',domainId:target.domainId,courseId:target.courseId} as const;
        const {exact,version}=comparePlanTag({label,context:description},data.tags,target.domainId,target.courseId);
        if(version!==expectedComparison)
          throw new ApiError(409,'S3_PLAN_TAG_CHANGED','Les tags visibles ont changé. Vérifie les rapprochements.');
        if(choice==='reuse'?exact.length!==1:exact.length!==0)
          throw new ApiError(409,'S3_PLAN_TAG_CHOICE_REQUIRED','Vérifie les tags existants avant de confirmer.');
        await verify();
        const timestamp=new Date().toISOString();
        const tag=choice==='reuse'?exact[0]!:checked(data,{id:randomUUID(),label,description,scope,color:null,
          revision:1,createdAt:timestamp,updatedAt:timestamp});
        const pair={kind:'notion' as const,targetId:target.id,tagId:tag.id};
        const attached=data.associations.some(existing=>pairKey(existing)===pairKey(pair));
        if(choice==='create')data.tags.push(tag);
        if(!attached)data.associations.push(pair);
        return {value:{tag,created:choice==='create',replayed:attached},changed:!attached||choice==='create'};
      });
    },
    async associate(target:TagTarget,id:string,add:boolean){
      return write(async data=>{
        await requireTarget(target);
        const tag=data.tags[index(data,id)]!;
        const pair={kind:target.kind,targetId:target.id,tagId:tag.id};
        const pairId=pairKey(pair);
        const i=data.associations.findIndex(a=>pairKey(a)===pairId);
        if(add&&i<0){
          if(!fits(tag.scope,target))throw incompatible();
          data.associations.push(pair);
        }else if(!add&&i>=0)data.associations.splice(i,1);
        return {value:targetTags(data,target),changed:add?i<0:i>=0};
      });
    },
  };
}

export type TagStore=Awaited<ReturnType<typeof makeTagStore>>;
function readTarget(kind:string,id:string,query:URLSearchParams):TagTarget{
  if(!uuid(id))throw invalidTarget();
  const keys=[...query.keys()];
  const matches=(names:string[])=>keys.length===names.length&&names.every(k=>query.getAll(k).length===1);
  const domainId=query.get('domainId'),courseId=query.get('courseId'),sectionId=query.get('sectionId');
  if(kind==='domain'&&matches([]))return {kind,id};
  if(kind==='course'&&matches(['domainId'])&&uuid(domainId))return {kind,id,domainId};
  if((kind==='module'||kind==='chapter'||kind==='section')&&matches(['domainId','courseId'])&&uuid(domainId)&&uuid(courseId))
    return {kind,id,domainId,courseId};
  if(kind==='notion'&&matches(['domainId','courseId','sectionId'])&&uuid(domainId)&&uuid(courseId)&&uuid(sectionId))
    return {kind,id,domainId,courseId,sectionId};
  throw invalidTarget();
}
function emptyBody(req:IncomingMessage){
  if(req.headers['transfer-encoding']||Number(req.headers['content-length']??0)>0)
    throw invalid('Cet appel ne demande aucun corps de requête.');
}
function send(res:ServerResponse,status:number,value:unknown){
  const body=Buffer.from(JSON.stringify(value));
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store'});
  res.end(body);
}

export async function handleTagRequest(req:IncomingMessage,res:ServerResponse,store:TagStore,readJson:(req:IncomingMessage)=>Promise<unknown>){
  try{return await routeTagRequest(req,res,store,readJson);}
  catch(error){
    if(!(error instanceof TagMergedError))throw error;
    // Same envelope as other API errors, plus where the consumed tag now lives.
    res.setHeader('connection','close');
    send(res,error.status,{error:{code:error.code,message:error.message,mergedInto:error.mergedInto}});
    return true;
  }
}

async function routeTagRequest(req:IncomingMessage,res:ServerResponse,store:TagStore,readJson:(req:IncomingMessage)=>Promise<unknown>){
  const [path,rawQuery]=(req.url??'').split(/\?(.*)/s,2);
  const query=new URLSearchParams(rawQuery);
  if(path==='/api/tag-merges/preview'&&req.method==='POST'&&rawQuery===undefined){
    send(res,200,await store.previewMerge(await readJson(req)));return true;
  }
  if(path==='/api/tag-merges'&&rawQuery===undefined){
    if(req.method==='GET'){emptyBody(req);send(res,200,{merges:await store.merges()});return true;}
    if(req.method==='POST'){send(res,201,{merge:await store.merge(await readJson(req))});return true;}
  }
  if(path==='/api/tags'&&!rawQuery){
    if(req.method==='GET'){send(res,200,{tags:await store.list()});return true;}
    if(req.method==='POST'){send(res,201,{tag:await store.create(await readJson(req))});return true;}
  }
  const tag=/^\/api\/tags\/([a-f0-9-]+)$/.exec(path??'');
  if(tag){
    if(req.method==='GET'&&!rawQuery){send(res,200,{tag:await store.get(tag[1]!)});return true;}
    if(req.method==='PATCH'&&!rawQuery){send(res,200,{tag:await store.update(tag[1]!,await readJson(req))});return true;}
    if(req.method==='DELETE'){
      emptyBody(req);
      const expectedRevision=query.get('expectedRevision')??'';
      if([...query.keys()].length!==1||!/^\d+$/.test(expectedRevision)||!revision(Number(expectedRevision)))
        throw invalid('Indique la révision du tag à supprimer.');
      send(res,200,await store.delete(tag[1]!,Number(expectedRevision)));return true;
    }
  }
  const contents=/^\/api\/tags\/([a-f0-9-]+)\/contents$/.exec(path??'');
  if(contents&&req.method==='GET'){
    if(rawQuery!==undefined)throw invalid('Le filtre par tag n’accepte aucun paramètre.');
    emptyBody(req);
    send(res,200,await store.contents(contents[1]!));return true;
  }
  const assoc=/^\/api\/tag-associations\/([a-z]+)\/([a-f0-9-]+)(?:\/([a-f0-9-]+))?$/.exec(path??'');
  if(assoc){
    const target=readTarget(assoc[1]!,assoc[2]!,query),id=assoc[3];
    if(!id&&req.method==='GET'){send(res,200,await store.forTarget(target));return true;}
    if(id&&(req.method==='PUT'||req.method==='DELETE')){
      emptyBody(req);
      send(res,200,await store.associate(target,id,req.method==='PUT'));return true;
    }
  }
  return false;
}
