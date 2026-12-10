import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {listCourses} from './course-model';
import {DomainApiError,listDomains} from './domain-model';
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

/** A course the notion can move to, named "Domaine › Cours" so homonymous courses stay distinguishable. */
type CourseChoice={key:string;domainId:string;courseId:string;label:string;name:string};
const courseKey=(domainId:string,courseId:string)=>domainId+'/'+courseId;

/** Refusals proven by the server to have changed nothing (see the move endpoint in the OpenAPI contract). */
const refusals=new Set(['INVALID_NOTION_MOVE','NOTION_NAME_REQUIRED','INVALID_NOTION_DESTINATION','NOTION_MOVE_CHANGED',
  'NOTION_MOVE_DUPLICATE','NOTION_MOVE_TAG_SCOPE','NOTION_NOT_FOUND','SECTION_NOT_FOUND','COURSE_NOT_FOUND','JSON_REQUIRED','NOTION_MOVE_TOO_LARGE','ORIGIN_DENIED']);
/** Refusals after which the checked notion or destinations are outdated and must be read again before confirming. */
const outdated=new Set(['NOTION_MOVE_CHANGED','NOTION_NOT_FOUND','SECTION_NOT_FOUND','INVALID_NOTION_DESTINATION','COURSE_NOT_FOUND']);

/**
 * E1-US07: move a notion to another section of its course, or of another course or domain (same flow as chapters
 * and sections). The current course is preselected; choosing another course loads its sections.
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
  const here=courseKey(scope.domainId,scope.courseId);
  const [courses,setCourses]=useState<CourseChoice[]|null>(null),[courseChoice,setCourseChoice]=useState(here);
  const [taken,setTaken]=useState<string[]|null>(null),[name,setName]=useState(notion.name);
  /** The notion as just read from the server; null until (re)loaded, and again after an outdated or uncertain answer. */
  const [current,setCurrent]=useState<Notion|null>(null);
  /** Set after a move whose outcome is unknown: the notion may be at either section. */
  const [uncertain,setUncertain]=useState<{to:string;path:string}|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const destination=sections?.find(item=>item.node.id===destinationId);
  const duplicate=!!taken&&taken.includes(key(name));
  const chosen=courses?.find(item=>item.key===courseChoice);
  const elsewhere=courseChoice!==here;
  const destinationPath=destination?(elsewhere&&chosen?chosen.label:courseName)+' › '+destination.path:'';
  const place=(sectionId:string):NotionScope=>chosen&&elsewhere?{domainId:chosen.domainId,courseId:chosen.courseId,sectionId}:{...scope,sectionId};
  const label=current?.name??notion.name;

  async function run<T>(work:(signal:AbortSignal)=>Promise<T>,done:(value:T)=>void,failed?:(cause:unknown)=>void){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{const value=await work(c.signal);if(!c.signal.aborted)done(value);}
    catch(cause){if(!c.signal.aborted){setError(explain(cause));failed?.(cause);}}
    finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  /** Sections of a course, without the notion's own section. */
  function sectionsOf(nodes:StructureNode[],sameCourse:boolean){
    return nodes.filter(node=>node.kind==='section'&&!(sameCourse&&node.id===scope.sectionId))
      .map(node=>({node,path:sectionPath(nodes,node)}));
  }
  /** Other courses are optional: if they cannot be listed, the move inside the course stays available. */
  async function courseChoices(signal:AbortSignal):Promise<CourseChoice[]>{
    try{
      const domains=await listDomains(signal);
      const lists=await Promise.all(domains.map(async domain=>(await listCourses(domain.id,signal)).map(course=>({
        key:courseKey(domain.id,course.id),domainId:domain.id,courseId:course.id,name:course.name,label:domain.name+' › '+course.name}))));
      return lists.flat();
    }catch(cause){
      if(signal.aborted)throw cause;
      return [];
    }
  }
  function load(){
    setOpen(true);setSections(null);setDestination('');setTaken(null);setCurrent(null);setUncertain(null);setCourseChoice(here);
    void run(async signal=>{
      const [snapshot,fresh,choices]=await Promise.all([readStructureSnapshot(scope.domainId,scope.courseId,signal),getNotion(scope,notion.id,signal),
        courseChoices(signal)]);
      return {snapshot,fresh,choices};
    },({snapshot,fresh,choices})=>{
      setCurrent(fresh);setName(fresh.name);onRefreshed?.(fresh);
      setCourses(choices.some(item=>item.key===here)?choices:[]);
      setSections(sectionsOf(snapshot.nodes,true));
    });
  }
  function chooseCourse(next:string){
    const target=courses?.find(item=>item.key===next);
    if(!target)return;
    setCourseChoice(next);setDestination('');setTaken(null);setSections(null);
    void run(signal=>readStructureSnapshot(target.domainId,target.courseId,signal),
      snapshot=>setSections(sectionsOf(snapshot.nodes,next===here)));
  }
  function choose(next:string){
    setDestination(next);setTaken(null);
    if(next)void run(signal=>listNotions(place(next),signal),list=>setTaken(list.map(item=>key(item.name))));
  }
  function reloadSections(){
    if(uncertain)announce({from:scope.sectionId,to:uncertain.to,notionId:notion.id,name:label,uncertain:true});
  }
  function confirm(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||busy||!current||uncertain||!destination||!taken||duplicate||notionNameError(name))return;
    const checked=current,target=place(destination.node.id),path=destinationPath,trimmed=name.trim();
    const across=target.domainId!==scope.domainId?{destinationCourseId:target.courseId,destinationDomainId:target.domainId}:
      target.courseId!==scope.courseId?{destinationCourseId:target.courseId}:{};
    void run(signal=>moveNotion(scope,checked.id,{destinationId:target.sectionId,expectedRevision:checked.revision,...across,
      ...(trimmed!==checked.name?{name:trimmed}:{})},signal),result=>{
      relocateNotionDraft(scope,target,checked.id,{notion:result.notion,expectedRevision:checked.revision});
      setOpen(false);setCurrent(null);
      announce({from:scope.sectionId,to:target.sectionId,notionId:checked.id,name:result.notion.name});
      onMoved(result,path);
    },cause=>{
      if(cause instanceof DomainApiError&&refusals.has(cause.code)){
        // Nothing changed on the server. An outdated check must be redone before a new confirmation.
        if(outdated.has(cause.code)){setCurrent(null);setSections(null);setDestination('');setTaken(null);setCourseChoice(here);}
        return;
      }
      // Unknown outcome (unfinished move, server error, connection lost): the notion may be at either place. Keep the
      // local draft offered at both, refresh both lists and do not offer to replay this request.
      relocateNotionDraft(scope,target,checked.id);
      setUncertain({to:target.sectionId,path});setCurrent(null);setSections(null);setDestination('');setTaken(null);setCourseChoice(here);
      announce({from:scope.sectionId,to:target.sectionId,notionId:checked.id,name:checked.name,uncertain:true});
    });
  }

  if(!open)return <button type="button" disabled={disabled} onClick={load} aria-label={'Déplacer la notion : '+notion.name}>Déplacer la notion</button>;
  return <form className="domains-form" aria-label={'Déplacer la notion '+notion.name} onSubmit={confirm} noValidate>
    <p>La notion garde son identifiant, son contenu, ses tags, ses liens, ses sources rattachées, ta note personnelle et son historique de révision.</p>
    {busy&&!sections&&<p role="status">Vérification de la notion et des destinations…</p>}
    {!uncertain&&current&&courses&&courses.length>1&&<>
      <label htmlFor={id+'-course'}>Cours de destination</label>
      <select id={id+'-course'} value={courseChoice} disabled={disabled||busy} onChange={event=>chooseCourse(event.currentTarget.value)}>
        {courses.map(item=><option key={item.key} value={item.key}>{item.key===here?item.label+' (cours actuel)':item.label}</option>)}
      </select>
      {elsewhere&&<p>Vers un autre cours, un tag propre à l’ancien cours (ou à l’ancien domaine) doit d’abord être retiré, et un report manuel de révision n’est pas repris.</p>}
    </>}
    {uncertain?<div className="domains-conflict" role="alert">
      <p>Le déplacement vers {uncertain.path} n’a pas pu être confirmé : la notion peut se trouver dans l’une ou l’autre section.</p>
      <p>Rien n’est perdu : un éventuel brouillon de l’éditeur reste proposé aux deux emplacements. Recharge les sections concernées avant toute nouvelle tentative.</p>
      {error&&<p>{error}</p>}
    </div>:error&&<p role="alert" className="domains-error">{error}</p>}
    {!uncertain&&sections&&!sections.length&&<p>{elsewhere?'Aucune section dans ce cours.':'Aucune autre section dans ce cours.'}</p>}
    {!uncertain&&current&&sections&&sections.length>0&&<>
      <label htmlFor={id+'-destination'}>Nouvel emplacement</label>
      <select id={id+'-destination'} value={destinationId} disabled={disabled||busy} onChange={event=>choose(event.currentTarget.value)}>
        <option value="">{elsewhere?'Choisir une section de ce cours…':'Choisir une section du cours…'}</option>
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
