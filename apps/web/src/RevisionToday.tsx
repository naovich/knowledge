import {Link} from '@tanstack/react-router';
import {Play,Sparkles} from 'lucide-react';
import {useEffect,useState} from 'react';
import {readRevisionHistory,type RevisionCatalogCourse,type RevisionSession} from './revision-api';
import {loadRevisionPlanning} from './revision-planning-api';
import {duePhrase,pickQuickSession,summarizeSession,type QuickSession,type SessionSummary} from './revision-quick';
import {courseToResume,coursesOf,loadProgressMap,plural,useLoad} from './ui/data';
import {SkyArt} from './ui/Sky';

/** E16-US08: « Réviser maintenant » starts today's due notions in the adaptive format, after saying how many exercises. */
export function RevisionToday({courses,refreshToken,busy,onStart}:{courses:RevisionCatalogCourse[];refreshToken:number;busy:boolean;
  onStart:(session:QuickSession)=>void}){
  const [quick,setQuick]=useState<QuickSession|null|undefined>(undefined),[failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
  const [map]=useLoad(loadProgressMap,[refreshToken]);
  useEffect(()=>{
    const abort=new AbortController();setQuick(undefined);setFailed(false);
    void loadRevisionPlanning(abort.signal).then(planning=>{if(!abort.signal.aborted)setQuick(pickQuickSession(planning,courses));})
      .catch(()=>{if(!abort.signal.aborted)setFailed(true);});
    return ()=>abort.abort();
  },[courses,refreshToken,retry]);
  if(failed)return <p className="notice notice-error" role="alert">La révision du jour n’a pas pu être calculée. Tes notions dues sont peut-être en attente.{' '}
    <button type="button" className="secondary" onClick={()=>setRetry(value=>value+1)}>Réessayer</button></p>;
  if(quick===undefined)return null;
  const resume=map.state==='ready'?courseToResume(coursesOf(map.value)):undefined;
  return <section className="sky revision-today" aria-labelledby="revision-today">
    <SkyArt seed="revision-today" stars={quick?Math.min(quick.notionIds.length+4,14):6} lit={quick?0:6} width={900} height={260} compact/>
    {quick?<div className="revision-today-body">
      <p className="eyebrow">Révision du jour</p>
      <h2 id="revision-today">{duePhrase(quick.notionIds.length,quick.newCount)} en {quick.courseName}</h2>
      <p>{plural(quick.notionIds.length,'exercice adapté','exercices variés')}{quick.totalDue>quick.notionIds.length?' · '+plural(quick.totalDue-quick.notionIds.length,'autre notion due','autres notions dues')+' pour une prochaine séance':''}</p>
      <button type="button" className="primary big" disabled={busy} onClick={()=>onStart(quick)}><Play aria-hidden="true"/>Réviser maintenant</button>
      {quick.ai&&<p><small>Le contenu de ces notions est envoyé à l’IA pour écrire les questions.</small></p>}
    </div>:<div className="revision-today-body">
      <p className="eyebrow">Révision du jour</p>
      <h2 id="revision-today">Rien à revoir aujourd’hui</h2>
      <p>Ta mémoire est à jour. Tu peux faire une révision libre ou avancer dans un cours.</p>
      <div className="row wrap">
        <a className="primary" href="#nouvelle-revision"><Sparkles aria-hidden="true"/>Révision libre</a>
        {resume&&<Link className="secondary" to="/domains/$domainId/courses/$courseId" params={{domainId:resume.domainId,courseId:resume.courseId}} search={{}}>
          Continuer « {resume.name} »</Link>}
      </div>
    </div>}
  </section>;
}

/** E16-US08: the end of a session, with its successes, the notions to review and what to do next. */
export function SessionEnd({session,onReview,onClose}:{session:RevisionSession;onReview:(selection:{courseId:string;notionIds:string[]})=>void;onClose:()=>void}){
  const [summary,setSummary]=useState<SessionSummary|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void readRevisionHistory(session.id,abort.signal).then(history=>{if(!abort.signal.aborted)setSummary(summarizeSession(history.entries));})
      .catch(()=>{/* the session is in the history; today's card stays below */});
    return ()=>abort.abort();
  },[session.id]);
  if(!summary||!summary.total)return null;
  const domainLess=session.course;
  return <section className="panel session-end" aria-labelledby="session-end">
    <p className="eyebrow">Séance terminée · {domainLess.name}</p>
    <h2 id="session-end">{summary.toReview.length?'Bien joué, encore un effort':'Toutes les étoiles brillent'}</h2>
    <div className="session-end-grid">
      <div><strong className="session-end-count">{summary.succeeded.length}</strong><span>{summary.succeeded.length>1?'notions réussies':'notion réussie'}</span>
        {!!summary.succeeded.length&&<ul aria-label="Notions réussies">{summary.succeeded.map(item=><li key={item.id}>{item.name}</li>)}</ul>}</div>
      <div><strong className="session-end-count">{summary.toReview.length}</strong><span>à revoir</span>
        {!!summary.toReview.length&&<ul aria-label="Notions à revoir">{summary.toReview.map(item=><li key={item.id}>{item.name}</li>)}</ul>}</div>
      {summary.written>0&&<div><strong className="session-end-count">{summary.written}</strong><span>{summary.written>1?'réponses rédigées':'réponse rédigée'}, sans correction</span></div>}
    </div>
    <div className="row wrap">
      {summary.toReview.length>0&&<button type="button" className="primary" onClick={()=>onReview({courseId:session.course.id,notionIds:summary.toReview.map(item=>item.id)})}>
        Revoir {summary.toReview.length>1?'ces notions':'cette notion'}</button>}
      <button type="button" className={summary.toReview.length?'secondary':'primary'} onClick={onClose}>Terminer</button>
    </div>
  </section>;
}
