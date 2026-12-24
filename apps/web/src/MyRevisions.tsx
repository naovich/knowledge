import type {RevisionSession} from './revision-api';
import { RevisionRecallSignal } from './RevisionRecallSignal';
import {useEffect,useMemo,useRef,useState} from 'react';
import {GraduationCap,Play,Repeat} from 'lucide-react';
import {ToolCard} from './ui/Workshop';

import { RevisionMaintenance } from './RevisionMaintenance';
import {duePhrase} from './revision-quick';
import {loadRevisionPlanning,postponeRevision,type PlanningCourse,type PlanningSuggestion,type RevisionPlanningDashboard} from './revision-planning-api';
import {buildExamRevisionPlan,EXAM_PLAN_MIN_NOTIONS,toExamSessionSelection,validateExamDate} from './exam-revision';

const civilDateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });
const civilDate = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return civilDateFormat.format(new Date(Date.UTC(year!, month! - 1, day!)));
};
const key = (courseId: string, notionId: string) => `${courseId}:${notionId}`;

type PostponeChoice={courseId:string;notionId:string;title:string;timeZone:string;choice:NonNullable<PlanningSuggestion['postponement']>};
function SuggestionList({course,suggestions,selected,selectionCourseId,onToggle,onPostpone,postponeChoice,postponeBusy,onConfirm,onCancel,canPostpone}:{
  course:PlanningCourse;
  suggestions:PlanningSuggestion[];
  selected:ReadonlySet<string>;
  selectionCourseId:string;
  onToggle:(course:PlanningCourse,suggestion:PlanningSuggestion)=>void;
  onPostpone:(course:PlanningCourse,suggestion:PlanningSuggestion)=>void;
  postponeChoice:PostponeChoice|null;
  postponeBusy:boolean;
  onConfirm:()=>void;
  onCancel:()=>void;
  canPostpone:boolean;
}) {
  if (!suggestions.length) return <p className="revision-muted">Aucune notion.</p>;
  return <ul className="planning-suggestions">{suggestions.map(suggestion => {
    const selectedNow = selected.has(key(course.id, suggestion.notion.id));
    const anotherCourseSelected=Boolean(selectionCourseId&&selectionCourseId!==course.id);
    const confirming=postponeChoice?.courseId===course.id&&postponeChoice.notionId===suggestion.notion.id;
    return <li key={suggestion.notion.id}>
      <div><h4>{suggestion.notion.title}</h4>
        <p><time dateTime={suggestion.dueOn}>{civilDate(suggestion.dueOn)}</time> · {suggestion.reason.label}{suggestion.timing==='upcoming'&&suggestion.priority==='high'&&<> · <strong>À revoir en priorité</strong></>}</p>
        {suggestion.result&&<p className="planning-evidence">Dernier résultat : {suggestion.result.outcome==='remembered'?'rappelée':suggestion.result.outcome==='hesitated'?'avec hésitation':'à revoir'}, le {civilDate(suggestion.result.occurredOn)}.</p>}
      </div>
      <div className="revision-actions">
        <button type="button" className="secondary" aria-pressed={selectedNow} disabled={anotherCourseSelected} onClick={()=>onToggle(course,suggestion)}>
          {selectedNow?'Retirer':'Sélectionner'}
        </button>
        {suggestion.postponement&&!confirming&&<button type="button" className="secondary" disabled={!canPostpone||postponeBusy} onClick={()=>onPostpone(course,suggestion)}>Reporter</button>}
        {confirming&&<div aria-label={'Confirmer le report : '+suggestion.notion.title}>
          <p>Nouvelle date proposée : <time dateTime={postponeChoice.choice.nextDueOn}>{civilDate(postponeChoice.choice.nextDueOn)}</time>.</p>
          <button type="button" className="secondary" disabled={!canPostpone||postponeBusy} onClick={onConfirm}>Confirmer le report</button>{' '}
          <button type="button" className="secondary" disabled={postponeBusy} onClick={onCancel}>Annuler</button>
        </div>}
      </div>
    </li>;
  })}</ul>;
}

const courseBatch=20;
// E16-US15: which course details are unfolded, kept for the browser tab (a session or a reload must not fold them).
const openDetailsKey='knowledge.planning-open';
function readOpenDetails():ReadonlySet<string>{
  try{const stored=JSON.parse(sessionStorage.getItem(openDetailsKey)??'[]');
    return new Set(Array.isArray(stored)?stored.filter((item):item is string=>typeof item==='string'):[]);}
  catch{return new Set();}
}

export function MyRevisions({refreshToken=0,onUseSelection,completedRecall}:{
  refreshToken?:number;
  completedRecall?:RevisionSession|null;
  onUseSelection:(selection:{courseId:string;notionIds:string[]})=>boolean;
}) {
  const [refreshing,setRefreshing]=useState(true);
  // E16-US15: « Avant un examen » and « Entretien » are tools, opened on demand (the exam one from its #plan-examen link).
  const [examOpen,setExamOpen]=useState(()=>typeof location!=='undefined'&&location.hash==='#plan-examen');
  const [upkeepOpen,setUpkeepOpen]=useState(false);
  const examScrolled=useRef(false);
  // Opened course details survive a planning refresh (after a postponement or a session).
  const [openDetails,setOpenDetails]=useState<ReadonlySet<string>>(readOpenDetails);
  useEffect(()=>{try{sessionStorage.setItem(openDetailsKey,JSON.stringify([...openDetails]));}catch{/* storage unavailable: the detail simply folds again */}},[openDetails]);
  const [planning,setPlanning]=useState<RevisionPlanningDashboard|null>(null);
  // The « #plan-examen » link opens the exam tool: bring it into view once the planning is drawn.
  useEffect(()=>{
    if(!planning||!examOpen||examScrolled.current||location.hash!=='#plan-examen')return;
    examScrolled.current=true;
    const target=document.getElementById('plan-examen');
    target?.scrollIntoView({block:'start'});
  },[planning,examOpen]);
  const [selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const [postponeChoice,setPostponeChoice]=useState<PostponeChoice|null>(null);
  const [postponeMessage,setPostponeMessage]=useState<{ok:boolean;text:string}|null>(null);
  const [postponeBusy,setPostponeBusy]=useState(false);
  const postRequest=useRef<AbortController|null>(null);
  useEffect(()=>()=>postRequest.current?.abort(),[]);
  const [recap,setRecap]=useState(false);
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const [examCourseId,setExamCourseId]=useState('');
  const [examDate,setExamDate]=useState('');
  const [examRecap,setExamRecap]=useState(false);

  useEffect(()=>{
    const controller=new AbortController();setError('');setRefreshing(true);
    void loadRevisionPlanning(controller.signal).then(result=>{if(!controller.signal.aborted)setPlanning(result);}).catch(cause=>{
      if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'Le planning de révision est indisponible.');
    }).finally(()=>{if(!controller.signal.aborted)setRefreshing(false);});
    return()=>controller.abort();
  },[reload,refreshToken]);

  const completedCourse=completedRecall?planning?.courses.find(course=>course.id===completedRecall.course.id):undefined;
  const completedNotions=new Set(completedRecall?.notions.map(notion=>notion.id));
  const currentDates=completedCourse?[...completedCourse.dueSuggestions,...completedCourse.upcomingSuggestions]
    .filter(suggestion=>completedNotions.has(suggestion.notion.id)&&suggestion.result):[];
  const selection=useMemo(()=>planning?.courses.flatMap(course=>
    [...course.dueSuggestions,...course.upcomingSuggestions]
      .filter(suggestion=>selected.has(key(course.id,suggestion.notion.id)))
      .map(suggestion=>({course,suggestion})),
  )??[],[planning,selected]);
  const selectionCourse=selection[0]?.course;
  const examDateCheck=useMemo(()=>{
    if(!planning||!examDate)return null;
    return validateExamDate(examDate,planning.referenceDate);
  },[planning,examDate]);
  const examPlanResult=useMemo(()=>{
    if(!planning||!examCourseId||!examDate)return null;
    return buildExamRevisionPlan(planning,examCourseId,examDate);
  },[planning,examCourseId,examDate]);
  function toggle(course:PlanningCourse,suggestion:PlanningSuggestion){
    setSelected(current=>{const next=new Set(current),id=key(course.id,suggestion.notion.id);next.has(id)?next.delete(id):next.add(id);return next;});
    setRecap(false);
  }
  function useSelection(){
    if(!selectionCourse||!selection.length)return;
    if(onUseSelection({courseId:selectionCourse.id,notionIds:selection.map(item=>item.suggestion.notion.id)}))setRecap(false);
  }
  function confirmPostponement(){
    if(!postponeChoice||refreshing||error||postRequest.current)return;
    const selection=postponeChoice,controller=new AbortController();
    postRequest.current=controller;setPostponeBusy(true);setPostponeMessage(null);
    void postponeRevision(selection.courseId,selection.notionId,selection.choice,selection.timeZone,controller.signal)
      .then(saved=>{if(!controller.signal.aborted)setPostponeMessage({ok:true,text:selection.title+' : révision reportée au '+civilDate(saved.dueOn)+'.'});})
      .catch(cause=>{if(!controller.signal.aborted)setPostponeMessage({ok:false,text:cause instanceof Error?cause.message:'Report non vérifié. Relis le planning.'});})
      .finally(()=>{
        if(controller.signal.aborted)return;
        postRequest.current=null;setPostponeBusy(false);setPostponeChoice(null);setRefreshing(true);setReload(value=>value+1);
      });
  }
  const postponementProps={
    postponeChoice,postponeBusy,canPostpone:!refreshing&&!error,
    onPostpone:(course:PlanningCourse,suggestion:PlanningSuggestion)=>{
      if(!planning||refreshing||error||!suggestion.postponement)return;
      setPostponeMessage(null);setPostponeChoice({courseId:course.id,notionId:suggestion.notion.id,title:suggestion.notion.title,
        timeZone:planning.timeZone,choice:suggestion.postponement});
    },
    onConfirm:confirmPostponement,onCancel:()=>setPostponeChoice(null),
  };
  function clearSelection(){setSelected(new Set());setRecap(false);}
  function useExamPlan(){
    if(!examPlanResult?.ok)return;
    const payload=toExamSessionSelection(examPlanResult.plan);
    if(!payload)return;
    if(onUseSelection(payload))setExamRecap(false);
  }

  return <section className="panel my-revisions" aria-labelledby="mes-revisions" aria-busy={refreshing}>
    <div className="split"><div><p className="section-kicker">Planning de révision</p><h2 id="mes-revisions">Mes révisions</h2></div>
      {planning&&<time className="planning-today" dateTime={planning.referenceDate}>Aujourd’hui : {civilDate(planning.referenceDate)}</time>}
    </div>
    {completedRecall&&<section aria-labelledby="updated-review-dates" className="planning-course">
      <h3 id="updated-review-dates">Prochaines révisions de cette séance</h3>
      <p>{completedRecall.course.name} · Dates actuelles pour les notions de cette séance, à partir de tes dernières réponses.</p>
      {refreshing?<p role="status">Recalcul des dates…</p>:error?<p>Dates indisponibles. Relance le calcul ci-dessous.</p>:
        currentDates.length?<ul>{currentDates.map(suggestion=><li key={suggestion.notion.id}>
          <strong>{suggestion.notion.title}</strong> · <time dateTime={suggestion.dueOn}>{civilDate(suggestion.dueOn)}</time> · {suggestion.reason.label}
        </li>)}</ul>:<p>Aucune prochaine date n’est encore disponible pour ces notions.</p>}
      <p>Pour préparer une autre séance, sélectionne les notions dans le planning ci-dessous. Rien ne démarre automatiquement.</p>
    </section>}
    <button type="button" className="secondary" disabled={refreshing||postponeBusy} onClick={()=>{setPostponeChoice(null);setRefreshing(true);setReload(value=>value+1);}}>Recalculer le planning</button>
    {postponeMessage&&<p className="notice" role={postponeMessage.ok?'status':'alert'}>{postponeMessage.text}</p>}
    <p>Consulte les notions dues ou à venir. Rien ne démarre tant que tu parcours ou sélectionnes ce planning.</p>
    {selectionCourse&&<p className="notice" role="status">Sélection en cours pour {selectionCourse.name}. Efface-la pour choisir des notions d’un autre cours.</p>}
    {!planning&&!error&&<p className="notice" role="status"><span className="spinner" aria-hidden="true"/>Chargement du planning…</p>}
    {error&&<div className="notice notice-error" role="alert"><p>{error}</p><button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>Réessayer</button></div>}
    {planning&&planning.courses.length===0&&<p className="revision-muted">Aucune notion disponible avec une date de création exploitable.</p>}
    {planning&&planning.courses.length>0&&<div className="ws-grid planning-tools">
      <ToolCard icon={GraduationCap} tone="sun" title="Avant un examen"
        action={<button type="button" className={examOpen?'secondary':'primary'} aria-expanded={examOpen} aria-controls="plan-examen-tool" onClick={()=>setExamOpen(value=>!value)}>
          {examOpen?'Fermer le plan d’examen':'Préparer un examen'}</button>}>
        <p>Un cours, une date : jusqu’à 8 notions ciblées avant le jour J.</p>
      </ToolCard>
      <ToolCard icon={Repeat} tone="ok" title="Entretenir mes acquis"
        action={<button type="button" className={upkeepOpen?'secondary':'primary'} aria-expanded={upkeepOpen} aria-controls="entretien-tool" onClick={()=>setUpkeepOpen(value=>!value)}>
          {upkeepOpen?'Fermer l’entretien':'Entretenir mes connaissances'}</button>}>
        <p>Jusqu’à 5 notions d’un cours, dues ou prévues dans les 7 prochains jours.</p>
      </ToolCard>
    </div>}
    <div id="plan-examen-tool" hidden={!examOpen}>
    {planning&&planning.courses.length>0&&<section className="planning-course" aria-labelledby="plan-examen">

      <header><h3 id="plan-examen">Avant examen</h3><p>Choisis explicitement un cours et une date d’examen pour préparer jusqu’à 8 notions ciblées.</p></header>
      <div className="revision-actions">
        <div><label htmlFor="exam-course">Cours</label>
          <select id="exam-course" value={examCourseId} onChange={event=>{setExamCourseId(event.target.value);setExamRecap(false);}}>
            <option value="">Choisir un cours…</option>
            {planning.courses.map(course=><option key={course.id} value={course.id}>{course.name} ({course.domainName})</option>)}
          </select>
        </div>
        <div><label htmlFor="exam-date">Date d’examen</label>
          <input id="exam-date" type="date" min={planning.referenceDate} value={examDate} onChange={event=>{setExamDate(event.target.value);setExamRecap(false);}}/>
        </div>
        {(examCourseId||examDate)&&<button type="button" className="secondary" onClick={()=>{setExamCourseId('');setExamDate('');setExamRecap(false);}}>Effacer</button>}
      </div>
      {examCourseId&&!examDate&&<p className="revision-muted">Choisis maintenant une date d’examen (aujourd’hui ou future).</p>}
      {!examCourseId&&examDate&&examDateCheck&&!examDateCheck.ok&&<div className="notice notice-error" role="alert"><p>{examDateCheck.message}</p></div>}
      {!examCourseId&&examDate&&examDateCheck?.ok&&<p className="revision-muted">Choisis maintenant un cours pour afficher son plan d’examen.</p>}
      {examPlanResult&&!examPlanResult.ok&&<div className="notice notice-error" role="alert"><p>{examPlanResult.message}</p></div>}
      {examPlanResult?.ok&&examPlanResult.plan.items.length===0&&<div>
        <p className="revision-muted">Aucune notion de {examPlanResult.plan.course.name} ({examPlanResult.plan.course.domainName}) n’est due ou prévue d’ici le {civilDate(examPlanResult.plan.examDate)}.</p>
        <p className="revision-muted">{examPlanResult.plan.scopeNote}</p>
      </div>}
      {examPlanResult?.ok&&examPlanResult.plan.items.length>0&&<div>
        <p><strong>{examPlanResult.plan.course.name}</strong> ({examPlanResult.plan.course.domainName}) — examen le <time dateTime={examPlanResult.plan.examDate}>{civilDate(examPlanResult.plan.examDate)}</time> · {examPlanResult.plan.items.length} notion(s) proposée(s) (8 maximum).</p>
        <p className="revision-muted">{examPlanResult.plan.masteryDisclaimer}</p>
        {!examPlanResult.plan.meetsRecommendedMinimum&&<p className="revision-muted">Moins de {EXAM_PLAN_MIN_NOTIONS} notions répondent aux critères avant cette date ; aucune autre notion n’est ajoutée automatiquement.</p>}
        {examPlanResult.plan.notSelectedBeforeExamCount>0&&<p className="revision-muted">{examPlanResult.plan.notSelectedBeforeExamCount} autre(s) notion(s) prévue(s) avant l’examen ne sont pas sélectionnées automatiquement.</p>}
        <p className="revision-muted">{examPlanResult.plan.scopeNote}</p>
        <ul className="planning-suggestions">{examPlanResult.plan.items.map(item=><li key={item.notion.id}>
          <div><h4>{item.notion.title}</h4>
            <p><time dateTime={item.dueOn}>{civilDate(item.dueOn)}</time> · {item.reasons.map(reason=>reason.label).join(' · ')}</p>
            {item.result&&<p className="planning-evidence">Dernier résultat : {item.result.outcome==='remembered'?'rappelée':item.result.outcome==='hesitated'?'avec hésitation':'à revoir'}, le {civilDate(item.result.occurredOn)}.</p>}
          </div>
        </li>)}</ul>
        {!examRecap&&<div className="revision-actions">
          <button type="button" className="primary" onClick={()=>{setRecap(false);setExamRecap(true);}}>Voir le récapitulatif du plan ({examPlanResult.plan.items.length})</button>
        </div>}
        {examRecap&&<section className="revision-recap planning-recap" aria-labelledby="recap-exam-planning">
          <h4 id="recap-exam-planning">Récapitulatif du plan d’examen</h4>
          <p>Cette sélection pour {examPlanResult.plan.course.name} n’est pas enregistrée et ne démarre aucune question. Transfère-la pour préparer la session avant de la démarrer explicitement.</p>
          <ul>{examPlanResult.plan.items.map(item=><li key={item.notion.id}><strong>{item.notion.title}</strong> — {examPlanResult.plan.course.name}, {civilDate(item.dueOn)}</li>)}</ul>
          <div className="revision-actions">
            <button type="button" className="primary" onClick={useExamPlan}>Transférer vers le récapitulatif de session</button>
            <button type="button" className="secondary" onClick={()=>setExamRecap(false)}>Modifier la date ou le cours</button>
          </div>
        </section>}
      </div>}
    </section>}
    </div>
    <div id="entretien-tool" hidden={!upkeepOpen}>
    {planning&&planning.courses.length>0&&<RevisionMaintenance planning={planning} onPrepare={chosen=>{
      const transferred=onUseSelection(chosen);
      if(transferred){setRecap(false);setExamRecap(false);}
      return transferred;
    }}/>}
    </div>
    {planning&&<RevisionRecallSignal planning={planning} onPrepare={(courseId,notionIds)=>{
      if(onUseSelection({courseId,notionIds})){setRecap(false);setExamRecap(false);}
    }}/>}
    {planning&&planning.courses.map(course=><article className="planning-course" key={course.id}>
      <header className="planning-course-head"><div><h3>{course.name}</h3><p>{course.domainName}</p></div>
        {/* E16-US15: one action per course: review what is due now (pick or postpone single notions below). */}
        {(()=>{
          // A session takes at most 64 notions (API); one click reviews the first due batch, the oldest first.
          const due=course.dueSuggestions,batch=due.slice(0,courseBatch);
          const count=due.length>batch.length?batch.length+' sur '+due.length:String(due.length);
          return <button type="button" className="primary" disabled={!due.length}
            aria-label={due.length?'Réviser '+course.name+' ('+(due.length>batch.length?count+' notions':duePhrase(due.length,due.filter(item=>item.reason.kind==='new-notion').length))+')':'Réviser '+course.name+' : aucune notion à revoir maintenant'}
            onClick={()=>{if(onUseSelection({courseId:course.id,notionIds:batch.map(item=>item.notion.id)})){clearSelection();setExamRecap(false);}}}>
            <Play aria-hidden="true"/>Réviser{due.length?' ('+count+')':''}</button>;
        })()}
      </header>
      {/* E16-US15: the notion by notion detail (select, postpone) stays one click away so the planning reads by course. */}
      <details className="planning-detail" open={openDetails.has(course.id)} onToggle={event=>{
        const open=event.currentTarget.open;
        setOpenDetails(previous=>{if(previous.has(course.id)===open)return previous;const next=new Set(previous);if(open)next.add(course.id);else next.delete(course.id);return next;});
      }}><summary>Détail des notions : {course.dueSuggestions.length} à réviser, {course.upcomingSuggestions.length} à venir</summary>
      <div className="planning-columns">
        <section aria-labelledby={`due-${course.id}`}><h4 id={`due-${course.id}`}>À réviser maintenant <span className="count">{course.dueSuggestions.length}</span></h4>
          <SuggestionList course={course} suggestions={course.dueSuggestions} selected={selected} selectionCourseId={selectionCourse?.id??''} onToggle={toggle} {...postponementProps}/></section>
        <section aria-labelledby={`upcoming-${course.id}`}><h4 id={`upcoming-${course.id}`}>À venir <span className="count">{course.upcomingSuggestions.length}</span></h4>
          <SuggestionList course={course} suggestions={course.upcomingSuggestions} selected={selected} selectionCourseId={selectionCourse?.id??''} onToggle={toggle} {...postponementProps}/></section>
      </div>
      </details>
    </article>)}
    {planning&&<div className="planning-footer">
      <button type="button" className="primary" disabled={!selection.length} onClick={()=>{setExamRecap(false);setRecap(true);}}>Voir le récapitulatif ({selection.length})</button>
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
