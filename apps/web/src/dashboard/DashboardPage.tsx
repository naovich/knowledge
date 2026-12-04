import {useEffect,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {detailLabels,feedbackLabels,formatLabels,goalLabels,languageLabels,levelLabels,paceLabels} from '../workspace/workspace-model';
import {readDashboard,type DashboardSnapshot,type RecentCourse} from './model';
import './dashboard.css';

type State={status:'loading'}|{status:'error';message:string}|{status:'ready';snapshot:DashboardSnapshot};
const dateFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer le tableau de bord. Réessaie.';
const formatDate=(raw:string)=>{
  const date=new Date(raw);
  return Number.isNaN(date.getTime())?'Date non disponible':dateFormat.format(date);
};

function ResumeCourse({course}:{course:RecentCourse}){
  const search=course.lastReadTarget.kind==='notion'
    ?{section:course.lastReadTarget.sectionId,notion:course.lastReadTarget.notionId}:{};
  return <li className="dashboard-recent-row">
    <div><h3>{course.name}</h3>
      <p>{course.lastReadTarget.kind==='notion'?'Notion marquée comme lue':'Cours marqué comme lu'} · <time dateTime={course.lastReadAt}>{formatDate(course.lastReadAt)}</time></p>
    </div>
    <Link className="secondary" to="/domains/$domainId/courses/$courseId/read" params={{domainId:course.domainId,courseId:course.courseId}}
      search={search} aria-label={'Reprendre '+course.name}>Reprendre</Link>
  </li>;
}

function Summary({snapshot}:{snapshot:DashboardSnapshot}){
  const {workspace,suggestion,recentCourses,availability}=snapshot;
  return <div className="dashboard-grid">
    <section className="panel dashboard-panel" aria-labelledby="dashboard-next">
      <h2 id="dashboard-next">Que faire maintenant ?</h2>
      <p>{suggestion.message}</p>
      <div className="dashboard-actions">
        {suggestion.kind==='choose_goal'?
          <Link className="primary" to="/workspace">Choisir mes objectifs</Link>:
          <Link className="primary" to="/domains">{suggestion.kind==='create_domain'?'Créer un domaine':suggestion.kind==='select_domain'?'Ouvrir mes domaines':'Choisir un cours à lire'}</Link>}
        <Link className="secondary" to="/learning-activity">Voir mon historique</Link>
      </div>
    </section>
    <section className="panel dashboard-panel" aria-labelledby="dashboard-recent">
      <h2 id="dashboard-recent">Cours récents</h2>
      <p>Cette liste repose sur les lectures que tu as explicitement marquées. Elle ne mesure pas ta maîtrise.</p>
      {recentCourses.length>0?<ul className="dashboard-recent">{recentCourses.map(course=>
        <ResumeCourse key={course.domainId+'/'+course.courseId} course={course}/>)}</ul>:
        <><p>Aucune lecture marquée pour le moment.</p>
          <Link to="/domains">Ouvrir un premier cours</Link></>}
    </section>
    <section className="panel dashboard-panel" aria-labelledby="dashboard-preferences">
      <h2 id="dashboard-preferences">Mes préférences</h2>
      <p>Espace : <strong>{workspace.name}</strong>{workspace.revision===0?' · Valeurs par défaut':''}</p>
      <dl className="dashboard-preferences">
        <dt>Niveau de départ</dt><dd>{workspace.startingLevel?levelLabels[workspace.startingLevel]:'Non renseigné'}</dd>
        <dt>Objectifs</dt><dd>{workspace.goals.length?workspace.goals.map(goal=>goalLabels[goal]).join(', '):'Aucun objectif choisi'}</dd>
        <dt>Formats</dt><dd>{workspace.formats.length?workspace.formats.map(format=>formatLabels[format]).join(', '):'Aucun format choisi'}</dd>
        <dt>Rythme</dt><dd>{paceLabels[workspace.pace]}</dd>
        <dt>Langue</dt><dd>{languageLabels[workspace.language]}</dd>
        <dt>Détail des explications</dt><dd>{detailLabels[workspace.detail]}</dd>
        <dt>Retour</dt><dd>{feedbackLabels[workspace.feedback]}</dd>
      </dl>
      <Link to="/workspace">Modifier les préférences dans Mon espace</Link>
    </section>
    <section className="panel dashboard-panel" aria-labelledby="dashboard-availability">
      <h2 id="dashboard-availability">Révisions et progression</h2>
      <p>Les données suivantes ne sont pas encore disponibles dans ce pilote.</p>
      <ul className="dashboard-availability">
        {([{key:'reviews',label:'Révisions'},{key:'fragilities',label:'Fragilités'},{key:'progression',label:'Progression'}] as const).map(({key,label})=>
          <li key={key}><h3>{label} : indisponible</h3><p>{availability[key].message}</p></li>)}
      </ul>
    </section>
  </div>;
}

export function DashboardPage(){
  const [state,setState]=useState<State>({status:'loading'}),[reload,setReload]=useState(0);
  const title=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void readDashboard(abort.signal).then(snapshot=>{
      if(!abort.signal.aborted)setState({status:'ready',snapshot});
    }).catch(error=>{
      if(!abort.signal.aborted)setState({status:'error',message:failure(error)});
    });
    return ()=>abort.abort();
  },[reload]);
  useEffect(()=>{title.current?.focus({preventScroll:true});},[]);
  const refresh=()=>{setState({status:'loading'});setReload(value=>value+1);};
  return <section className="knowledge-dashboard" aria-labelledby="titre-tableau">
    <header className="page-title">
      <p className="eyebrow"><span aria-hidden="true"/>Mon espace</p>
      <h1 id="titre-tableau" tabIndex={-1} ref={title}>Tableau de bord personnel</h1>
      <p>Reprends une lecture ou choisis la prochaine action utile.</p>
    </header>
    {state.status==='loading'?<p className="panel dashboard-panel" role="status">Chargement du tableau de bord…</p>:
      state.status==='error'?<div className="panel dashboard-panel">
        <p role="alert">{state.message}</p>
        <div className="dashboard-actions"><button type="button" className="secondary" onClick={refresh}>Recharger le tableau de bord</button>
          <Link to="/domains">Ouvrir les domaines</Link><Link to="/workspace">Mon espace</Link></div>
      </div>:<Summary snapshot={state.snapshot}/>}
  </section>;
}
