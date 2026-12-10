import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {domainRequest} from './domain-model';

type Row={domainId:string;courseId:string;sectionId:string;notionId:string;title:string;context:string[];
  due:boolean;dueOn:string;reason:string;priority:'high'|'normal';recall:'missed'|'hesitated'|null;recalledOn:string|null};
type Result={referenceDate:string;due:Row[];recalls:Row[];totals:{due:number;recalls:number}};
type FragileRow={domainId:string;courseId:string;sectionId:string;notionId:string;title:string;context:string[];
  score:number;reasons:('low-score'|'drop'|'recent-failures')[]};
type Fragile={notions:FragileRow[];total:number};
const key=(row:{courseId:string;notionId:string})=>row.courseId+':'+row.notionId;
const reasons:Record<FragileRow['reasons'][number],string>={
  'low-score':'score sous 50',
  drop:'baisse de 20 points ou plus',
  'recent-failures':'deux échecs parmi les trois dernières réponses',
};
const dateFmt=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeZone:'UTC'});
const date=(value:string)=>dateFmt.format(new Date(value+'T00:00:00Z'));

function NotionLink({row}:{row:{domainId:string;courseId:string;sectionId:string;notionId:string;title:string}}){
  return <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
    params={{domainId:row.domainId,courseId:row.courseId,sectionId:row.sectionId,notionId:row.notionId}}>{row.title}</Link>;
}

function FragileItems({fragile,due}:{fragile:Fragile;due:ReadonlySet<string>}){
  if(!fragile.notions.length)return <p>Aucune notion fragile selon le modèle de maîtrise dans cette vue.</p>;
  return <>
    {fragile.notions.length<fragile.total&&<p>{fragile.notions.length} sur {fragile.total} résultats affichés.</p>}
    <ul className="planning-suggestions">{fragile.notions.map(row=><li key={key(row)}>
      <div>
        <NotionLink row={row}/>
        <p>{row.context.join(' › ')}</p>
        <p>Score de maîtrise : {row.score} sur 100 · {row.reasons.map(reason=>reasons[reason]).join(', ')}{due.has(key(row))&&<> · <strong>aussi à revoir maintenant</strong></>}</p>
      </div>
    </li>)}</ul>
  </>;
}

function AttentionItems({rows,total,kind,fragile}:{rows:Row[];total:number;kind:'due'|'recalls';fragile:ReadonlySet<string>}){
  if(!rows.length)return <p>{kind==='due'?'Aucune notion à revoir maintenant dans cette vue.':'Aucun oubli ni hésitation autoévalués dans cette vue.'}</p>;
  return <>
    {rows.length<total&&<p>{rows.length} sur {total} résultats affichés.</p>}
    <ul className="planning-suggestions">{rows.map(row=><li key={key(row)}>
      <div>
        <NotionLink row={row}/>
        <p>{row.context.join(' › ')}</p>
        {fragile.has(key(row))&&<p><strong>Aussi fragile</strong> selon le modèle de maîtrise.</p>}
        {kind==='due'?<p>Échéance : <time dateTime={row.dueOn}>{date(row.dueOn)}</time> · {row.reason}</p>:
          <p>{row.recall==='missed'?'Non rappelée':'Rappel avec hésitation'} lors de la dernière flashcard autoévaluée
            {row.recalledOn&&<> le <time dateTime={row.recalledOn}>{date(row.recalledOn)}</time></>}.</p>}
      </div>
    </li>)}</ul>
  </>;
}

export function LibraryReviewAttention({domainId,courseId}:{domainId?:string;courseId?:string}){
  const [open,setOpen]=useState(false),[reload,setReload]=useState(0),[result,setResult]=useState<Result|null>(null);
  const [fragile,setFragile]=useState<Fragile|null>(null),[fragileError,setFragileError]=useState('');
  const [error,setError]=useState(''),title=useId(),dueTitle=useId(),recallTitle=useId(),fragileTitle=useId();
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setResult(null);setFragile(null);setError('');setFragileError('');
    const scope=new URLSearchParams();
    if(domainId){scope.set('domainId',domainId);if(courseId)scope.set('courseId',courseId);}
    const params=new URLSearchParams({timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',...Object.fromEntries(scope)});
    const fragileQuery=scope.toString();
    // Fragility (E10) and the planning (E7) load separately: one failing never hides the other.
    void domainRequest<Fragile>('/api/progress/fragile'+(fragileQuery?'?'+fragileQuery:''),c.signal)
      .then(data=>{if(!c.signal.aborted)setFragile(data);})
      .catch(cause=>{if(!c.signal.aborted)setFragileError(cause instanceof Error?cause.message:'Impossible de consulter les notions fragiles.');});
    void domainRequest<Result>('/api/revision/attention?'+params,c.signal)
      .then(data=>{if(!c.signal.aborted)setResult(data);})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible de consulter les révisions pour cette vue.');});
    return ()=>c.abort();
  },[open,reload,domainId,courseId]);
  return <details className="domains-card" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Notions fragiles ou à revoir</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>À revoir dans la bibliothèque</h2>
      <p>{courseId?'Cours affiché.':domainId?'Domaine affiché.':'Tous les domaines.'} Ouvrir une notion ne démarre pas de révision.</p>
      <p>Un oubli ou une hésitation autoévalués ne constituent pas un score de maîtrise. La fragilité vient du modèle de maîtrise, les échéances du planning de révision.</p>
      {error?<><p role="alert">{error}</p><button type="button" onClick={()=>setReload(value=>value+1)}>Réessayer</button></>:
        !result||(!fragile&&!fragileError)?<p role="status">Chargement des notions à revoir…</p>:<>
          <p>Les mentions « aussi fragile » et « aussi à revoir » portent sur les notions listées ici.</p>
          <section aria-labelledby={fragileTitle}><h3 id={fragileTitle}>Notions fragiles</h3>
            {fragile?<FragileItems fragile={fragile} due={new Set(result.due.map(key))}/>:<>
              <p role="alert">{fragileError}</p><button type="button" onClick={()=>setReload(value=>value+1)}>Réessayer</button></>}</section>
          <section aria-labelledby={dueTitle}><h3 id={dueTitle}>Échéances du planning</h3>
            <AttentionItems rows={result.due} total={result.totals.due} kind="due" fragile={new Set(fragile?.notions.map(key))}/></section>
          <section aria-labelledby={recallTitle}><h3 id={recallTitle}>Oublis et hésitations observés</h3>
            <AttentionItems rows={result.recalls} total={result.totals.recalls} kind="recalls" fragile={new Set(fragile?.notions.map(key))}/></section>
        </>}
    </section>}
  </details>;
}
