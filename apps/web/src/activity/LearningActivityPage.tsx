import {useEffect,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {activityReadingHref,listLearningActivity,type ReadingEvent} from './learning-activity';
import './learning-activity.css';

type State={kind:'loading'}|{kind:'ready';events:ReadingEvent[]}|{kind:'failure'};
const dateTime=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});

function EventTime({value}:{value:string}){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?<span>Date indisponible</span>:<time dateTime={value}>{dateTime.format(date)}</time>;
}

export function LearningActivityPage(){
  const [state,setState]=useState<State>({kind:'loading'}),[revision,reload]=useState(0);
  useEffect(()=>{
    const request=new AbortController();
    setState({kind:'loading'});
    void listLearningActivity(request.signal)
      .then(events=>{if(!request.signal.aborted)setState({kind:'ready',events});})
      .catch(()=>{if(!request.signal.aborted)setState({kind:'failure'});});
    return ()=>request.abort();
  },[revision]);
  return <section className="learning-activity" aria-labelledby="learning-activity-title">
    <header className="panel activity-header">
      <Link to="/domains" className="secondary">Retour aux domaines</Link>
      <p className="eyebrow"><span aria-hidden="true"/>Espace d’apprentissage</p>
      <h1 id="learning-activity-title">Historique d’activité</h1>
      <p>Retrouve les lectures de cours et de notions que tu as explicitement consignées. Ouvrir une page ne crée pas d’entrée.</p>
      <p>Les notes, imports, évaluations et révisions ne sont pas encore suivis dans ce pilote.</p>
    </header>
    <section className="panel" aria-labelledby="recent-reading-title">
      <h2 id="recent-reading-title">Lectures enregistrées</h2>
      {state.kind==='loading'&&<p role="status" className="notice">Chargement de l’historique…</p>}
      {state.kind==='failure'&&<div role="alert" className="notice notice-error">
        <p>Impossible de charger l’historique des lectures.</p>
        <button type="button" className="secondary" onClick={()=>reload(v=>v+1)}>Réessayer</button>
      </div>}
      {state.kind==='ready'&&(state.events.length===0?
        <div className="activity-empty">
          <p>Aucune lecture enregistrée pour le moment.</p>
          <p>Ouvre un cours ou une notion et utilise l’action qui permet de consigner ta lecture.</p>
          <Link className="primary" to="/domains">Choisir un cours à lire</Link>
        </div>:
        <>
          <p className="activity-limit">Dernières lectures enregistrées, les plus récentes en premier (50 maximum).</p>
          <ol className="activity-entries" aria-label="Lectures consignées">{state.events.map(event=>
            <li key={event.id} className="activity-entry">
              <div><p className="activity-type">{event.target.kind==='course'?'Cours':'Notion'}</p>
                <h3>{event.title}</h3>
                <EventTime value={event.occurredAt}/>
              </div>
              <a className="secondary" href={activityReadingHref(event.target)}
                aria-label={'Reprendre la lecture de '+event.title}>Reprendre la lecture</a>
            </li>)}
          </ol>
        </>)}
    </section>
  </section>;
}
