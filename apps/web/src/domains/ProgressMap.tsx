import {Link,useNavigate} from '@tanstack/react-router';
import {useEffect,useState} from 'react';
import {domainRequest} from './domain-model';
import {themeOf,themes,type GamificationTheme} from './gamification-theme';
import {Decorations} from './Shop';
import {masteryStates,type MasteryState} from './learning-evidence-model';
import {onPreferencesSaved,readLearningPreferences} from './learning-preferences-model';
import {mapStateOrder,progressShare,type MapSummary,type ProgressMapData} from './progress-map-model';

export type MapFocus={domainId?:string;courseId?:string;chapterId?:string};

function Meter({summary}:{summary:MapSummary}){
  const share=progressShare(summary);
  return <span className="map-meter" title={summary.notions?share+' % maîtrisé':'Aucune notion'}>
    <span className="map-meter-bar" aria-hidden="true"><span style={{width:share+'%'}}/></span>
    {summary.notions?<> {summary.mastered} / {summary.notions} maîtrisée{summary.mastered>1?'s':''}{summary.fragile?' · '+summary.fragile+' fragile'+(summary.fragile>1?'s':''):''}</>:' aucune notion'}
  </span>;
}

/**
 * E14-US10: the library as a navigable map. Domains open onto courses, courses onto a trail of chapters, and a chapter
 * onto its notions, each coloured by its mastery state. The open place is kept in the address, so a reload or a
 * shared link returns to it. Read-only: opening the map never records anything.
 */
export function ProgressMap({focus}:{focus:MapFocus}){
  const navigate=useNavigate();
  const [data,setData]=useState<ProgressMapData|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  const [theme,setTheme]=useState<GamificationTheme>('classic');
  useEffect(()=>{
    const c=new AbortController();setData(null);setError('');
    void domainRequest<ProgressMapData>('/api/progress/map',c.signal).then(value=>{if(!c.signal.aborted)setData(value);})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Carte de progression indisponible.');});
    return ()=>c.abort();
  },[attempt]);
  useEffect(()=>{
    const c=new AbortController();
    void readLearningPreferences(c.signal).then(value=>{if(!c.signal.aborted)setTheme(themeOf(value.theme));}).catch(()=>{});
    const stop=onPreferencesSaved(value=>setTheme(themeOf(value.theme)));
    return ()=>{c.abort();stop();};
  },[]);
  const words=themes[theme];
  const go=(next:MapFocus)=>void navigate({to:'/carte',search:next,replace:true});
  const domain=data?.domains.find(item=>item.domainId===focus.domainId);
  const course=domain?.courses.find(item=>item.courseId===focus.courseId);
  const chapter=course?.chapters.find(item=>item.chapterId===focus.chapterId);
  return <section className="panel progress-map" aria-labelledby="progress-map-title">
    <h1 id="progress-map-title">{words.map}</h1>
    <Decorations where="la carte"/>
    <p>Choisis un domaine, puis un cours et un chapitre pour voir où en est chaque notion. Clique sur une notion pour l’ouvrir.</p>
    <details className="map-legend"><summary>Règle de la carte</summary>
      <ul className="map-states">{mapStateOrder.map(state=><li key={state}><span className={'map-dot map-'+state} aria-hidden="true"/>{masteryStates[state]}</li>)}</ul>
      <p>L’état d’une notion vient du modèle de maîtrise : il change avec tes réponses de révision et tes marques de lecture.
        Un chapitre est « {words.validated.toLowerCase()} » quand au moins 80 % de ses notions sont maîtrisées et que sa moyenne atteint 80.
        « {words.bossFlag} » signale un chapitre dont tu as réussi le défi. La carte ne fait que lire ta progression.</p>
    </details>
    {!data&&!error&&<p role="status">Chargement de la carte…</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Réessayer</button></div>}
    {data&&!data.domains.length&&<p>Ta bibliothèque est vide. <Link to="/domains" search={{domainId:undefined,courseId:undefined}}>Crée un premier domaine</Link> pour commencer ta carte.</p>}
    {data&&<>
      {data.truncated&&<p>Ta bibliothèque est grande : seules les {data.notionLimit} premières notions sont placées sur la carte. Les totaux comptent toutes les notions.</p>}
      <ul className="map-domains">{data.domains.map(item=>{
        const open=item.domainId===focus.domainId;
        return <li key={item.domainId} className={'map-domain'+(open?' is-open':'')}>
          <button type="button" aria-expanded={open} onClick={()=>go(open?{}:{domainId:item.domainId})}>
            <strong>{item.name}</strong> <Meter summary={item.summary}/>
          </button>
        </li>;
      })}</ul>
      {domain&&<section aria-label={'Cours du domaine '+domain.name} className="map-level">
        <h2>{domain.name}</h2>
        {!domain.courses.length&&<p>Ce domaine n’a pas encore de cours.</p>}
        <ul className="map-courses">{domain.courses.map(item=>{
          const open=item.courseId===focus.courseId;
          return <li key={item.courseId}>
            <button type="button" aria-expanded={open} className={open?'is-open':''} onClick={()=>go(open?{domainId:domain.domainId}:{domainId:domain.domainId,courseId:item.courseId})}>
              <strong>{item.name}</strong> <Meter summary={item.summary}/>
            </button>
          </li>;
        })}</ul>
      </section>}
      {domain&&course&&<section aria-label={'Chapitres du cours '+course.name} className="map-level">
        <h2>{course.name}</h2>
        <p><Link to="/domains/$domainId/courses/$courseId" params={{domainId:domain.domainId,courseId:course.courseId}} search={{sectionId:undefined}}>Ouvrir le cours</Link></p>
        {!course.chapters.length&&!course.looseNotions?.length&&<p>Ce cours n’a pas encore de chapitre.</p>}
        <ol className="map-trail">{course.chapters.map((item,index)=>{
          const open=item.chapterId===focus.chapterId;
          return <li key={item.chapterId} className={(item.validated?'is-validated ':'')+(open?'is-open':'')}>
            <button type="button" aria-expanded={open} onClick={()=>go(open?{domainId:domain.domainId,courseId:course.courseId}:{domainId:domain.domainId,courseId:course.courseId,chapterId:item.chapterId})}>
              <span className="map-step" aria-hidden="true">{index+1}</span>
              <strong>{item.name}</strong>
              <Meter summary={item.summary}/>
              {item.validated&&<span className="map-flag">{words.validated}</span>}
              {item.bossBeaten&&<span className="map-flag">{words.bossFlag}</span>}
            </button>
          </li>;
        })}</ol>
        {!!course.looseNotions?.length&&<NotionTiles title="Hors chapitre" domainId={domain.domainId} courseId={course.courseId} notions={course.looseNotions} total={course.looseNotions.length}/>}
      </section>}
      {domain&&course&&chapter&&<NotionTiles title={chapter.name} domainId={domain.domainId} courseId={course.courseId} notions={chapter.notions} total={chapter.summary.notions} limit={data.notionLimit}/>}
    </>}
  </section>;
}

function NotionTiles({title,domainId,courseId,notions,total,limit}:{title:string;domainId:string;courseId:string;total:number;limit?:number;notions:ProgressMapData['domains'][number]['courses'][number]['chapters'][number]['notions']}){
  return <section aria-label={'Notions : '+title} className="map-level">
    <h3>{title}</h3>
    {notions.length<total&&<p>{total-notions.length} notion{total-notions.length>1?'s':''} de ce chapitre dépasse{total-notions.length>1?'nt':''} la limite de {limit} notions placées sur la carte : ouvre le cours pour les voir.</p>}
    {!notions.length?total?null:<p>Aucune notion placée ici.</p>:<ul className="map-notions">{notions.map(notion=><li key={notion.notionId}>
      <Link className={'map-notion map-'+notion.state} to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
        params={{domainId,courseId,sectionId:notion.sectionId,notionId:notion.notionId}} search={{from:undefined}}>
        <span className={'map-dot map-'+notion.state} aria-hidden="true"/>
        <span>{notion.title}</span>
        <small>{masteryStates[notion.state as MasteryState]??notion.state}{notion.score!==null?' · '+notion.score+' / 100':''}</small>
      </Link>
    </li>)}</ul>}
  </section>;
}
