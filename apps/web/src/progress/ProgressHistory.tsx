import {Link} from '@tanstack/react-router';
import {loadRevisionHome} from '../revision-api';
import {ExperiencePoints} from '../domains/ExperiencePoints';
import {LocalActivityHistory} from '../domains/LocalActivityHistory';
import {ErrorState,LoadingState} from '../ui/States';
import {plural,useLoad} from '../ui/data';

const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const stamp=(value:string)=>{const parsed=new Date(value);return Number.isFinite(parsed.getTime())?date.format(parsed):'Date indisponible';};

/** E16-US18: what used to live in « Mon espace » about past activity: verified sessions, recent courses, XP rules and history. */
export function ProgressHistory(){
  const [home,retry]=useLoad(loadRevisionHome);
  const value=home.state==='ready'?home.value:null;
  const live=new Map(value?.courses.map(course=>[course.id,course])??[]);
  const latest=[...(value?.completedSessions??[])].sort((a,b)=>(b.completedAt??b.updatedAt).localeCompare(a.completedAt??a.updatedAt));
  const recent=new Map<string,(typeof latest)[number]>();
  for(const session of latest)if(live.has(session.course.id)&&!recent.has(session.course.id))recent.set(session.course.id,session);
  return <div className="progress-history">
    {home.state==='loading'&&<LoadingState>Chargement de ton activité…</LoadingState>}
    {home.state==='error'&&<ErrorState retry={retry}>{home.message}</ErrorState>}
    {value&&<div className="progress-history-grid">
      <section className="card" aria-labelledby="history-activity"><h2 id="history-activity">Activité vérifiée</h2>
        <p>{plural(value.completedSessions.length,'séance terminée','séances terminées')}.</p>
        <p className="muted">Les séances terminées ne suffisent pas à calculer un score de maîtrise.</p>
      </section>
      <section className="card" aria-labelledby="history-recent"><h2 id="history-recent">Cours récemment révisés</h2>
        {!recent.size?<p>Pas encore de cours révisé. <Link to="/bibliotheque">Parcourir la bibliothèque</Link>.</p>:
          <ul>{[...recent.values()].slice(0,5).map(session=>{
            const course=live.get(session.course.id)!;
            return <li key={course.id}><Link to="/domains/$domainId/courses/$courseId" params={{domainId:course.domainId,courseId:course.id}}
              search={{sectionId:undefined}}>{course.name}</Link> · {course.domainName} · Dernière séance terminée le {stamp(session.completedAt??session.updatedAt)}.</li>;
          })}</ul>}
      </section>
    </div>}
    <ExperiencePoints variant="history"/>
    <LocalActivityHistory defaultOpen/>
  </div>;
}
