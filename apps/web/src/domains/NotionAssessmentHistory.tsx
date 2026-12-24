import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';
import {type NotionIdentity} from './notion-links-model';

const formatLabels={flashcard:'Flashcard',ordered_steps:'Mise en ordre',quiz_single_choice:'QCM',open_question:'Question ouverte',practical_case:'Cas pratique',true_false:'Vrai/faux'} as const;
const outcomeLabels={remembered:'Retenu selon toi',hesitated:'Avec hésitation selon toi',missed:'Pas retenu selon toi',
  complete:'Réponse complète selon l’IA',partial:'Réponse partielle selon l’IA',
  correct:'Réponse correcte pour cet exercice',incorrect:'Réponse à revoir',submitted:'Réponse enregistrée, non notée'} as const;
const modeLabels={'self-reported':'Déclaration personnelle','recorded-order':'Ordre enregistré dans la notion',simulated:'Exercice simulé',written:'Réponse écrite sans note',
  'ai-checked':'Question écrite par l’IA','ai-corrected':'Corrigée par l’IA'} as const;
type Format=keyof typeof formatLabels;
type Item={attemptId:string;format:Format;outcome:keyof typeof outcomeLabels;submittedAt:string;mode:keyof typeof modeLabels};
type Result={courseId:string;notionId:string;total:number;items:Item[]};
const time=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});

export function NotionAssessmentHistory({identity,name}:{identity:NotionIdentity;name:string}){
  const {domainId,courseId,sectionId,notionId}=identity;
  const [data,setData]=useState<Result|null>(null),[error,setError]=useState('');
  const [retry,setRetry]=useState(0),[filter,setFilter]=useState<Format|''>('');
  const title=useId();
  useEffect(()=>{
    const c=new AbortController();setData(null);setError('');setFilter('');
    const [d,k,s,n]=[domainId,courseId,sectionId,notionId].map(encodeURIComponent);
    void domainRequest<Result>(`/api/domains/${d}/courses/${k}/sections/${s}/notions/${n}/revision-attempts`,c.signal)
      .then(result=>{
        if(result.courseId!==courseId||result.notionId!==notionId||!Number.isSafeInteger(result.total)||!Array.isArray(result.items)||
          !result.items.every(row=>Object.hasOwn(formatLabels,row.format)&&Object.hasOwn(outcomeLabels,row.outcome)&&
            Object.hasOwn(modeLabels,row.mode)&&Number.isFinite(Date.parse(row.submittedAt))))throw Error('Historique de cette notion non reconnu.');
        if(!c.signal.aborted)setData(result);
      }).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Historique indisponible.');});
    return ()=>c.abort();
  },[domainId,courseId,sectionId,notionId,retry]);
  const entries=data?.items.filter(row=>!filter||row.format===filter)??[];
  return <section aria-labelledby={title} className="notion-map-selection">
    <h5 id={title}>Exercices associés à « {name} »</h5>
    <p>Les résultats concernent les exercices de cette notion, pas la validité de ses liens ni sa maîtrise.</p>
    {!data&&!error&&<p role="status">Chargement des exercices…</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer</button></div>}
    {data&&(data.total===0?<p>Aucun exercice enregistré pour cette notion.</p>:<>
      <label htmlFor={title+'-format'}>Filtrer les exercices par format</label>{' '}
      <select id={title+'-format'} value={filter} onChange={event=>setFilter(event.currentTarget.value as Format|'')}>
        <option value="">Tous les formats</option>
        {(Object.keys(formatLabels) as Format[]).map(format=><option value={format} key={format}>{formatLabels[format]}</option>)}
      </select>
      {data.total>data.items.length&&<p>Historique limité aux {data.items.length} derniers exercices sur {data.total}.</p>}
      {entries.length?<ul>{entries.map(row=><li key={row.attemptId}>
        <time dateTime={row.submittedAt}>{time.format(new Date(row.submittedAt))}</time>
        {' · '+formatLabels[row.format]+' · '+outcomeLabels[row.outcome]+' · '+modeLabels[row.mode]}
      </li>)}</ul>:<p>Aucun exercice affiché dans ce format.</p>}
    </>)}
    <Link to="/revision" search={{courseId}}>Ouvrir les révisions de ce cours</Link>
  </section>;
}
