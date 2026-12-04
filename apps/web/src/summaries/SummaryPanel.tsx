import {useEffect,useRef,useState,type FormEvent} from 'react';
import {domainRequest} from '../domains/domain-model';
import {sourceOriginal} from '../api';
import './summary.css';

type Unit='source_percent'|'characters'|'words';
type Length={unit:Unit;value:number;tolerancePercent:number};
type Summary={
  status:'ready'|'partial'|'empty';text:string;citations:{blockId:string;page?:number}[];flags:string[];
  length:Length&{actual:number;minimum:number;maximum:number;withinTolerance:boolean;isDefault:boolean};mode:'mock'|'llm';createdAt:string;
};
type State={enabled:boolean;canSummarize:boolean;summary:Summary|null;mode:'mock'|'llm'|null;reason:'disabled'|'not_prepared'|'too_large'|null};
const labels={source_percent:'% du texte préparé',characters:'caractères',words:'mots'} as const;


export function SummaryPanel({sourceId,preparation}:{sourceId:string;preparation:unknown}){
  const [loaded,setLoaded]=useState<{data:State;preparation:unknown}|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const state=loaded?.preparation===preparation?loaded?.data:null;
  const [busy,setBusy]=useState(false),[format,setFormat]=useState<Unit|'default'>('default');
  const [value,setValue]=useState(''),[tolerance,setTolerance]=useState('20'),[validation,setValidation]=useState('');
  const controller=useRef<AbortController|null>(null);
  const path='/api/sources/'+encodeURIComponent(sourceId)+'/summary';
  useEffect(()=>{
    const abort=new AbortController();
    controller.current?.abort();controller.current=null;
    setLoaded(null);setBusy(false);setError('');setValidation('');
    void domainRequest<State>(path,abort.signal).then(result=>{
      if(!abort.signal.aborted)setLoaded({data:result,preparation});
    }).catch(cause=>{
      if(!abort.signal.aborted)setError(message(cause));
    });
    return ()=>{abort.abort();controller.current?.abort();};
  },[path,preparation,revision]);

  function message(cause:unknown){return cause instanceof Error?cause.message:'Le résumé n’a pas pu être chargé.';}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(controller.current||!state?.enabled||!state.canSummarize)return;
    const custom=format!=='default';
    const target=Number(value),margin=Number(tolerance);
    if(custom&&((!/^\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(target)||target<=0||
      (format!=='source_percent'&&!Number.isSafeInteger(target))||target>(format==='source_percent'?100:format==='words'?20000:120000))||
      !/^\d+$/.test(tolerance)||!Number.isSafeInteger(margin)||margin<0||margin>100)){
      setValidation('Renseigne une cible valide pour l’unité choisie et une tolérance de 0 à 100 %.');return;
    }
    const length:Length|undefined=format==='default'?undefined:{unit:format,value:target,tolerancePercent:margin};
    const abort=new AbortController();controller.current=abort;
    setValidation('');setError('');setBusy(true);
    try{
      const result=await domainRequest<State>(path,abort.signal,'POST',length?{length}:{});
      if(!abort.signal.aborted)setLoaded({data:result,preparation});
    }catch(cause){
      if(!abort.signal.aborted)setError(message(cause));
    }finally{
      if(controller.current===abort){controller.current=null;
        if(!abort.signal.aborted)setBusy(false);
      }
    }
  }

  const summary=state?.summary;
  return <section className="source-summary" aria-labelledby="summary-title" aria-busy={busy}>
    <h3 id="summary-title">Résumé de la source</h3>
    {!state&&!error&&<p role="status">Vérification du résumé disponible…</p>}
    {error&&<div className="notice notice-error" role="alert">
      <p>{error}</p>{!state&&<button type="button" className="secondary" onClick={()=>setRevision(n=>n+1)}>Réessayer</button>}
    </div>}
    {state&&!state.enabled&&<p>La génération de résumé est désactivée sur ce pilote.</p>}
    {state?.enabled&&!state.canSummarize&&<p>{state.reason==='too_large'?'Le texte préparé dépasse la taille que S2 peut traiter en un seul résumé.':'Il faut du texte préparé par S1 avec des passages citables avant de générer un résumé.'}</p>}
    {state?.enabled&&state.canSummarize&&<form className="summary-form" onSubmit={event=>void submit(event)} noValidate>
      <p id="summary-privacy">{state.mode==='mock'?
        'Mode test : S2 utilise le texte préparé localement pour produire un résultat simulé, sans fournisseur d’IA.':
        'Le texte préparé est envoyé au module local S2. Le fournisseur d’IA configuré dans S2 peut traiter ce texte. Le fichier original n’est pas envoyé.'}</p>
      <label htmlFor="summary-unit">Longueur souhaitée</label>
      <select id="summary-unit" value={format} disabled={busy} onChange={event=>{
        setFormat(event.currentTarget.value as Unit|'default');setValue('');setValidation('');
      }}>
        <option value="default">Résumé court par défaut</option>
        <option value="words">Nombre de mots</option>
        <option value="characters">Nombre de caractères</option>
        <option value="source_percent">Pourcentage du texte préparé</option>
      </select>
      {format!=='default'&&<>
        <label htmlFor="summary-target">Cible ({labels[format]})</label>
        <input id="summary-target" type="number" step={format==='source_percent'?'any':1} min={format==='source_percent'?0.01:1} max={format==='source_percent'?100:format==='words'?20000:120000}
          value={value} onChange={event=>{setValue(event.currentTarget.value);setValidation('');}} disabled={busy}/>
        <label htmlFor="summary-tolerance">Tolérance (%)</label>
        <input id="summary-tolerance" type="number" step={1} min={0} max={100} value={tolerance}
          onChange={event=>{setTolerance(event.currentTarget.value);setValidation('');}} disabled={busy}/>
      </>}
      {validation&&<p className="notice notice-error" role="alert">{validation}</p>}
      <button className="secondary" type="submit" disabled={busy} aria-describedby="summary-privacy">
        {busy?'Génération en cours…':summary?'Générer un nouveau résumé':'Générer le résumé'}
      </button>
    </form>}
    {summary&&<div className="summary-result">
      {summary.mode==='mock'&&<p>Résultat simulé, non généré par un modèle.</p>}
      {summary.status==='empty'?<p className="notice" role="status">S2 n’a retourné aucun résumé exploitable. L’original reste disponible.</p>:<>
        {summary.status==='partial'&&<p className="notice notice-warning" role="status">Résumé partiel. Vérifie le résultat et les passages utilisés.</p>}
        <p className="summary-text">{summary.text}</p>
        <p>Longueur : {summary.length.actual} {labels[summary.length.unit]}. Cible : {summary.length.value} (intervalle {summary.length.minimum} à {summary.length.maximum}).</p>
        {!summary.length.withinTolerance&&<p>La longueur obtenue est hors de la tolérance demandée.</p>}
        {summary.citations.length>0?<><h4>Passages cités</h4>
          <ul>{summary.citations.map(cite=><li key={cite.blockId}>
            {cite.page?<a href={sourceOriginal(sourceId,cite.page)} target="_blank" rel="noopener noreferrer">Page {cite.page}, bloc {cite.blockId}</a>:<a href={'#source-block-'+encodeURIComponent(cite.blockId)}>Bloc {cite.blockId}</a>}
          </li>)}</ul></>:<p>Aucun passage précis retourné par S2.</p>}
      </>}
      {summary.flags.length>0&&<ul className="summary-flags" aria-label="Limites du résumé">
        {summary.flags.filter(flag=>summary.length.withinTolerance||!/tolérance/i.test(flag)).map(flag=><li key={flag}>{flag}</li>)}
      </ul>}
    </div>}
  </section>;
}
