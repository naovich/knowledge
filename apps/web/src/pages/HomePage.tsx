import {Link} from '@tanstack/react-router';
import {Flame,Inbox,Pause,Play,Sparkles} from 'lucide-react';
import {domainRequest} from '../domains/domain-model';
import type {ExperiencePointsData} from '../domains/ExperiencePoints';
import {softStreak} from '../domains/streak-model';
import {loadRevisionPlanning} from '../revision-planning-api';
import {loadRevisionHome} from '../revision-api';
import {duePhrase} from '../revision-quick';
import {usePendingProposals} from '../proposals/proposals-api';
import {SkyArt} from '../ui/Sky';
import {EmptyState,ErrorState,LoadingState} from '../ui/States';
import {chapterState,courseToResume,coursesOf,loadProgressMap,plural,resumeSection,useLoad} from '../ui/data';
import './pages.css';

/** E16-US05: the home page answers "what do I do now?" with at most three blocks. */
export function HomePage(){
  const [map,reload]=useLoad(loadProgressMap);
  const [planning]=useLoad(loadRevisionPlanning);
  const [revisions,reloadRevisions]=useLoad(loadRevisionHome);
  const [xp]=useLoad(signal=>domainRequest<ExperiencePointsData>('/api/progress/xp',signal));
  const pending=usePendingProposals();
  if(map.state==='loading')return <div className="page"><h1>Bonjour</h1><LoadingState>Préparation de ton accueil…</LoadingState></div>;
  if(map.state==='error')return <div className="page"><h1>Bonjour</h1><ErrorState retry={reload}>{map.message}</ErrorState></div>;
  const courses=coursesOf(map.value);
  const streak=xp.state==='ready'?softStreak(xp.value.activity??[]):null;
  const level=xp.state==='ready'?xp.value.level:null;
  if(!courses.length)return <div className="page home">
    <h1>Bonjour</h1>
    <EmptyState illustration="sky" title="Ton ciel est encore vide"
      action={<div className="row center"><Link to="/creer" className="primary big">Créer mon premier cours</Link>
        <Link to="/reglages" search={{section:'apprentissage'}} className="secondary">Régler mes préférences</Link></div>}>
      Dépose un document ou choisis un sujet : chaque notion apprise allumera une étoile.
    </EmptyState>
  </div>;
  const recent=xp.state==='ready'?[...xp.value.recent].sort((a,b)=>b.at.localeCompare(a.at)).map(item=>item.notionId):[];
  const course=courseToResume(courses,recent)!;
  const next=course.chapters.find(chapter=>chapterState(chapter)!=='done')??course.chapters[0];
  const due=planning.state==='ready'?planning.value.courses.filter(c=>c.dueSuggestions.length):[];
  const dueCount=due.reduce((sum,c)=>sum+c.dueSuggestions.length,0);
  const newCount=due.reduce((sum,c)=>sum+c.dueSuggestions.filter(item=>item.reason.kind==='new-notion').length,0);
  const pendingCount=pending??0;
  // E16-US18: sessions left open (paused or started) come back on the home page, where the day starts.
  const open=revisions.state==='ready'?revisions.value.openSessions:[];
  const finished=course.summary.notions>0&&course.summary.mastered>=course.summary.notions;
  return <div className="page home">
    <div className="row between wrap">
      <h1>Bonjour</h1>
      {(streak||level)&&<p className="home-stats"><Flame aria-hidden="true"/>
        <span>{streak?(streak.current?'Série de '+plural(streak.current,'jour'):'Pas encore de série'):''}{level?' · Niveau '+level:''}</span>
        <Link to="/progres">Voir mes progrès</Link></p>}
    </div>
    <section className="sky hero" aria-labelledby="home-resume">
      <SkyArt seed={course.courseId} stars={Math.max(course.summary.notions,3)} lit={course.summary.mastered} aside/>
      <p>{finished?'Cours terminé':'Reprendre '+course.name}</p>
      <h2 id="home-resume">{finished?course.name:next?.name??course.name}</h2>
      <p>{plural(course.summary.mastered,'étoile allumée','étoiles allumées')} sur {course.summary.notions}</p>
      <Link to="/domains/$domainId/courses/$courseId" params={{domainId:course.domainId,courseId:course.courseId}} search={{sectionId:finished?undefined:resumeSection(next)}} className="primary big">
        <Play aria-hidden="true"/>{finished?'Relire le cours':'Continuer'}</Link>
    </section>
    {open.length>0&&<section className="card home-block" aria-labelledby="home-open">
      <div><h2 id="home-open"><Pause aria-hidden="true"/>Révisions à reprendre</h2>
        <ul className="home-sessions">{open.slice(0,3).map(session=><li key={session.id}>
          <strong>{session.course.name}</strong> · {session.status==='paused'?'En pause':session.status==='preparation'?'En préparation':'En cours'}
          {' · '}{session.nextExerciseIndex}/{session.exerciseCount} exercice{session.exerciseCount===1?'':'s'} enregistré{session.exerciseCount===1?'':'s'}.
        </li>)}</ul></div>
      <Link to="/revision" search={{}} className="secondary">Retrouver mes séances ouvertes</Link>
    </section>}
    {revisions.state==='error'&&<ErrorState retry={reloadRevisions}>Tes séances ouvertes n’ont pas pu être lues : {revisions.message}</ErrorState>}
    {dueCount>0&&<section className="card home-block" aria-labelledby="home-due">
      <div><h2 id="home-due">{duePhrase(dueCount,newCount)} aujourd’hui</h2>
        <p className="muted">Dans {plural(due.length,'cours','cours')}. Une séance courte suffit.</p></div>
      <Link to="/revision" search={{}} className="primary">Réviser maintenant</Link>
    </section>}
    {pendingCount>0&&<section className="card home-block" aria-labelledby="home-proposals">
      <div><h2 id="home-proposals"><Inbox aria-hidden="true"/>{plural(pendingCount,'proposition à traiter','propositions à traiter')}</h2>
        <p className="muted">Des compléments et des remarques de l’IA sur tes cours attendent ton avis.</p></div>
      <Link to="/propositions" className="secondary">Voir les propositions</Link>
    </section>}
    {dueCount===0&&planning.state==='ready'&&<p className="muted home-calm"><Sparkles aria-hidden="true"/>Rien à revoir aujourd’hui : continue ton cours ou révise librement.</p>}
  </div>;
}
