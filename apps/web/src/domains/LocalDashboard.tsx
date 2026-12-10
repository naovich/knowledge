import {useEffect,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {loadRevisionHome} from '../revision-api';
import {loadRevisionPlanning,type RevisionPlanningDashboard} from '../revision-planning-api';
import {LocalOnboarding} from './LocalOnboarding';
import {LocalWorkspace} from './LocalWorkspace';
import {LocalActivityHistory} from './LocalActivityHistory';
import {ExperiencePoints} from './ExperiencePoints';
import {Decorations,Shop} from './Shop';

type Home=Awaited<ReturnType<typeof loadRevisionHome>>;
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const stamp=(value:string)=>{const parsed=new Date(value);return Number.isFinite(parsed.getTime())?date.format(parsed):'Date indisponible';};
const failed=(value:unknown)=>value instanceof Error?value.message:'Impossible de récupérer cette partie de ton espace.';
type Result<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};

export function LocalDashboard(){
  const [history,setHistory]=useState<Result<Home>>({state:'loading'}),[planning,setPlanning]=useState<Result<RevisionPlanningDashboard>>({state:'loading'});
  const [request,setRequest]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setHistory({state:'loading'});setPlanning({state:'loading'});
    void loadRevisionHome(c.signal).then(value=>{if(!c.signal.aborted)setHistory({state:'ready',value});})
      .catch(error=>{if(!c.signal.aborted)setHistory({state:'error',message:failed(error)});});
    void loadRevisionPlanning(c.signal).then(value=>{if(!c.signal.aborted)setPlanning({state:'ready',value});})
      .catch(error=>{if(!c.signal.aborted)setPlanning({state:'error',message:failed(error)});});
    return ()=>c.abort();
  },[request]);
  const home=history.state==='ready'?history.value:null;
  const liveCourses=new Map(home?.courses.map(course=>[course.id,course])??[]);
  const latest=[...(home?.completedSessions??[])].sort((a,b)=>(b.completedAt??b.updatedAt).localeCompare(a.completedAt??a.updatedAt));
  const recent=new Map<string,(typeof latest)[number]>();
  for(const session of latest)if(liveCourses.has(session.course.id)&&!recent.has(session.course.id))recent.set(session.course.id,session);
  const due=planning.state==='ready'?planning.value.courses.filter(course=>course.dueSuggestions.length>0):[];
  return <section className="domains-page local-dashboard" aria-labelledby="local-dashboard-title">
    <header className="domains-header">
      <div><h1 id="local-dashboard-title">Mon espace</h1><p>Ce qui a été fait et ce que tu peux reprendre dans le pilote local.</p><Decorations where="Mon espace"/></div>
      <div className="domains-actions"><a href="#knowledge-onboarding">Configurer mes débuts</a>
        <Link to="/domains" search={{domainId:undefined,courseId:undefined}}>Retour à la bibliothèque</Link></div>
    </header>
    {(history.state==='error'||planning.state==='error')&&<button type="button" onClick={()=>setRequest(value=>value+1)}>Réessayer le chargement</button>}
    <div className="local-dashboard-grid">
      <section className="domains-card" aria-labelledby="dashboard-open"><h2 id="dashboard-open">Révisions à reprendre</h2>
        {history.state==='loading'?<p role="status">Chargement des séances…</p>:history.state==='error'?<p role="alert">{history.message}</p>:
          !home?.openSessions.length?<p>Aucune séance ouverte. <Link to="/revision" search={{courseId:undefined}}>Choisir des notions à réviser</Link>.</p>:
          <ul>{home.openSessions.slice(0,5).map(session=><li key={session.id}>
            <strong>{session.course.name}</strong> · {session.status==='paused'?'En pause':session.status==='preparation'?'En préparation':'En cours'}
            {' · '}{session.nextExerciseIndex}/{session.exerciseCount} exercice{session.exerciseCount===1?'':'s'} enregistré{session.exerciseCount===1?'':'s'}.
          </li>)}
          </ul>}
        {Boolean(home?.openSessions.length)&&<Link to="/revision" search={{courseId:undefined}}>Retrouver mes séances ouvertes</Link>}
      </section>
      <section className="domains-card" aria-labelledby="dashboard-due"><h2 id="dashboard-due">À revoir aujourd’hui</h2>
        {planning.state==='loading'?<p role="status">Chargement des échéances…</p>:planning.state==='error'?<p role="alert">{planning.message}</p>:
          !due.length?<p>Aucune notion n’est due pour le moment.</p>:<ul>{due.slice(0,5).map(course=><li key={course.id}>
            <Link to="/revision" search={{courseId:course.id}}>{course.name}</Link> · {course.domainName} · {course.dueSuggestions.length} notion{course.dueSuggestions.length===1?'':'s'}.
          </li>)}</ul>}
      </section>
      <section className="domains-card" aria-labelledby="dashboard-recent"><h2 id="dashboard-recent">Cours récemment révisés</h2>
        {home&&(!recent.size?<p>Pas encore de cours révisé. <Link to="/domains" search={{domainId:undefined,courseId:undefined}}>Parcourir la bibliothèque</Link>.</p>:
          <ul>{[...recent.values()].slice(0,5).map(session=>{
            const course=liveCourses.get(session.course.id)!;
            return <li key={course.id}><Link to="/domains/$domainId/courses/$courseId" params={{domainId:course.domainId,courseId:course.id}}
              search={{sectionId:undefined}}>{course.name}</Link> · {course.domainName} · Dernière séance terminée le {stamp(session.completedAt??session.updatedAt)}.</li>;
          })}</ul>)}
        {history.state==='loading'&&<p role="status">Chargement de l’activité…</p>}
        {history.state==='error'&&<p>Historique indisponible.</p>}
      </section>
      <section className="domains-card" aria-labelledby="dashboard-activity"><h2 id="dashboard-activity">Activité vérifiée</h2>
        {home&&<><p>{home.completedSessions.length} séance{home.completedSessions.length===1?'':'s'} terminée{home.completedSessions.length===1?'':'s'}.</p>
          <p>Les séances terminées ne suffisent pas à calculer un score de maîtrise.</p></>}
        {history.state==='loading'&&<p role="status">Chargement de l’activité…</p>}
        {history.state==='error'&&<p>Activité indisponible.</p>}
        <Link to="/domains" search={{domainId:undefined,courseId:undefined}}>Voir les notions à revoir dans la bibliothèque</Link>
      </section>
      <ExperiencePoints/>
      <Shop/>
    </div>
    <LocalActivityHistory/>
    <LocalWorkspace/>
    <LocalOnboarding/>
  </section>;
}
