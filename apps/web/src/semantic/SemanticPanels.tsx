import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';

import {
  errorMessage,generateConceptCandidates,generateSummary,readConceptCandidates,readSummary,sourceOriginal,
  type ConceptState,type DocumentBlock,type PreparedDocument,type S2Citation,type Source,type SummaryState,
} from '../api';
import './semantic.css';

type Load<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};

function reason(value:'disabled'|'not_prepared'|'too_large'|null){
  if(value==='disabled')return 'L’analyse S2 est désactivée par la configuration serveur.';
  if(value==='too_large')return 'Le texte préparé dépasse la taille que S2 peut analyser en une fois.';
  return 'Prépare d’abord une source avec des blocs de texte citables.';
}

function Panel({title,children,busy}:{title:string;children:ReactNode;busy:boolean}){
  const id='semantic-'+title.normalize('NFD').replace(/[^a-z0-9]+/gi,'-').toLowerCase();
  return <section className="semantic-panel" aria-labelledby={id} aria-busy={busy}><h3 id={id}>{title}</h3>{children}</section>;
}

function useS2State<T>(id:string,read:(id:string,signal:AbortSignal)=>Promise<T>){
  const [revision,setRevision]=useState(0);
  const [loaded,setLoaded]=useState<Load<T>>({state:'loading'});
  useEffect(()=>{
    const controller=new AbortController();
    setLoaded({state:'loading'});
    void read(id,controller.signal).then(value=>{if(!controller.signal.aborted)setLoaded({state:'ready',value});})
      .catch(error=>{if(!controller.signal.aborted)setLoaded({state:'error',message:errorMessage(error)});});
    return ()=>controller.abort();
  },[id,read,revision]);
  return {loaded,setLoaded,retry:()=>setRevision(value=>value+1)};
}

export function SemanticPanels({source}:{source:Source}){
  if(!source.prepared)return null;
  return <div className="semantic-results">
    <SummaryPanel id={source.id} prepared={source.prepared}/>
    <ConceptPanel source={source} prepared={source.prepared}/>
  </div>;
}

function SummaryPanel({id,prepared}:{id:string;prepared:PreparedDocument}){
  const {loaded,setLoaded,retry}=useS2State(id,readSummary);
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
      const value=await generateSummary(id,active.mode==='llm',controller.signal);
      if(running.current===controller&&!controller.signal.aborted)setLoaded({state:'ready',value});
    }catch(error){if(running.current===controller&&!controller.signal.aborted)setActionError(errorMessage(error));}
    finally{if(running.current===controller){running.current=null;setBusy(false);}}
  }
  return <Panel title="Résumé de la source (S2)" busy={busy}>
    <p className="assist-note">Synthèse agnostique : aucun cours ni aucune notion de la bibliothèque n’est créé.</p>
    {loaded.state==='loading'&&<p role="status">Chargement du dernier résumé…</p>}
    {loaded.state==='error'&&<div className="notice notice-error" role="alert"><p>{loaded.message}</p><button className="secondary" type="button" onClick={retry}>Réessayer</button></div>}
    {actionError&&<div className="notice notice-error" role="alert"><p>{actionError}</p><button className="secondary" type="button" onClick={()=>void generate()}>{active?.mode==='llm'?'Autoriser l’envoi et réessayer':'Réessayer l’analyse'}</button></div>}
    {active&&!active.canGenerate&&<p className="notice">{reason(active.reason)}</p>}
    {active?.mode==='llm'&&active.canGenerate&&<TransmissionNotice/>}
    {active?.canGenerate&&<button className="secondary" type="button" disabled={busy} onClick={()=>void generate()}>
      {busy?'Résumé en cours…':active.mode==='llm'?(active.summary?'Autoriser l’envoi et regénérer':'Autoriser l’envoi et générer le résumé'):(active.summary?'Regénérer le résumé':'Générer le résumé')}
    </button>}
    {active?.simulated&&<p className="assist-note">S2 simulé explicitement ; aucun service externe n’est appelé.</p>}
    {active?.summary&&<ResultNotice status={active.summary.status} empty="S2 n’a retourné aucun résumé exploitable.">
      <ResultProvenance mode={active.summary.executionMode}/>
      {active.summary.text&&<p className="summary-text">{active.summary.text}</p>}
      <Citations citations={active.summary.citations} blocks={blocks} sourceId={id}/>
      <Warnings values={active.summary.warnings}/>
    </ResultNotice>}
  </Panel>;
}

function ConceptPanel({source,prepared}:{source:Source;prepared:PreparedDocument}){
  const {loaded,setLoaded,retry}=useS2State(source.id,readConceptCandidates);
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
      const value=await generateConceptCandidates(source.id,active.mode==='llm',controller.signal);
      if(running.current===controller&&!controller.signal.aborted)setLoaded({state:'ready',value});
    }
    catch(error){if(running.current===controller&&!controller.signal.aborted)setActionError(errorMessage(error));}
    finally{if(running.current===controller){running.current=null;setBusy(false);}}
  }
  return <Panel title="Notions candidates détectées (S2)" busy={busy}>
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
  </Panel>;
}

function TransmissionNotice(){
  return <p className="notice notice-warning">Le texte préparé pourrait être envoyé au fournisseur de modèle configuré dans S2. Rien ne sera envoyé avant ton autorisation explicite via un bouton « Autoriser l’envoi ».</p>;
}

function ResultProvenance({mode}:{mode:'mock'|'llm'}){
  return <p className="assist-note">Provenance : S2, mode {mode==='llm'?'LLM':'mock local'}.</p>;
}

function ResultNotice({status,empty,children}:{status:'ready'|'partial'|'empty';empty:string;children:ReactNode}){
  if(status==='empty')return <p className="notice" role="status">{empty}</p>;
  return <div className="semantic-output">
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
