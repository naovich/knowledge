import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError} from './domain-model';
import {getNotion,listNotions,moveNotion,notionNameError,relocateNotionDraft,type Notion,type NotionMoveResult,type NotionScope} from './notion-model';
import {readStructureSnapshot,type StructureNode} from './structure-model';

const key=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('fr');
const explain=(error:unknown)=>error instanceof Error?error.message:'Impossible de vérifier le déplacement.';
/** "Module › Chapitre › Section" so homonymous sections in different chapters stay distinguishable. */
function sectionPath(nodes:StructureNode[],section:StructureNode){
  const names=[section.name];
  for(let parent=nodes.find(node=>node.id===section.parentId);parent;parent=nodes.find(node=>node.id===parent!.parentId))names.unshift(parent.name);
  return names.join(' › ');
}
export const notionMovedEvent='knowledge:notion-moved';
export type NotionMovedDetail={from:string;to:string;notionId:string;name:string;uncertain?:boolean};
const announce=(detail:NotionMovedDetail)=>window.dispatchEvent(new CustomEvent(notionMovedEvent,{detail}));

/** Refusals proven by the server to have changed nothing (see the move endpoint in the OpenAPI contract). */
const refusals=new Set(['INVALID_NOTION_MOVE','NOTION_NAME_REQUIRED','INVALID_NOTION_DESTINATION','NOTION_MOVE_CHANGED',
  'NOTION_MOVE_DUPLICATE','NOTION_NOT_FOUND','SECTION_NOT_FOUND','COURSE_NOT_FOUND','JSON_REQUIRED','NOTION_MOVE_TOO_LARGE','ORIGIN_DENIED']);
/** Refusals after which the checked notion or destinations are outdated and must be read again before confirming. */
const outdated=new Set(['NOTION_MOVE_CHANGED','NOTION_NOT_FOUND','SECTION_NOT_FOUND','INVALID_NOTION_DESTINATION','COURSE_NOT_FOUND']);

/**
 * E1-US07: move a notion to another section of the same course (same flow as chapters and sections).
 * The notion is read again from the server with the destinations, and only that fresh revision and name are sent:
 * the `notion` prop may be stale (another tab, an editor save not yet reflected in the list).
 */
export function MoveNotion({scope,courseName,notion,disabled,onMoved,onRefreshed}:{
  scope:NotionScope;courseName:string;notion:Notion;disabled:boolean;
  onMoved:(result:NotionMoveResult,destination:string)=>void;onRefreshed?:(notion:Notion)=>void;
}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [sections,setSections]=useState<{node:StructureNode;path:string}[]|null>(null),[destinationId,setDestination]=useState('');
  const [taken,setTaken]=useState<string[]|null>(null),[name,setName]=useState(notion.name);
  /** The notion as just read from the server; null until (re)loaded, and again after an outdated or uncertain answer. */
  const [current,setCurrent]=useState<Notion|null>(null);
  /** Set after a move whose outcome is unknown: the notion may be at either section. */
  const [uncertain,setUncertain]=useState<{to:string;path:string}|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const destination=sections?.find(item=>item.node.id===destinationId);
  const duplicate=!!taken&&taken.includes(key(name));
  const destinationPath=destination?courseName+' › '+destination.path:'';
  const label=current?.name??notion.name;

  async function run<T>(work:(signal:AbortSignal)=>Promise<T>,done:(value:T)=>void,failed?:(cause:unknown)=>void){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{const value=await work(c.signal);if(!c.signal.aborted)done(value);}
    catch(cause){if(!c.signal.aborted){setError(explain(cause));failed?.(cause);}}
    finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  function load(){
    setOpen(true);setSections(null);setDestination('');setTaken(null);setCurrent(null);setUncertain(null);
    void run(async signal=>{
      const [snapshot,fresh]=await Promise.all([readStructureSnapshot(scope.domainId,scope.courseId,signal),getNotion(scope,notion.id,signal)]);
      return {snapshot,fresh};
    },({snapshot,fresh})=>{
      setCurrent(fresh);setName(fresh.name);onRefreshed?.(fresh);
      setSections(snapshot.nodes.filter(node=>node.kind==='section'&&node.id!==scope.sectionId)
        .map(node=>({node,path:sectionPath(snapshot.nodes,node)})));
    });
  }
  function choose(next:string){
    setDestination(next);setTaken(null);
    if(next)void run(signal=>listNotions({...scope,sectionId:next},signal),list=>setTaken(list.map(item=>key(item.name))));
  }
  function reloadSections(){
    if(uncertain)announce({from:scope.sectionId,to:uncertain.to,notionId:notion.id,name:label,uncertain:true});
  }
  function confirm(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||busy||!current||uncertain||!destination||!taken||duplicate||notionNameError(name))return;
    const checked=current,target={...scope,sectionId:destination.node.id},path=destinationPath,trimmed=name.trim();
    void run(signal=>moveNotion(scope,checked.id,{destinationId:target.sectionId,expectedRevision:checked.revision,
      ...(trimmed!==checked.name?{name:trimmed}:{})},signal),result=>{
      relocateNotionDraft(scope,target,checked.id,{notion:result.notion,expectedRevision:checked.revision});
      setOpen(false);setCurrent(null);
      announce({from:scope.sectionId,to:target.sectionId,notionId:checked.id,name:result.notion.name});
      onMoved(result,path);
    },cause=>{
      if(cause instanceof DomainApiError&&refusals.has(cause.code)){
        // Nothing changed on the server. An outdated check must be redone before a new confirmation.
        if(outdated.has(cause.code)){setCurrent(null);setSections(null);setDestination('');setTaken(null);}
        return;
      }
      // Unknown outcome (unfinished move, server error, connection lost): the notion may be at either place. Keep the
      // local draft offered at both, refresh both lists and do not offer to replay this request.
      relocateNotionDraft(scope,target,checked.id);
      setUncertain({to:target.sectionId,path});setCurrent(null);setSections(null);setDestination('');setTaken(null);
      announce({from:scope.sectionId,to:target.sectionId,notionId:checked.id,name:checked.name,uncertain:true});
    });
  }

  if(!open)return <button type="button" disabled={disabled} onClick={load} aria-label={'Déplacer la notion : '+notion.name}>Déplacer dans le cours</button>;
  return <form className="domains-form" aria-label={'Déplacer la notion '+notion.name} onSubmit={confirm} noValidate>
    <p>La notion garde son identifiant, son contenu, ses tags, ses liens, ses sources rattachées et ta note personnelle.</p>
    {busy&&!sections&&<p role="status">Vérification de la notion et des destinations…</p>}
    {uncertain?<div className="domains-conflict" role="alert">
      <p>Le déplacement vers {uncertain.path} n’a pas pu être confirmé : la notion peut se trouver dans l’une ou l’autre section.</p>
      <p>Rien n’est perdu : un éventuel brouillon de l’éditeur reste proposé aux deux emplacements. Recharge les sections concernées avant toute nouvelle tentative.</p>
      {error&&<p>{error}</p>}
    </div>:error&&<p role="alert" className="domains-error">{error}</p>}
    {!uncertain&&sections&&!sections.length&&<p>Aucune autre section dans ce cours.</p>}
    {!uncertain&&current&&sections&&sections.length>0&&<>
      <label htmlFor={id+'-destination'}>Nouvel emplacement</label>
      <select id={id+'-destination'} value={destinationId} disabled={disabled||busy} onChange={event=>choose(event.currentTarget.value)}>
        <option value="">Choisir une section du cours…</option>
        {sections.map(item=><option key={item.node.id} value={item.node.id}>{item.path} · {item.node.id.slice(0,8)}</option>)}
      </select>
      {destination&&<>
        <p>Nouvel emplacement : {destinationPath}.</p>
        <label htmlFor={id+'-name'}>Nom à destination</label>
        <input id={id+'-name'} value={name} maxLength={160} disabled={disabled||busy} onChange={event=>setName(event.currentTarget.value)}/>
        {duplicate&&<p role="alert" className="domains-error">Une notion porte déjà ce nom dans cette section. Choisis un nom distinct.</p>}
        {notionNameError(name)&&<p role="alert" className="domains-error">{notionNameError(name)}</p>}
        <button type="submit" disabled={disabled||busy||!taken||duplicate||!!notionNameError(name)}>Confirmer le déplacement</button>
      </>}
    </>}
    {uncertain&&<button type="button" disabled={busy} onClick={reloadSections}>Recharger les sections concernées</button>}
    {(error||uncertain)&&<button type="button" disabled={busy} onClick={load}>Revérifier la notion et les destinations</button>}
    <button type="button" disabled={busy} onClick={()=>{setOpen(false);setUncertain(null);setCurrent(null);}}>Annuler le déplacement</button>
  </form>;
}
