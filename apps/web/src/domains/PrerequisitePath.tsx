import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {LearningEvidence} from './LearningEvidence';
import {masteryStates,readLearningEvidence} from './learning-evidence-model';
import {RelationCitation} from './RelationCitation';
import {identity,listNotionLinks,type NotionIdentity} from './notion-links-model';
import {adaptPathToMastery,buildPrerequisitePath,pathNodeKey,type AdaptedPath,type PathResult} from './prerequisite-path';

const route='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';
export function PrerequisitePath({from,name}:{from:NotionIdentity;name:string}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [result,setResult]=useState<PathResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [adapted,setAdapted]=useState<AdaptedPath|null>(null);
  const heading=useRef<HTMLHeadingElement>(null),trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{if(result)heading.current?.focus();},[result]);

  async function propose(){
    if(request.current)return;
    const c=new AbortController();request.current=c;setBusy(true);setError('');setResult(null);setAdapted(null);
    try{
      const path=await buildPrerequisitePath({...from,name},listNotionLinks,c.signal);
      // Only a complete, acyclic order is adapted to measured mastery; a missing measure is never read as acquired.
      const complete=!path.cycle&&!path.limited&&!path.unreadable.length&&path.order.length>1;
      const measures=complete?await Promise.all(path.order.map(node=>readLearningEvidence(identity(node),c.signal)
        .then(evidence=>[pathNodeKey(node),{state:evidence.mastery.state,score:evidence.mastery.score}] as const,
          ()=>{c.signal.throwIfAborted();return [pathNodeKey(node),null] as const;}))):[];
      if(!c.signal.aborted){setResult(path);setAdapted(complete?adaptPathToMastery(path.order,new Map(measures)):null);}
    }catch{if(!c.signal.aborted)setError('Le parcours ne peut pas être vérifié. Réessaie.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }

  return <section className="domains-card" aria-labelledby={id+'title'} aria-busy={busy}>
    <h4 id={id+'title'}>Parcours selon les prérequis</h4>
    <p>Un ordre de lecture proposé à partir des prérequis déclarés. Les autres liens ne comptent pas comme prérequis. La maîtrise mesurée signale les prérequis déjà acquis sans changer l’ordre ; une lecture ou une autoévaluation seule ne suffit pas.</p>
    <button ref={trigger} type="button" disabled={busy} onClick={()=>void propose()}>
      {result?'Recalculer le parcours':'Proposer un parcours selon les prérequis'}
    </button>
    {busy&&<div className="domains-actions"><p role="status">Lecture des prérequis…</p>
      <button type="button" onClick={()=>{request.current?.abort();request.current=null;setBusy(false);requestAnimationFrame(()=>trigger.current?.focus());}}>Annuler le calcul</button>
    </div>}
    {error&&<p role="alert">{error}</p>}
    {result&&<div>
      <h5 tabIndex={-1} ref={heading}>{result.cycle?'Une boucle empêche de proposer un ordre':
        result.unreadable.length||result.limited?'Parcours incomplet':'Ordre de lecture proposé'}</h5>
      {result.unreadable.length>0&&<p>Prérequis impossibles à lire pour : {result.unreadable.map(node=>node.name).join(', ')}. Leur ordre n’a pas été vérifié.</p>}
      {result.limited&&<p>La carte dépasse les limites de lecture de ce parcours. Certains prérequis peuvent manquer.</p>}
      {result.cycle?<p role="status">Relations en boucle : {result.cycle.map(node=>node.name).join(' → ')}. Corrige les relations avant de recalculer.</p>:
        result.limited||result.unreadable.length?<ul aria-label="Relations déjà trouvées" className="domains-list">
          {result.reasons.map(({before,after,link})=><li key={JSON.stringify([pathNodeKey(after),link.id])}>
            <Link to={route} params={identity(before)}>{before.name}</Link> · Prérequis déclaré avant {after.name}.
            {link.note.trim()?' '+link.note:''}{link.citation&&<RelationCitation citation={link.citation}/>}
          </li>)}
        </ul>:
        result.order.length===1?<p>Aucun prérequis déclaré pour cette notion.</p>:
          <>{adapted&&<p role="status">{adapted.next?<>Commencer par : <Link to={route} params={identity(adapted.next)}>{adapted.next.name}</Link>
            {pathNodeKey(adapted.next)===pathNodeKey(from)&&' · tous ses prérequis sont maîtrisés'}</>:null}
            {adapted.unknown.length>0&&<> Maîtrise illisible pour : {adapted.unknown.map(node=>node.name).join(', ')} ; elle n’est pas considérée comme acquise.</>}</p>}
          <ol role="list" aria-label="Notions dans l’ordre proposé" className="domains-list">
            {result.order.map((node,index)=>{
              const key=pathNodeKey(node);
              const reasons=result.reasons.filter(reason=>pathNodeKey(reason.before)===key);
              return <li key={key} className="domains-card">
                <span aria-hidden="true">{index+1}. </span><Link to={route} params={identity(node)}>{node.name}</Link>{key===pathNodeKey(from)?' · Notion de départ':' · Prérequis déclaré'}
                {(()=>{const step=adapted?.steps[index];
                  return step?.state?<p>Maîtrise : {masteryStates[step.state]}{step.score!==null&&<> ({step.score} sur 100)</>}
                    {step.acquired&&<> · <strong>déjà acquis</strong>, lecture facultative</>}</p>:null;})()}
                {reasons.length>0&&<ul>{reasons.map(({after,link})=><li key={JSON.stringify([pathNodeKey(after),link.id])}>
                  Avant {after.name}.{link.note.trim()?' '+link.note:''}
                  {link.citation&&<RelationCitation citation={link.citation}/>}
                </li>)}</ul>}
                <LearningEvidence identity={identity(node)}/>
              </li>;
            })}
          </ol></>}
    </div>}
  </section>;
}
