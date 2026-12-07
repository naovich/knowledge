import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';

import {
  loadRevisionHome,pauseRevision,prepareRevision,readRevisionSession,resumeRevision,startRevision,submitRevision,
  RevisionApiError,type ExerciseTurn,type RevisionCatalogCourse,type RevisionDashboard,type RevisionSession,
} from './revision-api';
import './revision.css';

type Home=RevisionDashboard&{courses:RevisionCatalogCourse[]};
type FocusTarget='landing'|'prompt'|'answer';
const dateFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const message=(error:unknown)=>error instanceof Error?error.message:'La révision n’a pas pu continuer. Réessaie.';
const validCourse=(id:string|undefined,courses:RevisionCatalogCourse[])=>courses.some(course=>course.id===id)?id!:'';

export function RevisionPage({initialCourseId}:{initialCourseId?:string}){
  const [home,setHome]=useState<Home|null>(null),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [courseId,setCourseId]=useState(''),[selected,setSelected]=useState<ReadonlySet<string>>(()=>new Set());
  const [recap,setRecap]=useState(false),[turn,setTurn]=useState<ExerciseTurn|null>(null),[revealed,setRevealed]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const creationId=useRef(''),submissionId=useRef(''),request=useRef<AbortController|null>(null);
  const routeCourse=useRef(initialCourseId),selectedCourse=useRef(''),focusTarget=useRef<FocusTarget|null>(null);
  const landingHeading=useRef<HTMLHeadingElement>(null),promptHeading=useRef<HTMLHeadingElement>(null),answerHeading=useRef<HTMLHeadingElement>(null);

  function resetDraft(){setSelected(new Set());setRecap(false);creationId.current='';submissionId.current='';}
  function resetForRoute(){
    request.current?.abort();request.current=null;setBusy(false);setTurn(null);setRevealed(false);resetDraft();setError('');setNotice('');
  }
  useEffect(()=>{
    const changed=routeCourse.current!==initialCourseId;
    routeCourse.current=initialCourseId;
    if(changed)resetForRoute();
    const abort=new AbortController();setLoading(true);setError('');
    void loadRevisionHome(abort.signal).then(result=>{
      if(abort.signal.aborted)return;
      setHome(result);setLoading(false);
      setCourseId(current=>initialCourseId!==undefined
        ?validCourse(initialCourseId,result.courses)
        :changed?result.courses[0]?.id||'':validCourse(current,result.courses)||result.courses[0]?.id||'');
    }).catch(cause=>{if(!abort.signal.aborted){setError(message(cause));setLoading(false);}});
    return()=>abort.abort();
  },[initialCourseId,reload]);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if(selectedCourse.current&&selectedCourse.current!==courseId)resetDraft();
    selectedCourse.current=courseId;
  },[courseId]);
  useLayoutEffect(()=>{
    const target=focusTarget.current;
    if(!target)return;
    focusTarget.current=null;
    (target==='landing'?landingHeading:target==='prompt'?promptHeading:answerHeading).current?.focus();
  });

  const course=useMemo(()=>home?.courses.find(item=>item.id===courseId),[home,courseId]);
  const selectedNotions=course?.notions.filter(notion=>selected.has(notion.id))??[];
  const unavailable=Boolean(home&&initialCourseId&&!validCourse(initialCourseId,home.courses)&&!courseId);

  function chooseCourse(id:string){setCourseId(id);resetDraft();setError('');}
  function toggle(id:string){setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});setRecap(false);creationId.current='';}
  function refresh(){setReload(value=>value+1);}
  async function run(operation:(signal:AbortSignal)=>Promise<void>){
    if(request.current)return;
    const abort=new AbortController();request.current=abort;setBusy(true);setError('');setNotice('');
    try{await operation(abort.signal);}catch(cause){if(!abort.signal.aborted)setError(message(cause));}
    finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }
  function showTurn(next:ExerciseTurn){focusTarget.current='prompt';setTurn(next);setRevealed(false);submissionId.current=crypto.randomUUID();}
  function leaveTurn(nextNotice:string){
    focusTarget.current='landing';setTurn(null);setRevealed(false);resetDraft();setError('');setNotice(nextNotice);refresh();
  }
  async function recoverAfterFailure(sessionId:string,cause:unknown,signal:AbortSignal){
    try{
      const latest=await readRevisionSession(sessionId,signal);
      const status=latest.status==='completed'?'terminée':latest.status==='paused'?'en pause':'ouverte';
      leaveTurn(`La réponse du serveur n’a pas été reçue. L’état le plus récent a été relu : session ${status}. Choisis explicitement une action pour continuer.`);
    }catch(recovery){
      if(recovery instanceof RevisionApiError&&recovery.status===404){
        leaveTurn('Cette session n’existe plus. Le tableau de bord a été rechargé.');
      }else if(!signal.aborted)setError(`${message(cause)} Impossible de relire l’état actuel. Réessaie la lecture ou retourne au tableau de bord.`);
    }
  }
  async function openSession(session:RevisionSession,signal:AbortSignal){
    try{showTurn(session.status==='preparation'?await startRevision(session,signal):await resumeRevision(session,signal));}
    catch(cause){await recoverAfterFailure(session.id,cause,signal);}
  }
  function continueSession(session:RevisionSession){void run(signal=>openSession(session,signal));}
  function begin(){
    if(!course||!selectedNotions.length)return;
    if(!creationId.current)creationId.current=crypto.randomUUID();
    void run(async signal=>{
      const session=await prepareRevision(creationId.current,course.id,selectedNotions.map(notion=>notion.id),signal);
      if(session.status==='completed'){resetDraft();setNotice('Cette session est déjà terminée et figure dans l’historique.');refresh();return;}
      await openSession(session,signal);
    });
  }
  function assess(value:'remembered'|'missed'){
    if(!turn||!revealed)return;
    if(!submissionId.current)submissionId.current=crypto.randomUUID();
    void run(async signal=>{
      try{
        const result=await submitRevision(turn.session,turn.exercise.id,submissionId.current,value,signal);
        if(result.session.status==='completed')leaveTurn('Session terminée. Elle apparaît maintenant dans l’historique.');
        else if(result.nextExercise)showTurn({session:result.session,exercise:result.nextExercise});
      }catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function pause(){
    if(!turn)return;
    void run(async signal=>{
      try{await pauseRevision(turn.session,signal);leaveTurn('Session mise en pause. Tu peux la reprendre depuis les sessions ouvertes.');}
      catch(cause){await recoverAfterFailure(turn.session.id,cause,signal);}
    });
  }
  function retryCurrentState(){if(turn)void run(signal=>recoverAfterFailure(turn.session.id,new Error('Lecture demandée.'),signal));}
  function returnToDashboard(){leaveTurn('Aucune nouvelle action n’a été envoyée. Relis la session ouverte avant de continuer.');}
  function reveal(){focusTarget.current='answer';setRevealed(true);}

  if(turn)return <section className="revision-page" aria-busy={busy}>
    <div className="revision-header"><div><p className="eyebrow"><span aria-hidden="true"/>Révision en cours</p><h1>{turn.session.course.name}</h1></div>
      <button type="button" className="secondary" disabled={busy} onClick={pause}>Mettre en pause</button></div>
    {error&&<div className="notice notice-error" role="alert"><p>{error}</p><div className="revision-actions">
      <button type="button" className="secondary" disabled={busy} onClick={retryCurrentState}>Relire l’état de la session</button>
      <button type="button" className="secondary" disabled={busy} onClick={returnToDashboard}>Retour au tableau de bord</button>
    </div></div>}
    <article className="panel flashcard" aria-labelledby="flashcard-prompt">
      <p className="revision-progress">Carte {turn.session.nextExerciseIndex+1} sur {turn.session.exerciseCount}</p>
      <h2 id="flashcard-prompt" ref={promptHeading} tabIndex={-1}>{turn.exercise.prompt}</h2>
      {!revealed?<button type="button" className="primary" disabled={busy} onClick={reveal}>Afficher la réponse</button>:<>
        <div className="flashcard-answer"><h3 ref={answerHeading} tabIndex={-1}>Réponse enregistrée</h3><p>{turn.exercise.answer}</p></div>
        <div className="revision-actions" aria-label="Auto-évaluation">
          <button type="button" className="secondary" disabled={busy} onClick={()=>assess('missed')}>À revoir</button>
          <button type="button" className="primary" disabled={busy} onClick={()=>assess('remembered')}>Je m’en souvenais</button>
        </div>
      </>}
    </article>
  </section>;

  return <section className="revision-page" aria-busy={loading||busy}>
    <header className="revision-header"><div><p className="eyebrow"><span aria-hidden="true"/>Mémoire durable</p><h1 ref={landingHeading} tabIndex={-1}>Révision</h1><p>Choisis des notions existantes, puis démarre quand tu es prêt.</p></div></header>
    {notice&&<p className="notice" role="status">{notice}</p>}
    {unavailable&&<p className="notice notice-error" role="alert">Le cours demandé n’est pas disponible pour la révision. Il ne contient peut-être plus de notion utilisable. Choisis un autre cours ci-dessous.</p>}
    {error&&<p className="notice notice-error" role="alert">{error} <button type="button" className="secondary" onClick={refresh}>Recharger</button></p>}
    {loading&&<p className="notice" role="status"><span className="spinner" aria-hidden="true"/>Chargement des révisions…</p>}
    {home&&<div className="revision-grid">
      <div className="revision-stack">
        <section className="panel revision-form" aria-labelledby="nouvelle-revision">
          <div><p className="section-kicker">Nouvelle session</p><h2 id="nouvelle-revision">Choisir les notions</h2></div>
          {home.courses.length===0?<p className="revision-muted">Aucune carte utilisable. Complète d’abord le contenu d’une notion dans un cours.</p>:<>
            <label htmlFor="revision-course"><strong>Cours</strong></label>
            <select id="revision-course" value={courseId} disabled={busy} onChange={event=>chooseCourse(event.currentTarget.value)}>
              {unavailable&&<option value="">Choisir un cours disponible</option>}
              {home.courses.map(item=><option key={item.id} value={item.id}>{item.name} — {item.domainName}</option>)}
            </select>
            {course&&<fieldset><legend>Notions disponibles</legend>{course.notions.map(notion=><label key={notion.id}>
              <input type="checkbox" checked={selected.has(notion.id)} disabled={busy} onChange={()=>toggle(notion.id)}/>
              <span><strong>{notion.name}</strong><br/><small>{notion.sectionName}</small></span>
            </label>)}</fieldset>}
            {!recap?<button type="button" className="primary" disabled={!selected.size||busy} onClick={()=>setRecap(true)}>Voir le récapitulatif</button>:<div className="revision-recap">
              <h3>Récapitulatif</h3><p>{course?.name} · {selectedNotions.length} carte{selectedNotions.length>1?'s':''}</p>
              <ul>{selectedNotions.map(notion=><li key={notion.id}>{notion.name}</li>)}</ul>
              <div className="revision-actions"><button type="button" className="primary" disabled={busy} onClick={begin}>{busy?'Démarrage…':'Démarrer'}</button>
                <button type="button" className="secondary" disabled={busy} onClick={()=>setRecap(false)}>Modifier</button></div>
            </div>}
          </>}
        </section>
      </div>
      <aside className="revision-stack">
        <SessionList title="Sessions ouvertes" empty="Aucune session ouverte." sessions={home.openSessions} onContinue={continueSession} busy={busy}/>
        <SessionList title="Terminées récemment" empty="Aucune session terminée." sessions={home.completedSessions.slice(0,8)} busy={busy}/>
      </aside>
    </div>}
  </section>;
}

function SessionList({title,empty,sessions,onContinue,busy}:{title:string;empty:string;sessions:RevisionSession[];onContinue?:(session:RevisionSession)=>void;busy:boolean}){
  return <section className="panel revision-stack"><h2>{title}</h2>{sessions.length===0?<p className="revision-muted">{empty}</p>:<ul className="revision-list">
    {sessions.map(session=>{const action=session.status==='preparation'?'Démarrer':'Reprendre';const created=dateFormat.format(new Date(session.createdAt));return <li className="revision-session" key={session.id}><h3>{session.course.name}</h3>
      <p>{session.notions.map(notion=>notion.name).join(' · ')}</p>
      <p>{session.status==='completed'?'Terminée '+dateFormat.format(new Date(session.completedAt!)):`${session.nextExerciseIndex} sur ${session.exerciseCount} carte(s) enregistrée(s)`}</p>
      {session.status==='completed'&&<details><summary>Voir le bilan</summary>
        <p>Cartes enregistrées : {session.attempts.length}</p>
        <p>Retenues : {session.attempts.filter(attempt=>attempt.selfAssessment==='remembered').length}</p>
        <p>À revoir : {session.attempts.filter(attempt=>attempt.selfAssessment==='missed').length}</p>
      </details>}
      {onContinue&&<button type="button" className="secondary" aria-label={`${action} la session « ${session.course.name} », créée ${created}, référence ${session.id.slice(0,8)}`} disabled={busy} onClick={()=>onContinue(session)}>{action}</button>}
    </li>;})}
  </ul>}</section>;
}
