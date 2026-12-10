import {useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react';

import {
  errorMessage,generateConceptCandidates,generateSummary,readConceptCandidates,readSummary,sourceOriginal,
  type ConceptState,type DocumentBlock,type PreparedDocument,type S2Citation,type Source,type SummaryLength,type SummaryState,
} from '../api';
import {QualifiedNotions} from './QualifiedNotions';
import './semantic.css';

type Load<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};

function reason(value:'disabled'|'not_prepared'|'too_large'|'part_empty'|null){
  if(value==='disabled')return 'L’analyse S2 est désactivée par la configuration serveur.';
  if(value==='part_empty')return 'Ce passage ne contient pas de texte à analyser dans la préparation actuelle (il commence au même endroit que le suivant, ou après la fin du texte).';
  if(value==='too_large')return 'Le texte préparé dépasse la taille que S2 peut analyser en une fois.';
  return 'Prépare d’abord une source avec des blocs de texte citables.';
}

function Panel({title,children,busy}:{title:string;children:ReactNode;busy:boolean}){
  // Unique per panel: two chapters can share a title.
  const id='semantic-'+useId().replace(/[^a-z0-9]/gi,'');
  return <section className="semantic-panel" aria-labelledby={id} aria-busy={busy}><h3 id={id}>{title}</h3>{children}</section>;
}

function useS2State<T>(id:string,read:(id:string,signal:AbortSignal,partId?:string)=>Promise<T>,partId?:string){
  const [revision,setRevision]=useState(0);
  const [loaded,setLoaded]=useState<Load<T>>({state:'loading'});
  useEffect(()=>{
    const controller=new AbortController();
    setLoaded({state:'loading'});
    void read(id,controller.signal,partId).then(value=>{if(!controller.signal.aborted)setLoaded({state:'ready',value});})
      .catch(error=>{if(!controller.signal.aborted)setLoaded({state:'error',message:errorMessage(error)});});
    return ()=>controller.abort();
  },[id,read,revision,partId]);
  return {loaded,setLoaded,retry:()=>setRevision(value=>value+1)};
}

export function SemanticPanels({source}:{source:Source}){
  if(!source.prepared)return null;
  return <div className="semantic-results">
    <SummaryPanel id={source.id} prepared={source.prepared}/>
    <ConceptPanel source={source} prepared={source.prepared}/>
  </div>;
}

/** Summary of a source, or of one part of a book when `part` is given (E11-US04). */
export function SummaryPanel({id,prepared,part}:{id:string;prepared:PreparedDocument;part?:{id:string;title:string}}){
  const {loaded,setLoaded,retry}=useS2State(id,readSummary,part?.id);
  const [busy,setBusy]=useState(false);
  const [actionError,setActionError]=useState('');
  const [lengthUnit,setLengthUnit]=useState<'auto'|SummaryLength['unit']>('auto');
  const [lengthValue,setLengthValue]=useState('20');
  const [tolerancePercent,setTolerancePercent]=useState('10');
  const blocks=useMemo(()=>new Map((prepared.blocks??[]).map(block=>[block.blockId,block])),[prepared]);
  const active=loaded.state==='ready'?loaded.value:null;
  const parsedLengthValue=Number(lengthValue);
  const parsedTolerancePercent=Number(tolerancePercent);
  const lengthValid=lengthUnit==='auto'||(lengthValue.trim()!==''&&Number.isFinite(parsedLengthValue)&&parsedLengthValue>0&&
    (lengthUnit!=='source_percent'||parsedLengthValue<=100)&&tolerancePercent.trim()!==''&&Number.isFinite(parsedTolerancePercent)&&
    parsedTolerancePercent>=0&&parsedTolerancePercent<=100);
  const running=useRef<AbortController|null>(null);
  useEffect(()=>()=>{running.current?.abort();running.current=null;},[]);
  async function generate(){
    if(busy||!active?.canGenerate||!lengthValid)return;
    const requestedLength=lengthUnit==='auto'?undefined:{unit:lengthUnit,value:parsedLengthValue,tolerancePercent:parsedTolerancePercent};
    const controller=new AbortController();running.current=controller;setActionError('');setBusy(true);
    try{
      const value=await generateSummary(id,active.mode==='llm',requestedLength,controller.signal,part?.id);
      if(running.current===controller&&!controller.signal.aborted)setLoaded({state:'ready',value});
    }catch(error){if(running.current===controller&&!controller.signal.aborted)setActionError(errorMessage(error));}
    finally{if(running.current===controller){running.current=null;setBusy(false);}}
  }
  const lengthKey=id+(part?'-'+part.id:'');
  return <Panel title={part?'Résumé du chapitre « '+part.title+' » (S2)':'Résumé de la source (S2)'} busy={busy}>
    <p className="assist-note">{part?'Seul le texte de ce chapitre est analysé. ':''}Synthèse agnostique : aucun cours ni aucune notion de la bibliothèque n’est créé.</p>
    {loaded.state==='loading'&&<p role="status">Chargement du dernier résumé…</p>}
    {loaded.state==='error'&&<div className="notice notice-error" role="alert"><p>{loaded.message}</p><button className="secondary" type="button" onClick={retry}>Réessayer</button></div>}
    {actionError&&<div className="notice notice-error" role="alert"><p>{actionError}</p><button className="secondary" type="button" disabled={busy||!lengthValid} onClick={()=>void generate()}>{active?.mode==='llm'?'Autoriser l’envoi et réessayer':'Réessayer l’analyse'}</button></div>}
    {active&&!active.canGenerate&&<p className="notice">{reason(active.reason)}</p>}
    {active?.mode==='llm'&&active.canGenerate&&<TransmissionNotice/>}
    {active?.canGenerate&&<fieldset className="summary-length"><legend>Longueur souhaitée</legend>
      <label htmlFor={'summary-length-unit-'+lengthKey}>Cible</label>
      <select id={'summary-length-unit-'+lengthKey} value={lengthUnit} disabled={busy} onChange={event=>setLengthUnit(event.target.value as typeof lengthUnit)}>
        <option value="auto">Automatique (comme aujourd’hui)</option>
        <option value="source_percent">Pourcentage de la source</option>
        <option value="words">Nombre de mots</option>
        <option value="characters">Nombre de caractères</option>
      </select>
      {lengthUnit!=='auto'&&<><label htmlFor={'summary-length-value-'+lengthKey}>Valeur</label>
        <input id={'summary-length-value-'+lengthKey} type="number" min="0.01" max={lengthUnit==='source_percent'?100:undefined} step={lengthUnit==='source_percent'?'0.1':'1'} required value={lengthValue} disabled={busy} onChange={event=>setLengthValue(event.currentTarget.value)}/>
        <label htmlFor={'summary-length-tolerance-'+lengthKey}>Tolérance S2 (%)</label>
        <input id={'summary-length-tolerance-'+lengthKey} type="number" min="0" max="100" step="1" required value={tolerancePercent} disabled={busy} onChange={event=>setTolerancePercent(event.currentTarget.value)}/>
        {lengthValid?<p className="assist-note">S2 accepte un écart de ±{parsedTolerancePercent}% autour de cette cible.</p>
          :<p className="assist-note summary-length-error">Renseigne une cible supérieure à 0 (100 maximum en pourcentage) et une tolérance comprise entre 0 et 100 %.</p>}</>}
    </fieldset>}
    {active?.canGenerate&&<button className="secondary" type="button" disabled={busy||!lengthValid} onClick={()=>void generate()}>
      {busy?'Résumé en cours…':active.mode==='llm'?(active.summary?'Autoriser l’envoi et regénérer':'Autoriser l’envoi et générer le résumé'):(active.summary?'Regénérer le résumé':'Générer le résumé')}
    </button>}
    {active?.simulated&&<p className="assist-note">S2 simulé explicitement ; aucun service externe n’est appelé.</p>}
    {active?.summary&&<ResultNotice status={active.summary.status} empty="S2 n’a retourné aucun résumé exploitable."
      showEmptyDetails={Boolean(active.summary.requestedLength||active.summary.warnings.length)}>
      <ResultProvenance mode={active.summary.executionMode}/>
      {active.summary.requestedLength?<RequestedLength value={active.summary.requestedLength}/>:<p className="summary-length-result">Résumé généré avec la longueur automatique.</p>}
      {active.summary.text&&<p className="summary-text">{active.summary.text}</p>}
      <Citations citations={active.summary.citations} blocks={blocks} sourceId={id}/>
      <Warnings values={active.summary.warnings}/>
    </ResultNotice>}
  </Panel>;
}

function RequestedLength({value}:{value:SummaryLength}){
  const unit=value.unit==='source_percent'?'% de la source':value.unit==='words'?'mots':'caractères';
  return <p className="summary-length-result">Résumé généré pour une cible de <strong>{value.value} {unit}</strong>, avec une tolérance S2 de <strong>±{value.tolerancePercent}%</strong>.</p>;
}

/** Sent when a book chapter's notions are detected again, so views built on them can drop an outdated result. */
export const partConceptsEvent='knowledge:part-concepts';

/** Candidate notions of a source, or of one part of a book when `part` is given (E11-US06). */
export function ConceptPanel({source,prepared,part}:{source:Pick<Source,'id'>;prepared:PreparedDocument;part?:{id:string;title:string}}){
  const {loaded,setLoaded,retry}=useS2State(source.id,readConceptCandidates,part?.id);
  const [busy,setBusy]=useState(false);
  const [actionError,setActionError]=useState('');
  const blocks=useMemo(()=>new Map((prepared.blocks??[]).map(block=>[block.blockId,block])),[prepared]);
  const active=loaded.state==='ready'?loaded.value:null;
  const running=useRef<AbortController|null>(null);
  useEffect(()=>()=>{running.current?.abort();running.current=null;},[]);
  async function generate(){
    if(busy||!active?.canGenerate)return;
    const controller=new AbortController();running.current=controller;setActionError('');setBusy(true);
    try{
      const value=await generateConceptCandidates(source.id,active.mode==='llm',controller.signal,part?.id);
      if(running.current===controller&&!controller.signal.aborted){
        setLoaded({state:'ready',value});
        if(part)window.dispatchEvent(new CustomEvent(partConceptsEvent,{detail:{sourceId:source.id,partId:part.id}}));
      }
    }
    catch(error){if(running.current===controller&&!controller.signal.aborted)setActionError(errorMessage(error));}
    finally{if(running.current===controller){running.current=null;setBusy(false);}}
  }
  return <Panel title={part?'Notions du chapitre « '+part.title+' » (S2)':'Notions candidates détectées (S2)'} busy={busy}>
    <p className="assist-note">Propositions issues uniquement de S2. S3 n’a pas encore évalué leur importance ni leur proximité avec les connaissances existantes.</p>
    {loaded.state==='loading'&&<p role="status">Chargement des dernières notions candidates…</p>}
    {loaded.state==='error'&&<div className="notice notice-error" role="alert"><p>{loaded.message}</p><button className="secondary" type="button" onClick={retry}>Réessayer</button></div>}
    {actionError&&<div className="notice notice-error" role="alert"><p>{actionError}</p><button className="secondary" type="button" onClick={()=>void generate()}>{active?.mode==='llm'?'Autoriser l’envoi et réessayer':'Réessayer l’analyse'}</button></div>}
    {active&&!active.canGenerate&&<p className="notice">{reason(active.reason)}</p>}
    {active?.mode==='llm'&&active.canGenerate&&<TransmissionNotice/>}
    {active?.canGenerate&&<button className="secondary" type="button" disabled={busy} onClick={()=>void generate()}>
      {busy?'Détection en cours…':active.mode==='llm'?(active.analysis?'Autoriser l’envoi et relancer la détection':'Autoriser l’envoi et détecter les notions candidates'):(active.analysis?'Relancer la détection':'Détecter les notions candidates')}
    </button>}
    {active?.simulated&&<p className="assist-note">S2 simulé explicitement ; aucun service externe n’est appelé.</p>}
    {active?.analysis&&<ResultNotice status={active.analysis.status} empty="S2 n’a retourné aucune notion candidate exploitable.">
      <ResultProvenance mode={active.analysis.executionMode}/>
      {!!active.analysis.candidates.length&&<ul className="candidate-list" aria-label="Notions candidates">
        {active.analysis.candidates.map((candidate,index)=><li key={candidate.title+'-'+index}>
          <h4>{candidate.title}</h4>
          <p>{candidate.description??'Aucune description courte retournée par S2.'}</p>
          <Citations citations={candidate.citations} blocks={blocks} sourceId={source.id}/>
        </li>)}
      </ul>}
      <Warnings values={active.analysis.warnings}/>
    </ResultNotice>}
    {active?.analysis&&<QualifiedNotions key={source.id+':'+(part?.id??'')+':'+active.analysis.generatedAt} sourceId={source.id} {...(part?{partId:part.id,partTitle:part.title}:{})}/>}
  </Panel>;
}

function TransmissionNotice(){
  return <p className="notice notice-warning">Le texte préparé pourrait être envoyé au fournisseur de modèle configuré dans S2. Rien ne sera envoyé avant ton autorisation explicite via un bouton « Autoriser l’envoi ».</p>;
}

function ResultProvenance({mode}:{mode:'mock'|'llm'}){
  return <p className="assist-note">Provenance : S2, mode {mode==='llm'?'LLM':'mock local'}.</p>;
}

function ResultNotice({status,empty,children,showEmptyDetails=false}:{status:'ready'|'partial'|'empty';empty:string;children:ReactNode;showEmptyDetails?:boolean}){
  if(status==='empty'&&!showEmptyDetails)return <p className="notice" role="status">{empty}</p>;
  return <div className="semantic-output">
    {status==='empty'&&<p className="notice" role="status">{empty}</p>}
    {status==='partial'&&<p className="notice notice-warning" role="status">Résultat S2 partiel. Vérifie les passages cités.</p>}
    {children}
  </div>;
}

function Warnings({values}:{values:string[]}){
  return values.length?<ul className="semantic-warnings" aria-label="Limites de l’analyse">{values.map((value,index)=><li key={index}>{value}</li>)}</ul>:null;
}

function Citations({citations,blocks,sourceId}:{citations:S2Citation[];blocks:Map<string,DocumentBlock>;sourceId:string}){
  const verified=citations.flatMap(citation=>{
    const block=blocks.get(citation.blockId);
    return block?[{citation,block}]:[];
  });
  if(!verified.length)return <p className="assist-note">Aucun passage source vérifié n’est disponible.</p>;
  return <ul className="semantic-citations" aria-label="Passages sources">{verified.map(({citation,block})=><li key={citation.blockId}>
    <button className="text-button" type="button" onClick={()=>document.getElementById('source-block-'+encodeURIComponent(citation.blockId))?.focus()}>
      Bloc {citation.blockId}
    </button>
    {typeof citation.page==='number'&&citation.page===block.sourceRef?.page&&<a href={sourceOriginal(sourceId,citation.page)} target="_blank" rel="noopener noreferrer">Page {citation.page} de l’original</a>}
  </li>)}</ul>;
}
