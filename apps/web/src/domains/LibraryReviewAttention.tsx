import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';

type Row={domainId:string;courseId:string;sectionId:string;notionId:string;title:string;context:string[];
  due:boolean;dueOn:string;reason:string;priority:'high'|'normal';recall:'missed'|'hesitated'|null;recalledOn:string|null};
type Result={referenceDate:string;due:Row[];recalls:Row[];totals:{due:number;recalls:number}};
const dateFmt=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeZone:'UTC'});
const date=(value:string)=>dateFmt.format(new Date(value+'T00:00:00Z'));

function AttentionItems({rows,total,kind}:{rows:Row[];total:number;kind:'due'|'recalls'}){
  if(!rows.length)return <p>{kind==='due'?'Aucune notion à revoir maintenant dans cette vue.':'Aucun oubli ni hésitation autoévalués dans cette vue.'}</p>;
  return <>
    {rows.length<total&&<p>{rows.length} sur {total} résultats affichés.</p>}
    <ul className="planning-suggestions">{rows.map(row=><li key={row.courseId+':'+row.notionId}>
      <div>
        <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
          params={{domainId:row.domainId,courseId:row.courseId,sectionId:row.sectionId,notionId:row.notionId}}>{row.title}</Link>
        <p>{row.context.join(' › ')}</p>
        {kind==='due'?<p>Échéance : <time dateTime={row.dueOn}>{date(row.dueOn)}</time> · {row.reason}</p>:
          <p>{row.recall==='missed'?'Non rappelée':'Rappel avec hésitation'} lors de la dernière flashcard autoévaluée
            {row.recalledOn&&<> le <time dateTime={row.recalledOn}>{date(row.recalledOn)}</time></>}.</p>}
      </div>
    </li>)}</ul>
  </>;
}

export function LibraryReviewAttention({domainId,courseId}:{domainId?:string;courseId?:string}){
  const [open,setOpen]=useState(false),[reload,setReload]=useState(0),[result,setResult]=useState<Result|null>(null);
  const [error,setError]=useState(''),title=useId(),dueTitle=useId(),recallTitle=useId();
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setResult(null);setError('');
    const params=new URLSearchParams({timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});
    if(domainId){params.set('domainId',domainId);if(courseId)params.set('courseId',courseId);}
    void domainRequest<Result>('/api/revision/attention?'+params,c.signal)
      .then(data=>{if(!c.signal.aborted)setResult(data);})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible de consulter les révisions pour cette vue.');});
    return ()=>c.abort();
  },[open,reload,domainId,courseId]);
  return <details className="domains-card" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Notions à revoir</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>À revoir dans la bibliothèque</h2>
      <p>{courseId?'Cours affiché.':domainId?'Domaine affiché.':'Tous les domaines.'} Ouvrir une notion ne démarre pas de révision.</p>
      <p>Un oubli ou une hésitation autoévalués ne constituent pas un score de maîtrise.</p>
      {error?<><p role="alert">{error}</p><button type="button" onClick={()=>setReload(value=>value+1)}>Réessayer</button></>:
        !result?<p role="status">Chargement des notions à revoir…</p>:<>
          <section aria-labelledby={dueTitle}><h3 id={dueTitle}>Échéances du planning</h3>
            <AttentionItems rows={result.due} total={result.totals.due} kind="due"/></section>
          <section aria-labelledby={recallTitle}><h3 id={recallTitle}>Oublis et hésitations observés</h3>
            <AttentionItems rows={result.recalls} total={result.totals.recalls} kind="recalls"/></section>
        </>}
    </section>}
  </details>;
}
