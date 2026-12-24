/* E16-US03 / E16-US04: create a course from one document, a web page, a pasted text or a topic, then review the
 * proposed plan on a single screen. Pure helpers: format detection, prefilled names, the resumable journal kept on
 * this device, and the editable review tree with the selection sent to the server. */
import type {TargetLevel} from '../domains/course-model.ts';

export type FileKind='pdf'|'docx'|'image'|'media';
/** 'source': a document already in the library (E16-US10), read again without a new import. */
export type InputKind='file'|'web'|'text'|'topic'|'source';

const extensions:Array<[FileKind,RegExp]>=[
  ['pdf',/\.pdf$/iu],['docx',/\.docx?$/iu],['image',/\.(?:png|jpe?g)$/iu],['media',/\.(?:mp3|m4a|wav|mp4|webm)$/iu],
];
const mimes:Array<[FileKind,RegExp]>=[
  ['pdf',/^application\/pdf$/u],['docx',/^application\/(?:msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/u],
  ['image',/^image\/(?:png|jpeg)$/u],['media',/^(?:audio|video)\/(?:mpeg|mp4|wav|x-wav|webm|x-m4a)$/u],
];
/** Recognises the format without asking: extension first, then the type the browser announces. */
export function detectFileKind(file:{name:string;type?:string}):FileKind|null{
  for(const [kind,pattern] of extensions)if(pattern.test(file.name))return kind;
  for(const [kind,pattern] of mimes)if(file.type&&pattern.test(file.type))return kind;
  return null;
}
export const fileKindLabels:Record<FileKind,string>={pdf:'PDF',docx:'Document Word',image:'Image',media:'Audio ou vidéo'};
export const acceptedFiles='.pdf,.doc,.docx,.png,.jpg,.jpeg,.mp3,.m4a,.wav,.mp4,.webm';

const maxName=160;
const clean=(value:string)=>value.replace(/[\u0000-\u001f\u007f]+/gu,' ').replace(/\s+/gu,' ').trim();
const clip=(value:string)=>value.length>maxName?value.slice(0,maxName-1).trimEnd()+'…':value;
const capital=(value:string)=>value?value[0]!.toLocaleUpperCase('fr')+value.slice(1):value;
/** A readable course name from what the learner gave: file name, page address, first line or topic. */
export function suggestedCourseName(input:{kind:InputKind;fileName?:string;url?:string;text?:string;topic?:string}):string{
  if(input.kind==='file'&&input.fileName)
    return clip(capital(clean(input.fileName.replace(/\.[a-z0-9]{1,5}$/iu,'').replace(/[_-]+/gu,' '))));
  if(input.kind==='web'&&input.url){
    try{
      const url=new URL(input.url);
      const last=decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1)??'').replace(/\.[a-z0-9]{1,5}$/iu,'').replace(/[_-]+/gu,' ');
      return clip(clean(last)?capital(clean(last)):url.hostname.replace(/^www\./u,''));
    }catch{return '';}
  }
  if(input.kind==='text'&&input.text){
    const first=input.text.split(/\r?\n/u).map(clean).find(Boolean)??'';
    return clip(capital(first.replace(/^#+\s*/u,'')));
  }
  if(input.kind==='topic'&&input.topic)return clip(capital(clean(input.topic)));
  return '';
}

/* ---------- Resumable journal (one creation at a time, on this device) ---------- */

export type CreationStep='reading'|'analysis'|'course'|'plan'|'review'|'applying'|'done'|'no-plan'|'failed';
export type PlanMode='model'|'demo'|'topic-model'|'topic-demo';
export type ReviewSection={index:number;name:string;original:string;checked:boolean};
export type ReviewNotion={id:string;label:string;checked:boolean;pages:number[]};
export type ReviewChapter={key:string;blockId:string;name:string;original:string;description:string;checked:boolean;
  origin:'source'|'generated';pages:number[];sources:string[];sections:ReviewSection[]|null;notions:ReviewNotion[]};
export type ReviewModule={key:string;moduleId:string;name:string;original:string;checked:boolean;chapters:ReviewChapter[]};
export type CreationJob={
  version:1;id:string;startedAt:string;
  input:{kind:InputKind;label:string;fileKind?:FileKind;topic?:string;objective?:string};
  courseName:string;level:TargetLevel;domain:{id:string}|{newName:string};
  context:string;step:CreationStep;
  domainId?:string;courseId?:string;sourceId?:string;sourceStatus?:string;passages?:number;
  /** Set just before a create call, so a lost answer is looked up on resume instead of creating twice. */
  pending?:'domain'|'course';
  /** The name the learner chose, before any « (2) » added because the domain already had it. */
  baseName?:string;
  /** Structure before « Créer le cours », to tell what this creation added. */
  before?:string[];
  plan?:{mode:PlanMode;proposalId?:string;expiresAt?:string;title:string;warnings:string[];
    /** Topic plans are applied from the reviewed names (no server proposal). */
    topic?:{courseRevision:number;targetLevel:TargetLevel;title:string}};
  review?:ReviewModule[];
  applied?:{createdCount:number;firstSectionId?:string;sections:Array<{sectionId:string;moduleId:string;blockId:string}>;
    receipt?:{id:string;expiresAt:number};adopted:string[];failedNotions:string[]};
  error?:{title:string;detail:string};
};
const key='knowledge.course-creation';
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
const defaultStore=():Store|null=>{try{return localStorage;}catch{return null;}};
export function readCreationJob(store:Store|null=defaultStore()):CreationJob|null{
  try{
    const value=JSON.parse(store?.getItem(key)??'null') as unknown;
    if(!value||typeof value!=='object')return null;
    const job=value as Partial<CreationJob>;
    if(job.version!==1||typeof job.id!=='string'||typeof job.courseName!=='string'||typeof job.step!=='string'||!job.input||!job.domain)return null;
    return job as CreationJob;
  }catch{return null;}
}
export function saveCreationJob(job:CreationJob,store:Store|null=defaultStore()){
  try{store?.setItem(key,JSON.stringify(job));return true;}catch{return false;}
}
export function clearCreationJob(store:Store|null=defaultStore()){try{store?.removeItem(key);}catch{/* nothing kept */}}
/** The import context tags the document so a creation left during the upload finds it again instead of importing twice. */
export function creationContext(courseName:string,id:string){return 'Cours « '+courseName.slice(0,120)+' » · création '+id.slice(0,8);}

/* ---------- Review tree ---------- */

type PlanRef={sourceId:string;sourceName:string;page?:number};
type ModelModule={id:string;title:string;items:Array<{id:string;title:string;description:string;provenance:'source'|'generated';refs:PlanRef[];
  suggestedNotions?:Array<{id:string;label:string;refs:PlanRef[]}>}>};
type Outline=readonly {name:string;moduleId?:string;chapters:readonly {name:string;blockId?:string;origin:'source'|'generated';sections:readonly string[]}[]}[];
const pagesOf=(refs:readonly PlanRef[])=>[...new Set(refs.flatMap(ref=>ref.page===undefined?[]:[ref.page]))].sort((a,b)=>a-b);
const sourcesOf=(refs:readonly PlanRef[])=>[...new Set(refs.map(ref=>ref.sourceName))];

/** Everything selected by default. With an outline (AI plan), sections come from what the server will create. */
export function reviewFromPlan(modules:readonly ModelModule[],outline?:Outline):ReviewModule[]{
  return modules.map((module,moduleIndex)=>{
    const outlineModule=outline?.find(entry=>entry.moduleId===module.id)??outline?.[moduleIndex];
    return {key:'m:'+module.id,moduleId:module.id,name:module.title,original:module.title,checked:true,
      chapters:module.items.map((item,itemIndex)=>{
        const outlineChapter=outlineModule?.chapters.find(entry=>entry.blockId===item.id)??outlineModule?.chapters[itemIndex];
        return {key:'c:'+module.id+':'+item.id,blockId:item.id,name:item.title,original:item.title,description:item.description,checked:true,
          origin:item.provenance,pages:pagesOf(item.refs),sources:sourcesOf(item.refs),
          sections:outlineChapter?outlineChapter.sections.map((name,index)=>({index,name,original:name,checked:true})):null,
          notions:(item.suggestedNotions??[]).map(notion=>({id:notion.id,label:notion.label,checked:true,pages:pagesOf(notion.refs)}))};
      })};
  });
}
export function reviewFromTopic(modules:readonly {id:string;title:string;items:readonly {id:string;title:string;description:string}[]}[]):ReviewModule[]{
  return modules.map(module=>({key:'m:'+module.id,moduleId:module.id,name:module.title,original:module.title,checked:true,
    chapters:module.items.map(item=>({key:'c:'+module.id+':'+item.id,blockId:item.id,name:item.title,original:item.title,description:item.description,
      checked:true,origin:'generated' as const,pages:[],sources:[],sections:null,notions:[]}))}));
}

const named=(name:string,original:string)=>{const value=clean(name);return value&&value!==original?{name:value}:{};};
/** What the server keeps: checked items, in the reviewed order, renamed when the learner changed a name. */
export function selectionOf(review:readonly ReviewModule[]){
  return review.filter(module=>module.checked&&module.chapters.some(chapter=>chapter.checked)).map(module=>({
    moduleId:module.moduleId,...named(module.name,module.original),
    chapters:module.chapters.filter(chapter=>chapter.checked).map(chapter=>({
      blockId:chapter.blockId,...named(chapter.name,chapter.original),
      ...(chapter.sections?{sections:chapter.sections.filter(section=>section.checked).map(section=>({index:section.index,...named(section.name,section.original)}))}:{}),
    })),
  }));
}
/** Notions to add after the structure, each with the plan chapter that holds it. */
export function notionsToAdd(review:readonly ReviewModule[]){
  return review.filter(module=>module.checked).flatMap(module=>module.chapters
    .filter(chapter=>chapter.checked&&(chapter.sections===null||chapter.sections.some(section=>section.checked)))
    .flatMap(chapter=>chapter.notions.filter(notion=>notion.checked).map(notion=>({notionId:notion.id,label:notion.label,moduleId:module.moduleId,blockId:chapter.blockId}))));
}
export function reviewCounts(review:readonly ReviewModule[]){
  const modules=review.filter(module=>module.checked&&module.chapters.some(chapter=>chapter.checked));
  const chapters=modules.flatMap(module=>module.chapters.filter(chapter=>chapter.checked));
  return {modules:modules.length,chapters:chapters.length,
    sections:chapters.reduce((sum,chapter)=>sum+(chapter.sections?.filter(section=>section.checked).length??0),0),
    notions:notionsToAdd(review).length};
}
export function nameProblem(review:readonly ReviewModule[]){
  for(const module of review)if(module.checked){
    if(!clean(module.name))return 'Donne un nom à chaque module retenu.';
    for(const chapter of module.chapters)if(chapter.checked){
      if(!clean(chapter.name))return 'Donne un nom à chaque chapitre retenu.';
      if(chapter.sections?.some(section=>section.checked&&!clean(section.name)))return 'Donne un nom à chaque section retenue.';
      if(chapter.sections&&!chapter.sections.some(section=>section.checked)&&chapter.notions.some(notion=>notion.checked))
        return 'Les notions de « '+clean(chapter.name)+' » ont besoin d’une section : garde-en une, ou décoche ces notions.';
    }
  }
  return reviewCounts(review).chapters?null:'Garde au moins un chapitre pour créer le cours.';
}
export function move<T>(list:readonly T[],index:number,direction:-1|1):T[]{
  const target=index+direction;
  if(index<0||target<0||target>=list.length)return [...list];
  const copy=[...list];[copy[index],copy[target]]=[copy[target]!,copy[index]!];return copy;
}

/** No text was read because the reading tool is missing on this machine, not because the document is empty. */
export function ocrMissing(source:{prepared?:{processingLimits?:{code:string}[]}|null|undefined}){
  return Boolean(source.prepared?.processingLimits?.some(limit=>limit.code==='OCR_UNAVAILABLE'));
}
export const ocrMissingMessage='La lecture du texte dans les images n’est pas installée sur cette machine (outil Tesseract). Ton document est conservé : une fois l’outil installé, relance sa préparation.';
