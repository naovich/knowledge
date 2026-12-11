import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';

const kinds={reading:'Lecture',note:'Note',import:'Import',exercise:'Exercice',revision:'Révision'} as const;
type Kind=keyof typeof kinds;
type Scope={domainId:string;courseId:string};
type Course=Scope&{domainName:string;courseName:string};
type Place=Scope&{sectionId?:string;notionId?:string};
type Entry={id:string;at:string;kind:Kind;label:string;detail:string;sourceId?:string;place?:Place};
type Result={scope:Scope|null;entries:Entry[];partial:boolean;unavailable:boolean};
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const scopeKey=(scope?:Scope|null)=>scope?scope.domainId+':'+scope.courseId:'';
const failed=(value:unknown)=>value instanceof Error?value.message:'Historique momentanément indisponible.';

export function LocalActivityHistory({defaultOpen=false}:{defaultOpen?:boolean}={}){
  const [open,setOpen]=useState(defaultOpen),[courses,setCourses]=useState<Course[]|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [selected,setSelected]=useState('');
  const title=useId();
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setError('');
    void domainRequest<{courses:Course[]}>('/api/local-activity/courses',c.signal)
      .then(({courses})=>{if(!c.signal.aborted){setCourses(courses);setSelected(value=>courses.some(course=>scopeKey(course)===value)?value:'');}})
      .catch(cause=>{if(!c.signal.aborted)setError(failed(cause));});
    return ()=>c.abort();
  },[open,retry]);
  const course=courses?.find(item=>scopeKey(item)===selected);
  return <details className="domains-card card activity-history" open={defaultOpen||undefined} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Historique d’activité</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>Mes activités récentes</h2>
      <p>Les imports sont listés séparément. Choisis un cours pour retrouver tes lectures, notes et révisions.</p>
      {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Recharger les cours</button></div>}
      {!courses&&!error&&<p role="status">Chargement des cours…</p>}
      {courses&&<div className="notion-input">
        <label htmlFor={title+'-scope'}>Activité à consulter</label>
        <select id={title+'-scope'} value={selected} onChange={event=>setSelected(event.currentTarget.value)}>
          <option value="">Tous les imports</option>
          {courses.map(item=><option key={scopeKey(item)} value={scopeKey(item)}>{item.courseName} · {item.domainName}</option>)}
        </select>
      </div>}
      <ActivityEntries key={scopeKey(course)} scope={course??null}/>
    </section>}
  </details>;
}
function Target({entry}:{entry:Entry}){
  const at=entry.place;
  if(entry.sourceId)return <Link to="/sources/$sourceId" params={{sourceId:entry.sourceId}}>{entry.label}</Link>;
  if(at?.sectionId&&at.notionId)return <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
    params={{domainId:at.domainId,courseId:at.courseId,sectionId:at.sectionId,notionId:at.notionId}}>{entry.label}</Link>;
  if(at)return <Link to="/domains/$domainId/courses/$courseId" params={{domainId:at.domainId,courseId:at.courseId}}
    search={{sectionId:at.sectionId}}>{entry.label}</Link>;
  return <>{entry.label}</>;
}
function ActivityEntries({scope}:{scope:Scope|null}){
  const [result,setResult]=useState<Result|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0),[filter,setFilter]=useState<Kind|''>('');
  const title=useId();
  const domainId=scope?.domainId,courseId=scope?.courseId;
  useEffect(()=>{
    const c=new AbortController();setError('');setResult(null);
    const query=domainId&&courseId?'?'+new URLSearchParams({domainId,courseId}).toString():'';
    void domainRequest<Result>('/api/local-activity'+query,c.signal).then(data=>{
      if(!data||scopeKey(data.scope)!==(domainId&&courseId?domainId+':'+courseId:'')||!Array.isArray(data.entries)||
        !data.entries.every(row=>Object.hasOwn(kinds,row.kind)&&Number.isFinite(Date.parse(row.at))))throw Error('Historique non reconnu.');
      if(!c.signal.aborted)setResult(data);
    }).catch(cause=>{if(!c.signal.aborted)setError(failed(cause));});
    return ()=>c.abort();
  },[domainId,courseId,retry]);
  const visible=result?.entries.filter(row=>!filter||row.kind===filter)??[];
  return <>
    {!result&&!error&&<p role="status">Chargement de l’historique…</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer l’historique</button></div>}
    {result&&<>
      {scope&&result.entries.length>0&&<div className="notion-input">
        <label htmlFor={title+'-type'}>Type d’activité</label>
        <select id={title+'-type'} value={filter} onChange={event=>setFilter(event.currentTarget.value as Kind|'')}>
          <option value="">Tous les types</option>
          {(['reading','note','exercise','revision'] as const).map(kind=><option key={kind} value={kind}>{kinds[kind]}</option>)}
        </select>
      </div>}
      {result.unavailable&&<p role="status">Certaines activités n’ont pas pu être lues.</p>}
      {result.partial&&<p>Historique partiel : seules les activités récentes disponibles dans cette vue sont affichées.</p>}
      {visible.length>0?<ul aria-label="Activités enregistrées">{visible.map(entry=><li key={entry.id}>
        <time dateTime={entry.at}>{date.format(new Date(entry.at))}</time>
        {' · '+kinds[entry.kind]+' · '+entry.detail+' · '}<Target entry={entry}/>
      </li>)}</ul>:result.entries.length>0?<p>Aucune activité affichée de ce type.</p>:<p>Aucune activité à afficher ici.{' '}
        {courseId&&domainId?<Link to="/domains/$domainId/courses/$courseId" params={{domainId,courseId}} search={{sectionId:undefined}}>Ouvrir ce cours</Link>:
          <Link to="/sources">Ouvrir les sources</Link>}.</p>}
    </>}
  </>;
}
