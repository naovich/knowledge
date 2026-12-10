import { useCallback,useEffect,useId,useRef,useState,type FormEvent } from 'react';
import {Link} from '@tanstack/react-router';
import { HierarchyEditor } from './HierarchyEditor';
import type { EditableElement } from './element-edit-model';
import {ContentTags} from './TagPanels';
import {TargetSourceAttachments} from '../SourceAttachments';
import { Enrichments } from './Enrichments';
import { CourseStructurePanel } from './CourseStructurePanel';
import { CoursePlanPanel } from './CoursePlanPanel';
import { DomainApiError,maxDomainName,maxDomainText } from './domain-model';
import {readLearningPreferences,type StartingLevel} from './learning-preferences-model';
import { courseErrors,courseMovedEvent,createCourse,getCourse,listCourses,targetLevels,type Course,type CourseFields,type CourseMovedDetail } from './course-model';
import { MoveCourse } from './MoveCourse';
import {DeleteElement} from './DeleteElement';
import {affectedText,deleteCourse,descendants} from './delete-model';
import {readStructureSnapshot} from './structure-model';
import { CourseMasteryProgress,DomainMasteryProgress } from './MasteryProgress';

const empty:CourseFields={name:'',level:'',description:'',goal:''};
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les cours. Réessaie.';

export function CoursePanel({domainId,domainName,focusCourseId,focusNodeId,planSourceId}:{domainId:string;domainName:string;focusCourseId?:string;focusNodeId?:string;planSourceId?:string}){
  const id=useId();
  const [structure,setStructure]=useState<string|null>(focusNodeId?focusCourseId??null:null),[visited,setVisited]=useState<ReadonlySet<string>>(()=>new Set(focusNodeId&&focusCourseId?[focusCourseId]:[]));
  useEffect(()=>{if(focusCourseId&&focusNodeId){setVisited(current=>new Set([...current,focusCourseId]));setStructure(focusCourseId);}},[focusCourseId,focusNodeId]);
  const [planning,setPlanning]=useState<string|null>(focusCourseId??null),[planned,setPlanned]=useState<ReadonlySet<string>>(()=>new Set(focusCourseId?[focusCourseId]:[]));
  const [editing,setEditing]=useState<string|null>(null),[edited,setEdited]=useState<ReadonlySet<string>>(()=>new Set());
  const [courses,setCourses]=useState<Course[]>([]),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  const [reload,setReload]=useState(0),[forming,setForming]=useState(false),[busy,setBusy]=useState(false);
  const [startingLevel,setStartingLevel]=useState<StartingLevel|null>(null);
  const [draft,setDraft]=useState<CourseFields>(empty),[attempted,setAttempted]=useState(false);
  const [error,setError]=useState(''),[duplicate,setDuplicate]=useState(false),[notice,setNotice]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void listCourses(domainId,abort.signal)
      .then(items=>{if(!abort.signal.aborted){setCourses(items);setLoading(false);}})
      .catch(cause=>{if(!abort.signal.aborted){setLoadError(failure(cause));setLoading(false);}});
    return ()=>abort.abort();
  },[domainId,reload]);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{
    // A course moved into this domain from another panel: reload the list so it appears here.
    const refresh=(event:Event)=>{if((event as CustomEvent<CourseMovedDetail>).detail?.to===domainId)setReload(n=>n+1);};
    window.addEventListener(courseMovedEvent,refresh);
    return ()=>window.removeEventListener(courseMovedEvent,refresh);
  },[domainId]);
  useEffect(()=>{
    if(!forming)return;
    const c=new AbortController();
    setStartingLevel(null);
    void readLearningPreferences(c.signal).then(pref=>{if(!c.signal.aborted)setStartingLevel(pref.startingLevel);})
      .catch(()=>{/* The course form remains usable without the optional preference. */});
    return ()=>c.abort();
  },[forming]);

  const updateCourse=useCallback((value:EditableElement)=>{if('level' in value)setCourses(items=>items.map(course=>course.id===value.id&&course.revision<=value.revision?value:course));},[]);
  const validation=courseErrors(draft),nameError=duplicate?'Un cours porte déjà ce nom dans ce domaine.':attempted?validation.name:'';
  const levelError=attempted?validation.level:'';

  function change<K extends keyof CourseFields>(name:K,value:CourseFields[K]){
    setDraft(current=>({...current,[name]:value}));setError('');
    if(name==='name')setDuplicate(false);
  }
  function cancel(){
    setForming(false);setDraft(empty);setAttempted(false);setError('');setDuplicate(false);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(request.current)return;
    setAttempted(true);setError('');
    if(validation.name||validation.level||duplicate)return;
    const abort=new AbortController();
    request.current=abort;setBusy(true);
    try{
      const course=await createCourse(domainId,draft,abort.signal);
      if(!abort.signal.aborted){
        setCourses(current=>[...current.filter(c=>c.id!==course.id),course]);
        setNotice('Cours « '+course.name+' » créé.');
        cancel();
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='DUPLICATE_COURSE')setDuplicate(true);
      else setError(failure(cause));
    }finally{
      if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}
    }
  }

  return <section className="domains-courses" aria-labelledby={id+'heading'}>
    <h3 id={id+'heading'}>Cours de {domainName}</h3>
    {loading&&<p role="status">Chargement des cours…</p>}
    {loadError&&<div>
      <p role="alert" className="domains-error">{loadError}</p>
      <button type="button" onClick={()=>{setLoading(true);setLoadError('');setReload(n=>n+1);}}>Recharger les cours</button>
    </div>}
    {!loading&&!loadError&&<>
      {courses.length===0&&<p>Aucun cours dans ce domaine.</p>}
      {courses.length>0&&<DomainMasteryProgress domainId={domainId}/>}
      {courses.length>0&&<ul className="domains-list" aria-label="Liste des cours">
        {courses.map(course=><li key={course.id} className="domains-card">
          <h4>{course.name}</h4>
          <ContentTags target={{kind:'course',id:course.id,domainId,label:course.name}} names={{courses:{[course.id]:course.name},domains:{[domainId]:domainName}}}/>
          <TargetSourceAttachments target={{kind:'course',id:course.id,domainId}} label={course.name} defaultOpen={focusCourseId===course.id}/>
          <p><strong>Niveau cible :</strong> {targetLevels[course.level]}</p>
          <CourseMasteryProgress domainId={domainId} courseId={course.id}/>
          {course.description&&<p>{course.description}</p>}
          {course.goal&&<p><strong>Objectif d’apprentissage :</strong> {course.goal}</p>}
          <button type="button" aria-expanded={editing===course.id} aria-controls={id+'edit-'+course.id}
            onClick={()=>{setEdited(current=>new Set([...current,course.id]));setEditing(current=>current===course.id?null:course.id);}}>
            {editing===course.id?'Masquer l’édition du cours':'Modifier le cours'}
          </button>
          <div id={id+'edit-'+course.id} hidden={editing!==course.id}>
            {edited.has(course.id)&&<HierarchyEditor element={course} domainId={domainId} courseId={course.id} onUpdated={updateCourse}/>}
          </div>
          <MoveCourse domainId={domainId} course={course} disabled={editing===course.id} onMoved={(moved,destination)=>{
            setCourses(current=>current.filter(item=>item.id!==moved.id));
            setNotice('Cours « '+moved.name+' » déplacé vers le domaine « '+destination+' ».');
          }}/>
          <DeleteElement label={'le cours « '+course.name+' »'} disabled={editing===course.id}
            check={async signal=>{
              const [fresh,snapshot]=await Promise.all([getCourse(domainId,course.id,signal),readStructureSnapshot(domainId,course.id,signal)]);
              return {course:fresh,nodes:snapshot.nodes,structureRevision:snapshot.structureRevision};
            }}
            describe={({nodes})=>{const counts=descendants(nodes,course.id);return counts.modules?'toute sa structure ('+affectedText(counts,true)+')':'';}}
            remove={({course:fresh,structureRevision},signal)=>deleteCourse(domainId,fresh.id,fresh.revision,structureRevision,signal)}
            onMissing={()=>setReload(n=>n+1)}
            onDeleted={result=>{
              setCourses(current=>current.filter(item=>item.id!==result.deleted.id));
              setNotice('Cours « '+result.deleted.name+' » supprimé de ta bibliothèque active.');
            }}/>
          <button type="button" aria-expanded={structure===course.id} aria-controls={id+'structure-'+course.id}
            onClick={()=>{setVisited(current=>new Set([...current,course.id]));setStructure(current=>current===course.id?null:course.id);}}>
            {structure===course.id?'Masquer la structure':'Ouvrir la structure du cours'}
          </button>
          <div id={id+'structure-'+course.id} hidden={structure!==course.id}>
            {visited.has(course.id)&&<CourseStructurePanel key={course.id} domainId={domainId} courseId={course.id} courseName={course.name} focusNodeId={focusCourseId===course.id&&structure===course.id?focusNodeId:undefined}/>}
          </div>
          <details><summary>Enrichir ce cours par l’IA</summary>
            <Enrichments target={{kind:'course',domainId,courseId:course.id}} label={course.name}/>
          </details>
          <Link to="/sources" search={{context:domainName+' · '+course.name,domainId,courseId:course.id}} className="text-button">
            Importer une source pour ce cours
          </Link>
          <Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId:course.id}} search={{sectionId:undefined}} className="text-button">
            Lire ce cours
          </Link>
          <Link to="/revision" search={{courseId:course.id}} className="text-button">
            Réviser ce cours
          </Link>
          <button type="button" aria-expanded={planning===course.id} aria-controls={id+'plan-'+course.id}
            onClick={()=>{setPlanned(current=>new Set([...current,course.id]));setPlanning(current=>current===course.id?null:course.id);}}>
            {planning===course.id?'Masquer le brouillon de plan':'Préparer un plan depuis des sources'}
          </button>
          <div id={id+'plan-'+course.id} hidden={planning!==course.id}>
            {planned.has(course.id)&&<CoursePlanPanel key={course.id} domainId={domainId} course={course} active={planning===course.id}
              initialSourceId={focusCourseId===course.id?planSourceId:undefined}/>}
          </div>
        </li>)}
      </ul>}
      {!forming&&<button type="button" onClick={()=>{setNotice('');setForming(true);}}>Nouveau cours</button>}
      {forming&&<form className="domains-form" onSubmit={submit} aria-label="Créer un cours" noValidate>
        <label htmlFor={id+'name'}>Nom du cours <span aria-hidden="true">*</span></label>
        <input id={id+'name'} value={draft.name} maxLength={maxDomainName} disabled={busy} aria-required="true"
          onChange={event=>change('name',event.currentTarget.value)}
          aria-invalid={Boolean(nameError)} aria-describedby={nameError?id+'name-error':undefined}/>
        {nameError&&<p id={id+'name-error'} className="domains-error" role="alert">{nameError}</p>}
        <label htmlFor={id+'level'}>Niveau cible <span aria-hidden="true">*</span></label>
        <select id={id+'level'} value={draft.level} disabled={busy} aria-required="true"
          onChange={event=>change('level',event.currentTarget.value as CourseFields['level'])}
          aria-invalid={Boolean(levelError)} aria-describedby={id+'level-hint'+(levelError?' '+id+'level-error':'')}>
          <option value="">Choisir un niveau cible</option>
          {Object.entries(targetLevels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
        <p id={id+'level-hint'}>La profondeur que tu vises dans le cours, pas ton niveau actuel.</p>
        {startingLevel&&draft.level!==startingLevel&&<div className="domains-actions">
          <button type="button" disabled={busy} onClick={()=>change('level',startingLevel)}>
            Utiliser mon niveau de départ : {targetLevels[startingLevel]}
          </button>
        </div>}
        {levelError&&<p id={id+'level-error'} className="domains-error" role="alert">{levelError}</p>}
        <label htmlFor={id+'description'}>Description du cours <span>(facultative)</span></label>
        <textarea id={id+'description'} value={draft.description} maxLength={maxDomainText} rows={3} disabled={busy}
          onChange={event=>change('description',event.currentTarget.value)}/>
        <label htmlFor={id+'goal'}>Objectif d’apprentissage <span>(facultatif)</span></label>
        <textarea id={id+'goal'} value={draft.goal} maxLength={maxDomainText} rows={3} disabled={busy}
          onChange={event=>change('goal',event.currentTarget.value)}/>
        <p>Tu peux créer un cours sans aucun module et le compléter plus tard.</p>
        {error&&<p className="domains-error" role="alert">{error}</p>}
        <div className="domains-actions">
          <button type="submit" disabled={busy}>{busy?'Création…':'Créer le cours'}</button>
          <button type="button" disabled={busy} onClick={cancel}>Annuler le nouveau cours</button>
        </div>
      </form>}
      {notice&&<p role="status">{notice}</p>}
    </>}
  </section>;
}
