import {Reveal} from '../ui/Workshop';
import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError} from './domain-model';
import {targetLevels} from './course-model';
import {masteryStates,readLearningEvidence,setReadingMark,type LearningEvidence as Evidence} from './learning-evidence-model';
import type {NotionIdentity} from './notion-links-model';

const labels={remembered:'Retenu',hesitated:'Avec hésitation',missed:'Pas retenu'};
const events={'marked-read':'Marquée comme lue','unmarked-read':'Marquage lu annulé'};
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});

/** Every piece of local state (request, notice, error, revision) belongs to one exact notion. */
export function evidenceKey({domainId,courseId,sectionId,notionId}:NotionIdentity){
  return JSON.stringify([domainId,courseId,sectionId,notionId]);
}

/**
 * `canMark` is only granted where the learner is looking at this exact notion.
 * The keyed child is remounted whenever any part of the identity changes, even if the parent stays
 * mounted: the old instance's cleanup aborts its pending write and its late completion can no longer
 * touch the next notion's data, revision, notice or error.
 */
type MasteryListener=(mastery:Evidence['mastery'])=>void;
export function LearningEvidence({identity,canMark=false,onMastery,inline=false}:{identity:NotionIdentity;canMark?:boolean;onMastery?:MasteryListener;inline?:boolean}){
  return <NotionLearningEvidence key={evidenceKey(identity)} identity={identity} canMark={canMark} onMastery={onMastery} inline={inline}/>;
}

function NotionLearningEvidence({identity,canMark,onMastery,inline}:{identity:NotionIdentity;canMark:boolean;onMastery?:MasteryListener;inline:boolean}){
  const {domainId,courseId,sectionId,notionId}=identity;
  const [open,setOpen]=useState(inline),[reload,retry]=useState(0),[data,setData]=useState<Evidence|null>(null),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),[markError,setMarkError]=useState(''),[announce,setAnnounce]=useState('');
  const write=useRef<AbortController|null>(null),alive=useRef(true);
  const title=useId(),statusTitle=useId(),masteryTitle=useId();
  useEffect(()=>{
    alive.current=true;
    return ()=>{
      // Aborting only stops waiting: a write the server already applied stays applied and is never replayed.
      alive.current=false;write.current?.abort();write.current=null;
    };
  },[]);
  // Lets a parent showing the same notion's mastery (the prerequisite path) stay in step with this panel.
  const listener=useRef(onMastery);listener.current=onMastery;
  useEffect(()=>{if(data)listener.current?.(data.mastery);},[data]);
  useEffect(()=>{
    if(!open)return;
    // A write conflict message survives the reload it triggers (same notion only: the instance is keyed).
    const c=new AbortController();setData(null);setError('');
    readLearningEvidence({domainId,courseId,sectionId,notionId},c.signal).then(result=>{
      if(!c.signal.aborted&&alive.current)setData(result);
    }).catch(cause=>{if(!c.signal.aborted&&alive.current)setError(cause instanceof Error?cause.message:'Progression indisponible.');});
    return ()=>c.abort();
  },[open,reload,domainId,courseId,sectionId,notionId]);

  async function toggle(){
    if(!data||write.current)return;
    const read=data.reading.status!=='read',c=new AbortController();write.current=c;
    setBusy(true);setMarkError('');setAnnounce('');
    try{
      const reading=await setReadingMark({domainId,courseId,sectionId,notionId},read,data.reading.revision,c.signal);
      if(c.signal.aborted||!alive.current||write.current!==c)return;
      // The read mark also drives the "read" marker and, without counted answers, the state (as the server computes it).
      setData(current=>current&&current.courseId===courseId&&current.notionId===notionId?{...current,reading,mastery:{
        ...current.mastery,markers:{...current.mastery.markers,read:reading.status==='read'},
        state:current.mastery.evidenceCount?current.mastery.state:reading.status==='read'?'discovery':'not-started',
      }}:current);
      setAnnounce(reading.status==='read'?'Notion marquée comme lue.':'Marquage lu annulé.');
    }catch(cause){
      if(c.signal.aborted||!alive.current||write.current!==c)return;
      setMarkError(cause instanceof Error?cause.message:'Le marquage n’a pas été enregistré.');
      if(cause instanceof DomainApiError&&cause.code==='READING_MARK_CHANGED')retry(n=>n+1);
    }finally{if(alive.current&&write.current===c){write.current=null;setBusy(false);}}
  }

  const reading=data?.reading;
  return <Reveal inline={inline} className="domains-card" summary="Activité d’apprentissage" onOpen={setOpen}>
    {open&&<>
      {!data&&!error&&<p role="status">Chargement de l’activité…</p>}
      {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>retry(n=>n+1)}>Réessayer</button></div>}
      {data&&reading&&<section aria-labelledby={statusTitle} className="learning-statuses">
        <h2 id={statusTitle}>Statuts d’apprentissage</h2>
        <p>Chaque statut repose sur ses propres preuves. Les exercices simulés et les réponses non corrigées ne comptent jamais.</p>
        <dl>
          <dt>Lu</dt>
          <dd>{reading.status==='read'&&reading.since?<>Marquée comme lue par toi le <time dateTime={reading.since}>{date.format(new Date(reading.since))}</time>.</>
            :'Pas marquée comme lue.'} Déclaration personnelle : ni consulter la notion, ni le temps passé, ni un passage de livre, ni une flashcard ne la modifient.</dd>
          <dt>Compris</dt><dd>{data.mastery.markers.understood?'Oui : au moins une réponse juste ou un rappel « Retenu ».':'Pas encore de réponse juste ni de rappel « Retenu ».'}</dd>
          <dt>Appliqué</dt><dd>{data.mastery.markers.applied?'Oui : au moins une mise en ordre entièrement juste.':'Pas encore de mise en ordre entièrement juste.'}</dd>
          <dt>Maîtrisé</dt><dd>{data.mastery.state==='mastered'||data.mastery.state==='advanced'?'Oui ('+masteryStates[data.mastery.state].toLowerCase()+').':'Pas encore.'}</dd>
        </dl>
        {canMark&&<p>
          <button type="button" aria-pressed={reading.status==='read'} disabled={busy} aria-busy={busy} onClick={()=>void toggle()}>
            {reading.status==='read'?'Annuler le marquage lu':'Marquer comme lu'}
          </button>
        </p>}
        <p role="status">{announce}</p>
        {markError&&<p role="alert">{markError}</p>}
        {reading.history.total>0&&<details>
          <summary>Historique du marquage lu ({reading.history.total})</summary>
          <ul>{reading.history.recent.map((row,i)=><li key={row.at+'-'+i}>
            <time dateTime={row.at}>{date.format(new Date(row.at))}</time>{' · '+events[row.kind]}
          </li>)}</ul>
          {reading.history.total>reading.history.recent.length&&<p>Seuls les {reading.history.recent.length} derniers événements sont affichés ; les précédents restent conservés.</p>}
        </details>}
      </section>}
      {data&&<section aria-labelledby={masteryTitle} className="learning-mastery">
        <h2 id={masteryTitle}>Maîtrise</h2>
        <p>Niveau cible du cours : <strong>{targetLevels[data.targetLevel as keyof typeof targetLevels]??data.targetLevel}</strong>.</p>
        <p>État : <strong>{masteryStates[data.mastery.state]}</strong>{data.mastery.score===null?' · aucun score tant qu’aucune réponse ne compte.':<> · score <strong>{data.mastery.score} / 100</strong> sur {data.mastery.evidenceCount} réponse{data.mastery.evidenceCount===1?'':'s'} prise{data.mastery.evidenceCount===1?'':'s'} en compte.</>}</p>
        <p className="hint">Moyenne des 10 dernières réponses, les plus récentes pesant davantage ; un rappel déclaré compte pour moitié. Maîtrisée à partir de 80 avec au moins une réponse vérifiée, fragile sous 50 ou après deux échecs récents.</p>
        {data.mastery.history.length>0&&<details>
          <summary>Évolution du score ({data.mastery.history.length})</summary>
          <ol>{data.mastery.history.map((point,i)=><li key={point.at+'-'+i}>
            <time dateTime={point.at}>{date.format(new Date(point.at))}</time>{' · '+point.score+' / 100 · '+masteryStates[point.state]}
          </li>)}</ol>
        </details>}
      </section>}
      {data&&<section aria-labelledby={title}>
        <h2 id={title}>Rappels déclarés</h2>
        {data.recall.total?<><p>{data.recall.total} rappel{data.recall.total===1?'':'s'} déclaré{data.recall.total===1?'':'s'} après une flashcard. Ce n’est pas une note.</p>
          <ul>{data.recall.recent.map((row,i)=><li key={row.occurredAt+'-'+i}>
            <time dateTime={row.occurredAt}>{date.format(new Date(row.occurredAt))}</time>{' · '+labels[row.outcome]}
          </li>)}</ul></>:<p>Aucun rappel déclaré pour cette notion.</p>}
        <Link to="/revision" search={{courseId}}>Voir les révisions de ce cours</Link>
      </section>}
    </>}
  </Reveal>;
}
