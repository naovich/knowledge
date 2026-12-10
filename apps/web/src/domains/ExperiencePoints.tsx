import {useEffect,useId,useState} from 'react';
import {domainRequest} from './domain-model';

/** E14-US01: what /api/progress/xp returns (derived from real activity, never stored). */
export type ExperiencePointsData={
  model:'xp-v1';total:number;level:number;intoLevel:number;perLevel:number;
  rules:{id:'exercise'|'success'|'read'|'mastered';label:string;points:number;count:number;xp:number}[];
  recent:{at:string;notionId:string;title:string;xp:number}[];
};
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const stamp=(value:string)=>{const parsed=new Date(value);return Number.isFinite(parsed.getTime())?date.format(parsed):'Date indisponible';};

/**
 * E14-US01: experience points earned by useful learning actions, with the rules that grant them shown beside the
 * total. Loads on its own: unavailable, it never blocks the rest of the space.
 */
export function ExperiencePoints(){
  const id=useId();
  const [data,setData]=useState<ExperiencePointsData|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setData(null);setError('');
    void domainRequest<ExperiencePointsData>('/api/progress/xp',c.signal).then(value=>{if(!c.signal.aborted)setData(value);})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Points d’expérience indisponibles.');});
    return ()=>c.abort();
  },[attempt]);
  // Activity done in another tab shows up when the learner comes back to this space.
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')setAttempt(n=>n+1);};
    document.addEventListener('visibilitychange',refresh);
    return ()=>document.removeEventListener('visibilitychange',refresh);
  },[]);
  const remaining=data?data.perLevel-data.intoLevel:0;
  return <section className="domains-card" aria-labelledby={id+'title'}><h2 id={id+'title'}>Points d’expérience</h2>
    {!data&&!error&&<p role="status">Calcul des points d’expérience…</p>}
    {error&&<><p role="alert">{error}</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Réessayer</button></>}
    {data&&<>
      <p><strong>{data.total} XP</strong> · niveau {data.level}</p>
      <progress max={data.perLevel} value={data.intoLevel} aria-label={'Progression vers le niveau '+(data.level+1)}>{data.intoLevel} / {data.perLevel}</progress>
      <p>Encore {remaining} XP pour atteindre le niveau {data.level+1} (un niveau tous les {data.perLevel} XP).</p>
      <details><summary>Comment gagner des XP</summary>
        <table><caption>Règles d’obtention et points gagnés</caption>
          <thead><tr><th scope="col">Action</th><th scope="col">Points</th><th scope="col">Nombre</th><th scope="col">Gagné</th></tr></thead>
          <tbody>{data.rules.map(rule=><tr key={rule.id}><th scope="row">{rule.label}</th><td>+{rule.points}</td><td>{rule.count}</td><td>{rule.xp} XP</td></tr>)}</tbody>
        </table>
        <p>Les points viennent seulement de ton activité réelle sur les notions de ta bibliothèque : ouvrir une page n’en rapporte pas,
          et une notion supprimée retire ses points. Un exercice simulé ne rapporte pas de points.</p>
      </details>
      {data.recent.length>0?<details><summary>Derniers gains ({data.recent.length})</summary>
        <ul>{data.recent.map((gain,index)=><li key={gain.notionId+gain.at+index}>+{gain.xp} XP · {gain.title} · {stamp(gain.at)}</li>)}</ul>
      </details>:<p>Termine un premier exercice de révision pour gagner tes premiers XP.</p>}
    </>}
  </section>;
}
