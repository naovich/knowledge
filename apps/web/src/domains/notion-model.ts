import { domainRequest } from './domain-model.ts';

export const blockLabels={paragraph:'Paragraphe',heading:'Titre',subheading:'Sous-titre',list:'Liste',example:'Exemple',caution:'Point d’attention',quote:'Citation ou extrait'} as const;
export type BlockKind=keyof typeof blockLabels;
export type NotionBlock={kind:Exclude<BlockKind,'list'>;text:string}|{kind:'list';items:string[]};
export const sourceLabels={document:'Document',book:'Livre',web:'Page web',video:'Vidéo',audio:'Audio',excerpt:'Extrait',ai:'Contenu généré par IA'} as const;
export type SourceKind=keyof typeof sourceLabels;
export type NotionSource={kind:SourceKind;label:string;url?:string;locator?:string};
export type NotionFields={name:string;title:string;definition:string;explanation:string;example:string;caution:string;blocks:NotionBlock[];sources:NotionSource[]};
export type Notion=NotionFields&{id:string;sectionId:string;revision:number;createdAt:string;updatedAt:string};
export type DraftBlock={key:string;kind:BlockKind;value:string};
export type DraftSource={key:string;kind:SourceKind;label:string;url:string;locator:string};
export type NotionDraft=Omit<NotionFields,'blocks'|'sources'>&{blocks:DraftBlock[];sources:DraftSource[]};

export const notionCaps={name:160,title:160,definition:4000,explanation:12000,example:4000,caution:4000} as const;
export type NotionTextKey=keyof typeof notionCaps;
export const clean=(value:string)=>value.trim().normalize('NFC');
const textKeys=Object.keys(notionCaps) as NotionTextKey[];
const markers=[...textKeys,'blocks','sources'] as const;

export function safeSourceUrl(input:string){
  const value=clean(input);
  try{
    if(!/^https?:\/\//i.test(value)||value.length>2048)return null;
    const url=new URL(value);
    return (url.protocol==='http:'||url.protocol==='https:')&&!url.username&&!url.password&&url.href.length<=2048?url.href:null;
  }catch{return null;}
}

export function asDraft(notion:NotionFields):NotionDraft{
  const {name,title,definition,explanation,example,caution}=notion;
  return {name,title,definition,explanation,example,caution,
    blocks:notion.blocks.map(block=>({key:crypto.randomUUID(),kind:block.kind,value:block.kind==='list'?block.items.join('\n'):block.text})),
    sources:notion.sources.map(source=>({...source,key:crypto.randomUUID(),url:source.url??'',locator:source.locator??''})),
  };
}

export function notionChanges(base:NotionFields,values:NotionFields):Partial<NotionFields>{
  const patch:Partial<NotionFields>={};
  for(const key of markers)if(JSON.stringify(base[key])!==JSON.stringify(values[key]))Object.assign(patch,{[key]:values[key]});
  return patch;
}

export function shift<T>(list:T[],index:number,direction:-1|1){
  const other=index+direction;
  if(index<0||index>=list.length||other<0||other>=list.length)return list;
  const next=[...list];
  [next[index],next[other]]=[next[other],next[index]];
  return next;
}

export function notionNameError(value:string){
  const name=clean(value);
  if(!name)return 'Renseigne un nom pour la notion.';
  if(name.length>160||/[\r\n\t]/u.test(name))return 'Le nom doit tenir sur une ligne de 160 caractères maximum.';
  return '';
}

export function normalizeNotion(draft:NotionDraft):{values:NotionFields;issues:Record<string,string>}{
  const issues:Record<string,string>={};
  const text=Object.fromEntries(textKeys.map(key=>[key,clean(draft[key])])) as Record<NotionTextKey,string>;
  if(notionNameError(text.name))issues.name=notionNameError(text.name);
  for(const key of textKeys.filter(key=>key!=='name'))if(text[key].length>notionCaps[key])issues[key]='Cette zone dépasse la taille maximale.';
  const blocks:NotionBlock[]=draft.blocks.flatMap<NotionBlock>(block=>{
    const value=clean(block.value);
    if(!value)return []; // an empty freshly inserted block is a local draft
    if(block.kind==='list'){
      const items=value.split(/\r?\n/u).map(clean).filter(Boolean);
      if(items.length>40||items.some(item=>item.length>1000))issues[block.key]='Une liste accepte jusqu’à 40 lignes, 1 000 caractères par ligne.';
      return [{kind:'list',items}];
    }
    if(value.length>4000)issues[block.key]='Un bloc peut contenir jusqu’à 4 000 caractères.';
    return [{kind:block.kind,text:value}];
  });
  const sources:NotionSource[]=draft.sources.flatMap(source=>{
    const label=clean(source.label),url=clean(source.url),locator=clean(source.locator);
    if(label.length===0&&url.length===0&&locator.length===0)return [];
    if(!label)issues[source.key]='Renseigne le nom de la source.';
    else if(url&&!safeSourceUrl(url))issues[source.key]='Saisis une URL HTTP ou HTTPS valide, sans identifiants.';
    else if(label.length>160||locator.length>500)issues[source.key]='Le nom ou le repère de la source est trop long.';
    const href=url?safeSourceUrl(url):null;
    return [{kind:source.kind,label,...(href?{url:href}:{}),...(locator?{locator}:{})}];
  });
  return {values:{...text,blocks,sources},issues};
}

const path=(domain:string,course:string,section:string)=>
  '/api/domains/'+encodeURIComponent(domain)+'/courses/'+encodeURIComponent(course)+'/sections/'+encodeURIComponent(section)+'/notions';
export type NotionScope={domainId:string;courseId:string;sectionId:string};
const endpoint=({domainId,courseId,sectionId}:NotionScope)=>path(domainId,courseId,sectionId);

export async function listNotions(scope:NotionScope,signal:AbortSignal){
  return (await domainRequest<{notions:Notion[]}>(endpoint(scope),signal)).notions;
}
export async function createNotion(scope:NotionScope,name:string,signal:AbortSignal){
  return (await domainRequest<{notion:Notion}>(endpoint(scope),signal,'POST',{name:clean(name)})).notion;
}
export async function getNotion(scope:NotionScope,id:string,signal:AbortSignal){
  return (await domainRequest<{notion:Notion}>(endpoint(scope)+'/'+encodeURIComponent(id),signal)).notion;
}
export async function saveNotion(scope:NotionScope,id:string,patch:Partial<NotionFields>,expectedRevision:number,signal:AbortSignal){
  return (await domainRequest<{notion:Notion}>(endpoint(scope)+'/'+encodeURIComponent(id),signal,'PATCH',{...patch,expectedRevision})).notion;
}

type NotionEditDraft={baseline:Notion;draft:NotionDraft};
const maxStoredDraft=2*1024*1024;
const draftKey=(scope:NotionScope,id:string)=>'knowledge:notion-draft:v1:'+endpoint(scope)+'/'+encodeURIComponent(id);
const object=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const string=(value:unknown,max:number):value is string=>typeof value==='string'&&value.length<=max;
const known=(value:unknown,choices:object):value is string=>typeof value==='string'&&Object.hasOwn(choices,value);
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);

function validLocal(value:unknown):value is NotionDraft {
  if(!object(value)||!textKeys.every(key=>string(value[key],notionCaps[key]))||
    !Array.isArray(value.blocks)||value.blocks.length>100||!Array.isArray(value.sources)||value.sources.length>30)return false;
  const keys=new Set<string>();
  const rowKey=(key:unknown)=>{
    if(!validKey(key)||keys.has(key))return false;
    keys.add(key);return true;
  };
  return value.blocks.every(row=>object(row)&&rowKey(row.key)&&known(row.kind,blockLabels)&&
    string(row.value,row.kind==='list'?40039:4000))&&value.sources.every(row=>object(row)&&rowKey(row.key)&&
    known(row.kind,sourceLabels)&&string(row.label,160)&&string(row.url,2048)&&string(row.locator,500));
}
function validBaseline(value:unknown):value is NotionFields {
  if(!object(value)||!textKeys.every(key=>string(value[key],notionCaps[key]))||
    !Array.isArray(value.blocks)||value.blocks.length>100||!Array.isArray(value.sources)||value.sources.length>30)return false;
  return value.blocks.every(row=>object(row)&&known(row.kind,blockLabels)&&(row.kind==='list'
    ?Array.isArray(row.items)&&row.items.length<=40&&row.items.every(item=>string(item,1000)):string(row.text,4000)))&&
    value.sources.every(row=>object(row)&&known(row.kind,sourceLabels)&&string(row.label,160)&&
      (row.url===undefined||string(row.url,2048))&&(row.locator===undefined||string(row.locator,500)));
}

export function readNotionDraft(scope:NotionScope,notion:Notion):NotionEditDraft|null {
  try{
    const raw=sessionStorage.getItem(draftKey(scope,notion.id));
    if(!raw||raw.length>maxStoredDraft)return null;
    const value:unknown=JSON.parse(raw);
    if(!object(value)||!validLocal(value.draft)||!object(value.baseline))return null;
    const baseline=value.baseline,revision=baseline.revision;
    if(baseline.id!==notion.id||baseline.sectionId!==scope.sectionId||baseline.createdAt!==notion.createdAt||
      typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||
      revision>notion.revision||!validBaseline(baseline))return null;
    const fields=Object.fromEntries(markers.map(key=>[key,baseline[key]]));
    return {baseline:{...notion,...fields,revision},draft:value.draft};
  }catch{return null;}
}

export function hasLocalNotionDraft(baseline:NotionFields,draft:NotionDraft):boolean {
  return textKeys.some(key=>baseline[key]!==draft[key])||
    JSON.stringify(baseline.blocks.map(block=>[block.kind,block.kind==='list'?block.items.join('\n'):block.text]))!==
      JSON.stringify(draft.blocks.map(block=>[block.kind,block.value]))||
    JSON.stringify(baseline.sources.map(source=>[source.kind,source.label,source.url??'',source.locator??'']))!==
      JSON.stringify(draft.sources.map(source=>[source.kind,source.label,source.url,source.locator]));
}

export function storeNotionDraft(scope:NotionScope,baseline:Notion,draft:NotionDraft):boolean {
  try{
    const key=draftKey(scope,baseline.id);
    if(!hasLocalNotionDraft(baseline,draft)){sessionStorage.removeItem(key);return true;}
    const raw=JSON.stringify({baseline,draft});
    if(raw.length>maxStoredDraft)return false;
    sessionStorage.setItem(key,raw);return true;
  }catch{return false;}
}

/** Shared changes must be reconciled explicitly, not overwritten by rebasing. */
export function notionConflictFields(base:NotionFields,mine:NotionFields,remote:NotionFields){
  const localChanges=notionChanges(base,mine),remoteChanges=notionChanges(base,remote),difference=notionChanges(remote,mine);
  return markers.filter(key=>Object.hasOwn(localChanges,key)&&Object.hasOwn(remoteChanges,key)&&Object.hasOwn(difference,key));
}
