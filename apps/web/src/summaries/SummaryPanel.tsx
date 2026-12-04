import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import {sourceOriginal,type PreparedDocument,type Source} from '../api';
import {SourceSummaryCitations} from './SourceSummaryCitations';
import {SummaryFeedback} from './SummaryFeedback';
import './summary.css';

type Unit='source_percent'|'characters'|'words';
type Length={unit:Unit;value:number;tolerancePercent:number};
type Summary={
  status:'ready'|'partial'|'empty';feedbackVersion?:string;text:string;citations:{blockId:string;page?:number}[];flags:string[];
  length:Length&{actual:number;minimum:number;maximum:number;withinTolerance:boolean;isDefault:boolean};mode:'mock'|'llm';createdAt:string;
};
type State={enabled:boolean;canSummarize:boolean;summary:Summary|null;mode:'mock'|'llm'|null;reason:'disabled'|'not_prepared'|'too_large'|null};
const labels={source_percent:'% du texte préparé',characters:'caractères',words:'mots'} as const;


type SegmentScope={id:string;version:string;label:string;reloadBook:()=>void};
type Props={sourceId:string}&({preparation:PreparedDocument|null;sourceKind:Source['kind'];segment?:never}|
  {preparation:string;segment:SegmentScope;sourceKind?:never});
export function SummaryPanel(props:Props){
  const {sourceId,preparation,segment}=props;
  const prefix=useId();
  const version=segment?.version;
  const [stale,setStale]=useState(false);
  const [loaded,setLoaded]=useState<{data:State;preparation:unknown}|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const state=loaded?.preparation===preparation?loaded?.data:null;
  const [busy,setBusy]=useState(false),[format,setFormat]=useState<Unit|'default'>('default');
  const [value,setValue]=useState(''),[tolerance,setTolerance]=useState('20'),[validation,setValidation]=useState('');
  const controller=useRef<AbortController|null>(null);
  const path='/api/sources/'+encodeURIComponent(sourceId)+(segment?'/book/segments/'+encodeURIComponent(segment.id):'')+'/summary';
  const unitLabels=segment?{...labels,source_percent:'% du texte préparé du passage'}:labels;
  const payloadVersion=version?{version}:{};
  const versionMismatch=(data:State&{version?:string})=>Boolean(version&&data.version!==version);
  function invalidate(){setStale(true);setLoaded(null);setError('La structure du livre a changé. Recharge le passage avant de générer ou consulter son résumé.');}
  function handleError(cause:unknown){
    if(segment&&cause instanceof DomainApiError&&['STALE_BOOK_VERSION','BOOK_SEGMENT_NOT_FOUND'].includes(cause.code))invalidate();
    else setError(message(cause));
  }
  useEffect(()=>{
    const abort=new AbortController();
    controller.current?.abort();controller.current=null;
    setStale(false);setLoaded(null);setBusy(false);setError('');setValidation('');
    void domainRequest<State&{version?:string}>(path+(version?'?'+new URLSearchParams({version}):''),abort.signal).then(result=>{
      if(!abort.signal.aborted){if(versionMismatch(result))invalidate();else setLoaded({data:result,preparation});}
    }).catch(cause=>{
      if(!abort.signal.aborted)handleError(cause);
    });
    return ()=>{abort.abort();controller.current?.abort();};
  },[path,preparation,revision,version]);

  function message(cause:unknown){return cause instanceof Error?cause.message:'Le résumé n’a pas pu être chargé.';}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(stale||controller.current||!state?.enabled||!state.canSummarize)return;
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
      const result=await domainRequest<State&{version?:string}>(path,abort.signal,'POST',{...payloadVersion,...(length?{length}:{})});
      if(!abort.signal.aborted){if(versionMismatch(result))invalidate();else setLoaded({data:result,preparation});}
    }catch(cause){
      if(!abort.signal.aborted)handleError(cause);
    }finally{
      if(controller.current===abort){controller.current=null;
        if(!abort.signal.aborted)setBusy(false);
      }
    }
  }

  const summary=state?.summary;
  const feedbackVersion=summary?.status!=='empty'&&summary?.text.trim()&&/^[a-f0-9]{64}$/.test(summary.feedbackVersion??'')?summary.feedbackVersion:undefined;
  const feedbackPath=path+'/feedback'+(version?'?'+new URLSearchParams({version}):'');
  return <section className="source-summary" aria-labelledby={prefix+'summary-title'} aria-busy={busy}>
    <h3 id={prefix+'summary-title'}>{segment?'Résumé du passage':'Résumé de la source'}</h3>
    {segment&&<p>Passage sélectionné : <strong>{segment.label}</strong>. Générer un résumé ne marque pas le passage comme lu.</p>}
    {!state&&!error&&<p role="status">Vérification du résumé disponible…</p>}
    {error&&<div className="notice notice-error" role="alert">
      <p>{error}</p>{!state&&<button type="button" className="secondary" onClick={()=>stale&&segment?segment.reloadBook():setRevision(n=>n+1)}>{stale?'Recharger le passage':'Réessayer'}</button>}
    </div>}
    {state&&!state.enabled&&<p>La génération de résumé est désactivée sur ce pilote.</p>}
    {state?.enabled&&!state.canSummarize&&<p>{state.reason==='too_large'?'Le texte préparé dépasse la taille que S2 peut traiter en un seul résumé.':'Il faut du texte préparé par S1 avec des passages citables avant de générer un résumé.'}</p>}
    {state?.enabled&&state.canSummarize&&<form className="summary-form" onSubmit={event=>void submit(event)} noValidate>
      <p id={prefix+'summary-privacy'}>{state.mode==='mock'?
        'Mode test : S2 utilise le texte préparé localement pour produire un résultat simulé, sans fournisseur d’IA.':
        (segment?'Seul le texte préparé de ce passage est envoyé':'Le texte préparé est envoyé')+' au module local S2. Le fournisseur d’IA configuré dans S2 peut traiter ce texte. Le fichier original n’est pas envoyé.'}</p>
      <label htmlFor={prefix+'summary-unit'}>Longueur souhaitée</label>
      <select id={prefix+'summary-unit'} value={format} disabled={busy} onChange={event=>{
        setFormat(event.currentTarget.value as Unit|'default');setValue('');setValidation('');
      }}>
        <option value="default">Résumé court par défaut</option>
        <option value="words">Nombre de mots</option>
        <option value="characters">Nombre de caractères</option>
        <option value="source_percent">{segment?'Pourcentage du texte préparé du passage':'Pourcentage du texte préparé'}</option>
      </select>
      {format!=='default'&&<>
        <label htmlFor={prefix+'summary-target'}>Cible ({unitLabels[format]})</label>
        <input id={prefix+'summary-target'} type="number" step={format==='source_percent'?'any':1} min={format==='source_percent'?0.01:1} max={format==='source_percent'?100:format==='words'?20000:120000}
          value={value} onChange={event=>{setValue(event.currentTarget.value);setValidation('');}} disabled={busy}/>
        <label htmlFor={prefix+'summary-tolerance'}>Tolérance (%)</label>
        <input id={prefix+'summary-tolerance'} type="number" step={1} min={0} max={100} value={tolerance}
          onChange={event=>{setTolerance(event.currentTarget.value);setValidation('');}} disabled={busy}/>
      </>}
      {validation&&<p className="notice notice-error" role="alert">{validation}</p>}
      <button className="secondary" type="submit" disabled={busy} aria-describedby={prefix+'summary-privacy'}>
        {busy?'Génération en cours…':summary?'Générer un nouveau résumé':segment?'Générer le résumé du passage':'Générer le résumé'}
      </button>
    </form>}
    {summary&&<div className="summary-result">
      {summary.mode==='mock'&&<p>Résultat simulé, non généré par un modèle.</p>}
      {summary.status==='empty'?<p className="notice" role="status">S2 n’a retourné aucun résumé exploitable. L’original reste disponible.</p>:<>
        {summary.status==='partial'&&<p className="notice notice-warning" role="status">Résumé partiel. Vérifie le résultat et les passages utilisés.</p>}
        <p className="summary-text">{summary.text}</p>
        <p>Longueur : {summary.length.actual} {unitLabels[summary.length.unit]}. Cible : {summary.length.value} (intervalle {summary.length.minimum} à {summary.length.maximum}).</p>
        {!summary.length.withinTolerance&&<p>La longueur obtenue est hors de la tolérance demandée.</p>}
        {summary.citations.length>0?<><h4>Passages cités</h4>
          {props.segment?<ul>{summary.citations.map(cite=><li key={cite.blockId}>
            {cite.page?<a href={sourceOriginal(sourceId,cite.page)} target="_blank" rel="noopener noreferrer">Page {cite.page}, bloc {cite.blockId}</a>:<a href="#book-passage-text">Bloc {cite.blockId} du passage (page non renseignée)</a>}
          </li>)}</ul>:<SourceSummaryCitations sourceId={sourceId} sourceKind={props.sourceKind}
            blocks={props.preparation?.blocks} citations={summary.citations}/>}</>:<p>Aucun passage précis retourné par S2.</p>}
      </>}
      {summary.flags.length>0&&<ul className="summary-flags" aria-label="Limites du résumé">
        {summary.flags.filter(flag=>summary.length.withinTolerance||!/tolérance/i.test(flag)).map(flag=><li key={flag}>{flag}</li>)}
      </ul>}
    </div>}
    <SummaryFeedback key={feedbackPath} endpoint={feedbackPath} version={feedbackVersion} disabled={busy||stale}
      refresh={()=>setRevision(n=>n+1)} reloadPreparation={segment?.reloadBook}/>
  </section>;
}
