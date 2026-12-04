import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import { contentKey, type ContentIdentity, type TaggedContent } from './tag-catalog.ts';

export type TagScope = {kind:'global'} | {kind:'domain';domainId:string} | {kind:'course';domainId:string;courseId:string};
export type TagTarget =
  | {kind:'domain';id:string}
  | {kind:'course';id:string;domainId:string}
  | {kind:'module'|'chapter'|'section';id:string;domainId:string;courseId:string}
  | {kind:'notion';id:string;domainId:string;courseId:string;sectionId:string};
type Fields = {label:string;description:string;color:string|null};
export type Tag = Fields & {id:string;scope:TagScope;revision:number;createdAt:string;updatedAt:string};
type Association = {kind:TagTarget['kind'];targetId:string;tagId:string};
type Snapshot = {schemaVersion:1;tags:Tag[];associations:Association[]};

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
function parseSnapshot(input:unknown):Snapshot{
  if(!record(input)||input.schemaVersion!==1||!Array.isArray(input.tags)||!Array.isArray(input.associations))
    throw new Error('Données de tags invalides.');
  const tags=input.tags.map((v:unknown):Tag=>{
    if(!record(v)||!uuid(v.id)||!revision(v.revision)||typeof v.createdAt!=='string'||!Number.isFinite(Date.parse(v.createdAt))
      ||typeof v.updatedAt!=='string'||!Number.isFinite(Date.parse(v.updatedAt)))
      throw new Error('Tag stocké invalide.');
    return {id:v.id,scope:readScope(v.scope),label:text(v.label,'label'),description:text(v.description,'description'),
      color:readColor(v.color),revision:v.revision,createdAt:v.createdAt,updatedAt:v.updatedAt};
  });
  const ids=new Set(tags.map(t=>t.id)),meanings=new Set(tags.map(meaningKey));
  if(ids.size!==tags.length||meanings.size!==tags.length)throw new Error('Tags stockés en double.');
  const associations=input.associations.map((v:unknown):Association=>{
    if(!record(v)||!targetKinds.has(v.kind as TagTarget['kind'])||!uuid(v.targetId)||!uuid(v.tagId)||!ids.has(v.tagId))
      throw new Error('Association stockée invalide.');
    return {kind:v.kind as TagTarget['kind'],targetId:v.targetId,tagId:v.tagId};
  });
  if(new Set(associations.map(pairKey)).size!==associations.length)throw new Error('Associations stockées en double.');
  return {schemaVersion:1,tags,associations};
}

export async function makeTagStore(dataDir:string,requireTarget:(target:TagTarget)=>Promise<unknown>,
  resolveContents:(ids:ContentIdentity[])=>Promise<TaggedContent[]>=async()=>[]){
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
      if(record(error)&&error.code==='ENOENT')return {schemaVersion:1,tags:[],associations:[]};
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
    if(i<0)throw missing();
    return i;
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

  function selected(associations:Association[]){
    return associations.map(a=>({kind:a.kind,id:a.targetId}));
  }

  return {
    async list(){return (await read()).tags;},
    async catalog(){
      const data=await read();
      const resolved=await resolveContents(selected(data.associations));
      const byId=new Map(resolved.map(v=>[contentKey(v),v]));
      const usage=Object.fromEntries(data.tags.map(tag=>[tag.id,{count:0,examples:[] as TaggedContent[]}]));
      for(const a of data.associations){
        const ref=byId.get(contentKey({kind:a.kind,id:a.targetId}));
        const item=usage[a.tagId];
        if(!ref||!item)continue;
        item.count++;
        if(item.examples.length<3)item.examples.push(ref);
      }
      return {tags:data.tags,usage};
    },
    async contents(id:string){
      const data=await read();
      const tag=data.tags[index(data,id)]!;
      const contents=await resolveContents(selected(data.associations.filter(a=>a.tagId===tag.id)));
      return {tag,contents};
    },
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
    async forTarget(target:TagTarget){
      await requireTarget(target);
      return targetTags(await read(),target);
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

type TagStore=Awaited<ReturnType<typeof makeTagStore>>;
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
  const [path,rawQuery]=(req.url??'').split(/\?(.*)/s,2);
  const query=new URLSearchParams(rawQuery);
  if(path==='/api/tags'&&!rawQuery){
    if(req.method==='GET'){send(res,200,await store.catalog());return true;}
    if(req.method==='POST'){send(res,201,{tag:await store.create(await readJson(req))});return true;}
  }
  const contents=/^\/api\/tags\/([a-f0-9-]+)\/contents$/.exec(path??'');
  if(contents&&req.method==='GET'&&!rawQuery){
    send(res,200,await store.contents(contents[1]!));return true;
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
