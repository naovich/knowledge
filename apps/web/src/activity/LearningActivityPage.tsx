import {useEffect,useState} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';
import {activityHistory,activityHref,activityKinds,type ActivityFilter,type ActivityKind,type History,type HistoryEvent} from './learning-activity';
import './learning-activity.css';

type State={kind:'loading'}|{kind:'ready';filter:ActivityKind|undefined;value:History}|{kind:'failure';filter:ActivityKind|undefined};
const dateTime=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const filterLabels:Record<ActivityKind,string>={reading:'Lectures',study_note:'Notes personnelles',source_import:'Imports de sources',revision:'Révisions manuelles'};

function EventTime({value}:{value:string}){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?<span>Date indisponible</span>:<time dateTime={value}>{dateTime.format(date)}</time>;
}
function RevisionDueDate({value}:{value:string}){
  // The due date is a civil calendar date, not a timestamp to shift by time zone.
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const [year,month,day]=value.split('-');
  return <p className="activity-context">Prochaine révision prévue : <time dateTime={value}>{day}/{month}/{year}</time></p>;
}
function action(event:HistoryEvent){
  switch(event.kind){
    case 'reading':return {type:event.target.kind==='course'?'Lecture · Cours':'Lecture · Notion',text:'Reprendre la lecture',label:'Reprendre la lecture de '+event.title};
    case 'study_note':return {type:'Note personnelle créée',text:'Ouvrir la note',label:'Ouvrir la note sur '+event.title};
    case 'revision':return {type:'Révision manuelle consignée',text:'Ouvrir la notion',label:'Ouvrir la notion '+event.title};
    case 'source_import':return {type:'Source importée',text:'Ouvrir la source',label:'Ouvrir la source '+event.title};
  }
}
function Entry({event}:{event:HistoryEvent}){
  const link=activityHref(event),info=action(event);
  return <li className="activity-entry">
    <div><p className="activity-type">{info.type}</p><h3>{event.title}</h3>
      <EventTime value={event.occurredAt}/>
      {event.kind==='revision'&&<>
        <p className="activity-context">Auto-déclaration : {event.assessment==='recalled'?'Je me suis souvenu':'À revoir'}. Ce n’est pas une évaluation.</p>
        <RevisionDueDate value={event.nextDueDate}/>
      </>}
      {event.kind==='source_import'&&event.target.context&&<p className="activity-context">{event.target.context}</p>}
    </div>
    {link?<a className="secondary" href={link} aria-label={info.label}>{info.text}</a>:<p className="activity-type">Élément indisponible</p>}
  </li>;
}
function EmptyHistory({kind}:{kind:ActivityKind|undefined}){
  if(kind==='reading')return <div className="activity-empty">
    <p>Aucune lecture enregistrée pour le moment.</p>
    <p>Ouvre un cours ou une notion et utilise l’action qui permet de consigner ta lecture.</p>
    <Link className="primary" to="/domains">Choisir un cours à lire</Link>
  </div>;
  if(kind==='study_note')return <div className="activity-empty"><p>Aucune note personnelle créée pour le moment.</p>
    <Link className="primary" to="/domains">Ouvrir un cours ou une notion</Link></div>;
  if(kind==='source_import')return <div className="activity-empty"><p>Aucune source importée pour le moment.</p>
    <Link className="primary" to="/sources" search={{context:undefined}}>Importer une source</Link></div>;
  if(kind==='revision')return <div className="activity-empty"><p>Aucune séance de révision manuelle consignée pour le moment.</p>
    <p>La planification seule ne crée aucune entrée dans l’historique.</p></div>;
  return <div className="activity-empty"><p>Aucune activité enregistrée pour le moment.</p>
    <p>Tu peux importer une source ou ouvrir un cours pour consigner une lecture ou créer une note.</p>
    <div className="reader-actions"><Link className="primary" to="/sources" search={{context:undefined}}>Importer une source</Link>
      <Link className="secondary" to="/domains">Choisir un cours</Link></div></div>;
}

export function LearningActivityPage({filter}:{filter:ActivityFilter}){
  const {kind}=filter,navigate=useNavigate();
  const [state,setState]=useState<State>({kind:'loading'}),[revision,reload]=useState(0);
  useEffect(()=>{
    const request=new AbortController();
    setState({kind:'loading'});
    void activityHistory(kind,request.signal)
      .then(value=>{if(!request.signal.aborted)setState({kind:'ready',filter:kind,value});})
      .catch(()=>{if(!request.signal.aborted)setState({kind:'failure',filter:kind});});
    return ()=>request.abort();
  },[kind,revision]);
  const current=state.kind!=='loading'&&state.filter===kind?state:null;
  return <section className="learning-activity" aria-labelledby="learning-activity-title">
    <header className="panel activity-header">
      <Link to="/workspace" className="secondary">Retour à mon espace</Link>
      <p className="eyebrow"><span aria-hidden="true"/>Espace d’apprentissage</p>
      <h1 id="learning-activity-title">Historique d’activité</h1>
      <p>Retrouve tes lectures explicitement consignées, tes créations de notes, tes imports de sources et tes révisions manuelles. Ouvrir une page ne crée pas d’entrée.</p>
      <p>Le texte des sources et le contenu des notes n’apparaissent pas ici. Les évaluations ne sont pas encore suivies dans ce pilote.</p>
    </header>
    <section className="panel activity-panel" aria-labelledby="recent-reading-title">
      <h2 id="recent-reading-title">{kind==='reading'?'Lectures enregistrées':kind?filterLabels[kind]:'Activités récentes'}</h2>
      <div className="field activity-filter"><label htmlFor="activity-kind">Type d’activité</label>
        <select id="activity-kind" value={kind??''} onChange={event=>{
          const filter=event.currentTarget.value as ActivityKind|'';
          void navigate({to:'/learning-activity',search:filter?{kind:filter}:{}});
        }}>
          <option value="">Toutes les activités</option>
          {activityKinds.map(type=><option key={type} value={type}>{filterLabels[type]}</option>)}
        </select>
      </div>
      {!current&&<p role="status" className="notice">Chargement de l’historique…</p>}
      {current?.kind==='failure'&&<div role="alert" className="notice notice-error">
        <p>Impossible de charger l’historique.</p>
        <button type="button" className="secondary" onClick={()=>reload(v=>v+1)}>Réessayer</button>
      </div>}
      {current?.kind==='ready'&&<>
        {current.value.partialKinds.length>0&&<p role="status" className="notice notice-warning">
          Historique partiel : {current.value.partialKinds.map(type=>filterLabels[type]).join(', ')}.
        </p>}
        {current.value.events.length===0
          ?current.value.partialKinds.length>0?<p>Aucun événement n’a pu être affiché. Tu peux réessayer.</p>:<EmptyHistory kind={kind}/>
          :<>
            <p className="activity-limit">Événements les plus récents en premier (50 maximum).</p>
            <ol className="activity-entries" aria-label={kind==='reading'?'Lectures consignées':'Activités consignées'}>
              {current.value.events.map(event=><Entry key={event.id} event={event}/>)}
            </ol>
          </>}
        {current.value.truncated&&<p className="notice">D’autres événements existent. Choisis un type d’activité pour affiner la liste.</p>}
      </>}
    </section>
  </section>;
}
