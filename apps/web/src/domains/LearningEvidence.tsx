import {Reveal} from '../ui/Workshop';
import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {Circle,CircleCheck} from 'lucide-react';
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
  const [detail,setDetail]=useState(false);
  const [busy,setBusy]=useState(false),[markError,setMarkError]=useState(''),[announce,setAnnounce]=useState('');
  const write=useRef<AbortController|null>(null),alive=useRef(true);
  const title=useId(),masteryTitle=useId();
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
  const marks:Array<[string,boolean,string]>=data&&reading?[
    ['Lue',reading.status==='read',''],
    ['Comprise',data.mastery.markers.understood,data.mastery.markers.understood?'Au moins une réponse juste.':'Il faut une réponse juste ou une carte « Retenue ».'],
    ['Appliquée',data.mastery.markers.applied,data.mastery.markers.applied?'Au moins une mise en ordre ou un cas pratique réussi.':'Il faut réussir une mise en ordre ou un cas pratique.'],
    ['Maîtrisée',data.mastery.state==='mastered'||data.mastery.state==='advanced',data.mastery.state==='mastered'||data.mastery.state==='advanced'?'Tes réponses sont régulièrement justes.':'Il faut des réponses justes régulières.'],
  ]:[];
  return <Reveal inline={inline} className="domains-card" summary="Où tu en es" onOpen={setOpen}>
    {open&&<>
      {!data&&!error&&<p role="status">Chargement de l’activité…</p>}
      {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>retry(n=>n+1)}>Réessayer</button></div>}
      {data&&reading&&<section aria-label="Statuts d’apprentissage" className="learning-statuses">
        <ul className="learning-marks">{marks.map(([name,on,why])=><li key={name} className={on?'is-on':undefined}>
          {on?<CircleCheck aria-hidden="true"/>:<Circle aria-hidden="true"/>}<strong>{name}<span className="visually-hidden">{on?' : oui':' : pas encore'}</span></strong>
          <small>{name!=='Lue'?why:reading.status==='read'&&reading.since?<>Depuis le <time dateTime={reading.since}>{date.format(new Date(reading.since))}</time>.</>:'C’est toi qui le dis.'}</small>
        </li>)}</ul>
        <div className="learning-actions">
          {canMark&&<button type="button" aria-pressed={reading.status==='read'} disabled={busy} aria-busy={busy} onClick={()=>void toggle()}>
            {reading.status==='read'?'Annuler le marquage lu':'Marquer comme lu'}
          </button>}
          <button type="button" className="ghost" aria-expanded={detail} aria-controls={title+'detail'} onClick={()=>setDetail(value=>!value)}>{detail?'Masquer le détail':'Voir le détail'}</button>
        </div>
        <p role="status">{announce}</p>
        {markError&&<p role="alert">{markError}</p>}
      </section>}
      {data&&reading&&<div id={title+'detail'} hidden={!detail} className="learning-detail">{detail&&<>
        <section aria-labelledby={masteryTitle}>
          <h3 id={masteryTitle}>Maîtrise</h3>
          <p>Niveau visé par le cours : <strong>{targetLevels[data.targetLevel as keyof typeof targetLevels]??data.targetLevel}</strong>.</p>
          <p>État : <strong>{masteryStates[data.mastery.state]}</strong>{data.mastery.score===null?' · aucun score tant qu’aucune réponse ne compte.':<> · score <strong>{data.mastery.score} / 100</strong> sur {data.mastery.evidenceCount} réponse{data.mastery.evidenceCount===1?'':'s'} prise{data.mastery.evidenceCount===1?'':'s'} en compte.</>}</p>
          <p className="muted">Le score est la moyenne de tes 10 dernières réponses, les plus récentes pesant davantage. Une carte jugée par toi compte pour moitié, une réponse corrigée par l’IA pour un peu plus. Une notion est maîtrisée à partir de 80 avec au moins une réponse vérifiée, fragile sous 50 ou après deux échecs récents.</p>
          {data.mastery.history.length>0&&<><h4>Évolution du score ({data.mastery.history.length})</h4>
            <ol>{data.mastery.history.map((point,i)=><li key={point.at+'-'+i}>
              <time dateTime={point.at}>{date.format(new Date(point.at))}</time>{' · '+point.score+' / 100 · '+masteryStates[point.state]}
            </li>)}</ol></>}
        </section>
        {reading.history.total>0&&<section aria-labelledby={title+'reading'}>
          <h3 id={title+'reading'}>Marquage lu ({reading.history.total})</h3>
          <ul>{reading.history.recent.map((row,i)=><li key={row.at+'-'+i}>
            <time dateTime={row.at}>{date.format(new Date(row.at))}</time>{' · '+events[row.kind]}
          </li>)}</ul>
          {reading.history.total>reading.history.recent.length&&<p>Seuls les {reading.history.recent.length} derniers événements sont affichés ; les précédents restent conservés.</p>}
        </section>}
        <section aria-labelledby={title}>
          <h3 id={title}>Tes rappels avec les cartes</h3>
          {data.recall.total?<ul>{data.recall.recent.map((row,i)=><li key={row.occurredAt+'-'+i}>
            <time dateTime={row.occurredAt}>{date.format(new Date(row.occurredAt))}</time>{' · '+labels[row.outcome]}
          </li>)}</ul>:<p>Aucune carte révisée pour cette notion.</p>}
          <Link to="/revision" search={{courseId}}>Voir les révisions de ce cours</Link>
        </section>
      </>}</div>}
    </>}
  </Reveal>;
}
