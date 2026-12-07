import {useEffect,useMemo,useState} from 'react';

import {loadRevisionPlanning,type PlanningCourse,type PlanningSuggestion,type RevisionPlanningDashboard} from './revision-planning-api';

const civilDateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });
const civilDate = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return civilDateFormat.format(new Date(Date.UTC(year!, month! - 1, day!)));
};
const key = (courseId: string, notionId: string) => `${courseId}:${notionId}`;

function SuggestionList({course,suggestions,selected,selectionCourseId,onToggle}:{
  course:PlanningCourse;
  suggestions:PlanningSuggestion[];
  selected:ReadonlySet<string>;
  selectionCourseId:string;
  onToggle:(course:PlanningCourse,suggestion:PlanningSuggestion)=>void;
}) {
  if (!suggestions.length) return <p className="revision-muted">Aucune notion.</p>;
  return <ul className="planning-suggestions">{suggestions.map(suggestion => {
    const selectedNow = selected.has(key(course.id, suggestion.notion.id));
    const anotherCourseSelected=Boolean(selectionCourseId&&selectionCourseId!==course.id);
    return <li key={suggestion.notion.id}>
      <div><h4>{suggestion.notion.title}</h4>
        <p><time dateTime={suggestion.dueOn}>{civilDate(suggestion.dueOn)}</time> · {suggestion.reason.label}</p>
        {suggestion.result&&<p className="planning-evidence">Dernière autoévaluation reliée : {suggestion.result.outcome==='remembered'?'rappelée':'à revoir'}, le {civilDate(suggestion.result.occurredOn)}.</p>}
      </div>
      <button type="button" className="secondary" aria-pressed={selectedNow} disabled={anotherCourseSelected} onClick={()=>onToggle(course,suggestion)}>
        {selectedNow?'Retirer':'Sélectionner'}
      </button>
    </li>;
  })}</ul>;
}

export function MyRevisions({refreshToken=0,onUseSelection}:{
  refreshToken?:number;
  onUseSelection:(selection:{courseId:string;notionIds:string[]})=>boolean;
}) {
  const [planning,setPlanning]=useState<RevisionPlanningDashboard|null>(null);
  const [selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const [recap,setRecap]=useState(false);
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);

  useEffect(()=>{
    const controller=new AbortController();setError('');
    void loadRevisionPlanning(controller.signal).then(result=>{if(!controller.signal.aborted)setPlanning(result);}).catch(cause=>{
      if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'Le planning de révision est indisponible.');
    });
    return()=>controller.abort();
  },[reload,refreshToken]);

  const selection=useMemo(()=>planning?.courses.flatMap(course=>
    [...course.dueSuggestions,...course.upcomingSuggestions]
      .filter(suggestion=>selected.has(key(course.id,suggestion.notion.id)))
      .map(suggestion=>({course,suggestion})),
  )??[],[planning,selected]);
  const selectionCourse=selection[0]?.course;
  function toggle(course:PlanningCourse,suggestion:PlanningSuggestion){
    setSelected(current=>{const next=new Set(current),id=key(course.id,suggestion.notion.id);next.has(id)?next.delete(id):next.add(id);return next;});
    setRecap(false);
  }
  function useSelection(){
    if(!selectionCourse||!selection.length)return;
    if(onUseSelection({courseId:selectionCourse.id,notionIds:selection.map(item=>item.suggestion.notion.id)}))setRecap(false);
  }
  function clearSelection(){setSelected(new Set());setRecap(false);}

  return <section className="panel my-revisions" aria-labelledby="mes-revisions" aria-busy={!planning&&!error}>
    <div className="split"><div><p className="section-kicker">Planning de révision</p><h2 id="mes-revisions">Mes révisions</h2></div>
      {planning&&<time className="planning-today" dateTime={planning.referenceDate}>Aujourd’hui : {civilDate(planning.referenceDate)}</time>}
    </div>
    <button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>Recalculer le planning</button>
    <p>Consulte les notions dues ou à venir. Rien ne démarre tant que tu parcours ou sélectionnes ce planning.</p>
    {selectionCourse&&<p className="notice" role="status">Sélection en cours pour {selectionCourse.name}. Efface-la pour choisir des notions d’un autre cours.</p>}
    {!planning&&!error&&<p className="notice" role="status"><span className="spinner" aria-hidden="true"/>Chargement du planning…</p>}
    {error&&<div className="notice notice-error" role="alert"><p>{error}</p><button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>Réessayer</button></div>}
    {planning&&planning.courses.length===0&&<p className="revision-muted">Aucune notion disponible avec une date de création exploitable.</p>}
    {planning&&planning.courses.map(course=><article className="planning-course" key={course.id}>
      <header><h3>{course.name}</h3><p>{course.domainName}</p></header>
      <div className="planning-columns">
        <section aria-labelledby={`due-${course.id}`}><h4 id={`due-${course.id}`}>À réviser maintenant <span className="count">{course.dueSuggestions.length}</span></h4>
          <SuggestionList course={course} suggestions={course.dueSuggestions} selected={selected} selectionCourseId={selectionCourse?.id??''} onToggle={toggle}/></section>
        <section aria-labelledby={`upcoming-${course.id}`}><h4 id={`upcoming-${course.id}`}>À venir <span className="count">{course.upcomingSuggestions.length}</span></h4>
          <SuggestionList course={course} suggestions={course.upcomingSuggestions} selected={selected} selectionCourseId={selectionCourse?.id??''} onToggle={toggle}/></section>
      </div>
    </article>)}
    {planning&&<div className="planning-footer">
      <button type="button" className="primary" disabled={!selection.length} onClick={()=>setRecap(true)}>Voir le récapitulatif ({selection.length})</button>
      {selection.length>0&&<button type="button" className="secondary" onClick={clearSelection}>Effacer la sélection</button>}
      <details><summary>Ce que couvre ce planning</summary><p>{planning.coverage.policy}</p>
        <p>{planning.coverage.includedNotionCount} notion(s) incluse(s), {planning.coverage.linkedValidatedAttemptCount} tentative(s) reliée(s), {planning.coverage.excludedWithoutValidCreatedAt} notion(s) écartée(s) faute de date valide.</p>
        <ul>{planning.coverage.notCovered.map(item=><li key={item}>{item}</li>)}</ul></details>
    </div>}
    {recap&&<section className="revision-recap planning-recap" aria-labelledby="recap-planning"><h3 id="recap-planning">Récapitulatif de la sélection</h3>
      <p>Cette sélection n’est pas enregistrée et ne démarre aucune question. Transfère-la pour préparer la session avant de la démarrer explicitement.</p>
      <ul>{selection.map(({course,suggestion})=><li key={key(course.id,suggestion.notion.id)}><strong>{suggestion.notion.title}</strong> — {course.name}, {civilDate(suggestion.dueOn)}</li>)}</ul>
      <div className="revision-actions"><button type="button" className="primary" onClick={useSelection}>Transférer vers le récapitulatif de session</button>
        <button type="button" className="secondary" onClick={()=>setRecap(false)}>Modifier la sélection</button></div>
    </section>}
  </section>;
}
