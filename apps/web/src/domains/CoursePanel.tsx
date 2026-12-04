import {acceptScopeOrder,useScopeOrder} from './ScopeOrderDraft';
import {TargetAttachmentsPanel} from '../source-attachments/Panels';
import {RelationMapLink} from '../maps/RelationMap';
import {TagTargetTitle,useTagNavigation} from './TagNavigation';
import {Link} from '@tanstack/react-router';
import { useCallback,useEffect,useId,useRef,useState,type FormEvent } from 'react';
import { HierarchyEditor } from './HierarchyEditor';
import type { EditableElement } from './element-edit-model';
import {ContentTags} from './TagPanels';
import { CourseStructurePanel } from './CourseStructurePanel';
import { DomainApiError,maxDomainName,maxDomainText } from './domain-model';
import { courseErrors,createCourse,listCourses,reorderCourses,targetLevels,type Course,type CourseFields } from './course-model';

const empty:CourseFields={name:'',level:'',description:'',goal:''};
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les cours. Réessaie.';

export function CoursePanel({domainId,domainName}:{domainId:string;domainName:string}){
  const id=useId();
  const [structure,setStructure]=useState<string|null>(null),[visited,setVisited]=useState<ReadonlySet<string>>(()=>new Set());
  const tagged=useTagNavigation()?.target;
  useEffect(()=>{
    const targetCourse=tagged?.context.course?.id;
    if(tagged?.context.domain.id===domainId&&targetCourse&&tagged.kind!=='course'){
      setVisited(current=>new Set([...current,targetCourse]));setStructure(targetCourse);
    }
  },[tagged,domainId]);
  const [editing,setEditing]=useState<string|null>(null),[edited,setEdited]=useState<ReadonlySet<string>>(()=>new Set());
  const [courses,setCourses]=useState<Course[]>([]),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  const [reload,setReload]=useState(0),[forming,setForming]=useState(false),[busy,setBusy]=useState(false);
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
        setCourses(current=>[course,...current.filter(c=>c.id!==course.id)]);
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

  const reloadCourses=()=>{setLoading(true);setLoadError('');setReload(n=>n+1);};
  const order=useScopeOrder(courses,(expected,proposed,signal)=>reorderCourses(domainId,expected,proposed,signal),
    'STALE_COURSE_ORDER',items=>setCourses(current=>acceptScopeOrder(current,items)),reloadCourses,
    {title:'Réorganiser les cours',list:'Ordre proposé des cours',done:'Ordre des cours enregistré.'});
  return <section className="domains-courses" aria-labelledby={id+'heading'}>
    <h3 id={id+'heading'}>Cours de {domainName}</h3>
    {order.status}
    {loading&&<p role="status">Chargement des cours…</p>}
    {loadError&&<div>
      <p role="alert" className="domains-error">{loadError}</p>
      <button type="button" onClick={reloadCourses}>Recharger les cours</button>
    </div>}
    {!loading&&!loadError&&<>
      {!forming&&order.editor}
      {courses.length===0&&<p>Aucun cours dans ce domaine.</p>}
      {courses.length>0&&<ul className="domains-list" aria-label="Liste des cours">
        {courses.map(course=><li key={course.id} className="domains-card">
          <TagTargetTitle as="h4" kind="course" id={course.id}>{course.name}</TagTargetTitle>
          <TargetAttachmentsPanel target={{kind:'course',domainId,courseId:course.id,id:course.id}}/>
          <Link to="/domains/$domainId/courses/$courseId/read" params={{domainId,courseId:course.id}} search={{}}>Lire le cours</Link>
          <ContentTags target={{kind:'course',id:course.id,domainId,label:course.name}} names={{courses:{[course.id]:course.name},domains:{[domainId]:domainName}}}/>
          <RelationMapLink scope={{domainId,courseId:course.id}}/>
          <p><strong>Niveau cible :</strong> {targetLevels[course.level]}</p>
          {course.description&&<p>{course.description}</p>}
          {course.goal&&<p><strong>Objectif d’apprentissage :</strong> {course.goal}</p>}
          <button type="button" aria-expanded={editing===course.id} aria-controls={id+'edit-'+course.id}
            onClick={()=>{setEdited(current=>new Set([...current,course.id]));setEditing(current=>current===course.id?null:course.id);}}>
            {editing===course.id?'Masquer l’édition du cours':'Modifier le cours'}
          </button>
          <div id={id+'edit-'+course.id} hidden={editing!==course.id}>
            {edited.has(course.id)&&<HierarchyEditor element={course} domainId={domainId} courseId={course.id} onUpdated={updateCourse}/>}
          </div>
          <button type="button" aria-expanded={structure===course.id} aria-controls={id+'structure-'+course.id}
            onClick={()=>{setVisited(current=>new Set([...current,course.id]));setStructure(current=>current===course.id?null:course.id);}}>
            {structure===course.id?'Masquer la structure':'Ouvrir la structure du cours'}
          </button>
          <div id={id+'structure-'+course.id} hidden={structure!==course.id}>
            {visited.has(course.id)&&<CourseStructurePanel key={course.id} domainId={domainId} courseId={course.id} courseName={course.name}/>}
          </div>
        </li>)}
      </ul>}
      {!forming&&!order.isDraft&&<button type="button" onClick={()=>{setNotice('');setForming(true);}}>Nouveau cours</button>}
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
