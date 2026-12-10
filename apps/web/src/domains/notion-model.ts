import { domainRequest } from './domain-model.ts';

export const blockLabels={paragraph:'Paragraphe',heading:'Titre',subheading:'Sous-titre',list:'Liste',example:'Exemple',caution:'Point d’attention',quote:'Citation ou extrait'} as const;
export type BlockKind=keyof typeof blockLabels;
export type NotionBlock={kind:Exclude<BlockKind,'list'>;text:string}|{kind:'list';items:string[]};
export const sourceLabels={document:'Document',book:'Livre',web:'Page web',video:'Vidéo',audio:'Audio',excerpt:'Extrait',ai:'Contenu généré par IA'} as const;
export type SourceKind=keyof typeof sourceLabels;
export type NotionSource={kind:SourceKind;label:string;url?:string;locator?:string};
export type PracticalCase={context:string;instruction:string;criteria:string[];referenceAnswer:string;hint?:string};
type DraftPracticalCase=Omit<PracticalCase,'criteria'>&{criteria:string};
export type NotionFields={name:string;title:string;definition:string;explanation:string;example:string;caution:string;blocks:NotionBlock[];sources:NotionSource[];practicalCase?:PracticalCase|null};
export type NotionDetectionOrigin={kind:'s2-detection';mode:'mock'|'llm';sourceId:string;preparedVersion:string;candidateKey:string;blockIds:string[];partId?:string};
export type Notion=NotionFields&{detectionOrigin?:NotionDetectionOrigin;planOrigin?:{kind:'s3-model-plan';refs:readonly {sourceId:string;blockId:string;preparedVersion:string}[]};id:string;sectionId:string;revision:number;createdAt:string;updatedAt:string};
export type DraftBlock={key:string;kind:BlockKind;value:string};
export type DraftSource={key:string;kind:SourceKind;label:string;url:string;locator:string};
export type NotionDraft=Omit<NotionFields,'blocks'|'sources'|'practicalCase'>&{blocks:DraftBlock[];sources:DraftSource[];practicalCase?:DraftPracticalCase|null};

export const notionCaps={name:160,title:160,definition:4000,explanation:12000,example:4000,caution:4000} as const;
export type NotionTextKey=keyof typeof notionCaps;
export const clean=(value:string)=>value.trim().normalize('NFC');
const textKeys=Object.keys(notionCaps) as NotionTextKey[];
const markers=[...textKeys,'blocks','sources'] as const;
export const practicalCaseCaps={context:3000,instruction:1000,criteria:1805,referenceAnswer:6000,hint:500} as const;
export const blankPracticalCase=():DraftPracticalCase=>({context:'',instruction:'',criteria:'',referenceAnswer:''});
const asDraftCase=(value:PracticalCase|undefined|null)=>value?{...value,criteria:value.criteria.join('\n')}:null;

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
  return {name,title,definition,explanation,example,caution,practicalCase:asDraftCase(notion.practicalCase),
    blocks:notion.blocks.map(block=>({key:crypto.randomUUID(),kind:block.kind,value:block.kind==='list'?block.items.join('\n'):block.text})),
    sources:notion.sources.map(source=>({...source,key:crypto.randomUUID(),url:source.url??'',locator:source.locator??''})),
  };
}

export function notionChanges(base:NotionFields,values:NotionFields):Partial<NotionFields>{
  const patch:Partial<NotionFields>={};
  for(const key of markers)if(JSON.stringify(base[key])!==JSON.stringify(values[key]))Object.assign(patch,{[key]:values[key]});
  if(JSON.stringify(base.practicalCase??null)!==JSON.stringify(values.practicalCase??null))
    patch.practicalCase=values.practicalCase??null;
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
  let practicalCase:PracticalCase|null=null;
  if(draft.practicalCase){
    const value=draft.practicalCase;
    const context=clean(value.context),instruction=clean(value.instruction),referenceAnswer=clean(value.referenceAnswer);
    const hint=clean(value.hint??'');
    const criteria=value.criteria.split(/\r?\n/u).map(clean).filter(Boolean);
    const compare=(text:string)=>text.toLocaleLowerCase('fr');
    const invalidText=(text:string,max:number)=>!text||text.length>max||/[\uD800-\uDFFF]/u.test(text)||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text);
    const criteriaKeys=criteria.map(criterion=>compare(criterion).replace(/\s+/gu,' '));
    if(invalidText(context,practicalCaseCaps.context)||invalidText(instruction,practicalCaseCaps.instruction)||
      invalidText(referenceAnswer,practicalCaseCaps.referenceAnswer)||!criteria.length||criteria.length>6||
      criteria.some(criterion=>invalidText(criterion,300))||new Set(criteriaKeys).size!==criteria.length){
      issues.practicalCase='Renseigne tous les champs et 1 à 6 critères distincts (un par ligne, 300 caractères maximum).';
    }else if(hint&&invalidText(hint,practicalCaseCaps.hint)){
      issues.practicalCase='Les indices doivent faire 500 caractères maximum au total.';
    }else{
      const visible=compare([context,instruction,...criteria,hint].join('\n'));
      const fragments=[referenceAnswer,...referenceAnswer.split(/\r?\n/u).map(clean).filter(line=>line.length>=12)];
      if(fragments.some(fragment=>visible.includes(compare(fragment))))issues.practicalCase='Garde le corrigé séparé du contexte, de la consigne, des critères et de l’indice.';
      else practicalCase={context,instruction,criteria,referenceAnswer,...(hint?{hint}:{})};
    }
  }
  return {values:{...text,blocks,sources,practicalCase},issues};
}

const path=(domain:string,course:string,section:string)=>
  '/api/domains/'+encodeURIComponent(domain)+'/courses/'+encodeURIComponent(course)+'/sections/'+encodeURIComponent(section)+'/notions';
export type NotionScope={domainId:string;courseId:string;sectionId:string};
export const notionCreatedEvent='knowledge:notion-created';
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
  if(value.practicalCase!==undefined&&value.practicalCase!==null&&
    (!object(value.practicalCase)||!Object.entries(practicalCaseCaps).every(([key,max])=>{
      const field=(value.practicalCase as Record<string,unknown>)[key];
      return (key==='hint'&&field===undefined)||string(field,max);
    })))
    return false;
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
  if(value.practicalCase!==undefined&&value.practicalCase!==null){
    const exercise=value.practicalCase;
    if(!object(exercise)||!string(exercise.context,practicalCaseCaps.context)||!string(exercise.instruction,practicalCaseCaps.instruction)||
      !string(exercise.referenceAnswer,practicalCaseCaps.referenceAnswer)||
      (exercise.hint!==undefined&&!string(exercise.hint,practicalCaseCaps.hint))||!Array.isArray(exercise.criteria)||
      exercise.criteria.length<1||exercise.criteria.length>6||!exercise.criteria.every(item=>string(item,300)))return false;
  }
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
    return {baseline:{...notion,...fields,practicalCase:baseline.practicalCase??null,revision},draft:value.draft};
  }catch{return null;}
}

export function hasLocalNotionDraft(baseline:NotionFields,draft:NotionDraft):boolean {
  return textKeys.some(key=>baseline[key]!==draft[key])||
    JSON.stringify(asDraftCase(baseline.practicalCase))!==JSON.stringify(draft.practicalCase??null)||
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

export type NotionMoveResult={notion:Notion;fromSectionId:string;rebound:{links:number;attachments:number;notes:number;reading?:number}};
/**
 * E1-US07: moves a notion to another section, possibly of another course (destinationCourseId) or domain
 * (destinationDomainId too); the server keeps the ID, content, tags, links, attachments, note and reading mark.
 */
export async function moveNotion(scope:NotionScope,id:string,command:{destinationId:string;expectedRevision:number;name?:string;
  destinationCourseId?:string;destinationDomainId?:string},signal:AbortSignal){
  return await domainRequest<NotionMoveResult>(endpoint(scope)+'/'+encodeURIComponent(id)+'/move',signal,'POST',{...command,confirm:true});
}

export type NotionDeleteResult={deleted:{kind:'notion';id:string;name:string;domainId:string;courseId:string;sectionId:string}};
export const notionDeletedEvent='knowledge:notion-deleted';
/** E1-US08: sent only after an explicit confirmation, with the revision shown to the user. */
export async function deleteNotion(scope:NotionScope,id:string,expectedRevision:number,signal:AbortSignal){
  const result=await domainRequest<NotionDeleteResult>(endpoint(scope)+'/'+encodeURIComponent(id),signal,'DELETE',{expectedRevision,confirm:true});
  // A local editor draft of a deleted notion has nowhere to go.
  try{sessionStorage.removeItem(draftKey(scope,id));}catch{/* storage unavailable: nothing to clean */}
  return result;
}

/** What happened to a stored editor draft when its notion moved (see relocateNotionDraft). */
export type DraftRelocation='none'|'rebased'|'conflict'|'copied'|'kept';

/**
 * Carries an unsaved local editor draft to the notion's new section so it is still offered after a move.
 *
 * With the confirmed server result, the returned revision and name become the draft baseline only when the draft
 * was based on exactly the revision the move was checked against (so the move is the only server change since)
 * and the move did not rename a name the user also edited differently. An unedited name follows the move. In every
 * other case the old baseline is kept, so the editor still reports the conflict instead of treating another server
 * edit, or a rename, as already seen.
 *
 * Without a result (uncertain outcome) the draft is copied, unchanged apart from its section, and the source copy is
 * kept too, since the notion may be at either place. A different draft already stored at the destination is never
 * overwritten: both are then left as they are.
 */
export function relocateNotionDraft(from:NotionScope,to:NotionScope,id:string,
  result?:{notion:Notion;expectedRevision:number}):DraftRelocation{
  try{
    const raw=sessionStorage.getItem(draftKey(from,id));
    if(!raw)return 'none';
    const value:unknown=JSON.parse(raw);
    if(!object(value)||!object(value.baseline)||!object(value.draft)||value.baseline.sectionId!==from.sectionId||value.baseline.id!==id){
      if(result)sessionStorage.removeItem(draftKey(from,id));
      return 'none';
    }
    const base=value.baseline,draft=value.draft,copy={...value,baseline:{...base,sectionId:to.sectionId}};
    let next:Record<string,unknown>=copy,outcome:DraftRelocation=result?'conflict':'copied';
    if(result){
      const moved=result.notion,renamed=moved.name!==base.name,nameEdited=draft.name!==base.name;
      const onlyTheMove=base.revision===result.expectedRevision&&moved.revision===result.expectedRevision+1&&
        moved.id===id&&moved.sectionId===to.sectionId&&moved.createdAt===base.createdAt&&
        markers.every(key=>key==='name'||JSON.stringify(base[key])===JSON.stringify(moved[key]))&&JSON.stringify(base.practicalCase??null)===JSON.stringify(moved.practicalCase??null);
      if(onlyTheMove&&(!renamed||!nameEdited||clean(String(draft.name))===moved.name)){
        next={draft:nameEdited?draft:{...draft,name:moved.name},
          baseline:{...base,sectionId:moved.sectionId,name:moved.name,revision:moved.revision,updatedAt:moved.updatedAt}};
        outcome='rebased';
      }
    }
    const target=draftKey(to,id),existing=sessionStorage.getItem(target),serialized=JSON.stringify(next);
    // Only a draft identical to the uncertain copy of this one may be replaced at the destination.
    if(existing!==null&&existing!==serialized&&existing!==JSON.stringify(copy))return 'kept';
    if(serialized.length>maxStoredDraft)return 'kept';
    sessionStorage.setItem(target,serialized);
    if(result)sessionStorage.removeItem(draftKey(from,id));
    return outcome;
  }catch{return 'none';/* session storage unavailable: nothing to carry */}
}

/** Shared changes must be reconciled explicitly, not overwritten by rebasing. */
export function notionConflictFields(base:NotionFields,mine:NotionFields,remote:NotionFields){
  const localChanges=notionChanges(base,mine),remoteChanges=notionChanges(base,remote),difference=notionChanges(remote,mine);
  return [...markers,'practicalCase' as const].filter(key=>Object.hasOwn(localChanges,key)&&Object.hasOwn(remoteChanges,key)&&Object.hasOwn(difference,key));
}
