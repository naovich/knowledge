import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';
import {targetLevels} from './course-model';
import type {NotionIdentity} from './notion-links-model';

type Evidence={
  courseId:string;notionId:string;targetLevel:string;
  mastery:{state:'limited-evidence'|'no-confirmed-assessment';score:null};
  recall:{nature:'self-assessed-flashcard';total:number;recent:Array<{occurredAt:string;outcome:'remembered'|'hesitated'|'missed'}>};
};
const labels={remembered:'Retenu',hesitated:'Avec hésitation',missed:'Pas retenu'};
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});

export function LearningEvidence({identity}:{identity:NotionIdentity}){
  const {domainId,courseId,sectionId,notionId}=identity;
  const [open,setOpen]=useState(false),[reload,retry]=useState(0),[data,setData]=useState<Evidence|null>(null),[error,setError]=useState('');
  const title=useId();
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setData(null);setError('');
    const path='/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/sections/'+encodeURIComponent(sectionId)+'/notions/'+encodeURIComponent(notionId)+'/learning-evidence';
    domainRequest<Evidence>(path,c.signal).then(result=>{
      if(result.courseId!==courseId||result.notionId!==notionId||result.mastery.score!==null||result.recall.nature!=='self-assessed-flashcard')
        throw new Error('Résultat de progression non reconnu.');
      if(!c.signal.aborted)setData(result);
    }).catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Progression indisponible.');});
    return ()=>c.abort();
  },[open,reload,domainId,courseId,sectionId,notionId]);
  return <details className="domains-card" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Activité d’apprentissage</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>Rappels déclarés</h2>
      {!data&&!error&&<p role="status">Chargement de l’activité…</p>}
      {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>retry(n=>n+1)}>Réessayer</button></div>}
      {data&&<>
        <p>Niveau cible actuel du cours : <strong>{targetLevels[data.targetLevel as keyof typeof targetLevels]??data.targetLevel}</strong>.</p>
        <p><strong>Maîtrise non évaluée.</strong> Le niveau cible est un repère du cours, pas un niveau atteint.</p>
        {data.recall.total?<><p>{data.recall.total} rappel{data.recall.total===1?'':'s'} déclaré{data.recall.total===1?'':'s'} après une flashcard. Ce n’est pas une note.</p>
          <ul>{data.recall.recent.map((row,i)=><li key={row.occurredAt+'-'+i}>
            <time dateTime={row.occurredAt}>{date.format(new Date(row.occurredAt))}</time>{' · '+labels[row.outcome]}
          </li>)}</ul></>:<p>Aucun rappel déclaré pour cette notion.</p>}
        <Link to="/revision" search={{courseId}}>Voir les révisions de ce cours</Link>
      </>}
    </section>}
  </details>;
}
