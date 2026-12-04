import {useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react';
import {sourceOriginal,type Source,type DocumentBlock} from '../api';
import {formatMediaTime,isMediaKind,validMediaTime} from '../media-model';
import {analyzeCandidates,conceptFeedbackPath,readCandidates,type Candidate,type Citation,type ConceptState} from './concept-model';
import {SummaryFeedback} from '../summaries/SummaryFeedback';
import './concepts.css';

const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les notions candidates. Réessaie.';
const validPage=(page:unknown):page is number=>typeof page==='number'&&Number.isSafeInteger(page)&&page>0;
const blockAnchor=(id:string)=>'source-block-'+encodeURIComponent(id);

export function ConceptCandidatesPanel({source}:{source:Source}){
  const prefix=useId();
  const {id,prepared}=source;
  const [loaded,setLoaded]=useState<{data:ConceptState;sourceId:string;prepared:Source['prepared']}|null>(null);
  const state=loaded?.sourceId===id&&loaded.prepared===prepared?loaded.data:null;
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0),[allowProvider,setAllowProvider]=useState(false);
  const job=useRef<AbortController|null>(null);
  const blocks=useMemo(()=>new Map((prepared?.blocks??[]).map(block=>[block.blockId,block])),[prepared]);
  useEffect(()=>{
    const request=new AbortController();
    job.current?.abort();job.current=null;
    setLoaded(null);setBusy(false);setError('');setAllowProvider(false);
    void readCandidates(id,request.signal).then(result=>{
      if(!request.signal.aborted)setLoaded({data:result,sourceId:id,prepared});
    }).catch(cause=>{if(!request.signal.aborted)setError(failure(cause));});
    return ()=>{request.abort();job.current?.abort();};
  },[id,prepared,revision]);

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(job.current||!state?.enabled||!state.canAnalyze||!state.mode||(state.mode==='llm'&&!allowProvider))return;
    const controller=new AbortController();job.current=controller;
    setError('');setBusy(true);setAllowProvider(false);
    try{
      const data=await analyzeCandidates(id,controller.signal);
      if(!controller.signal.aborted)setLoaded({data,sourceId:id,prepared});
    }catch(cause){if(!controller.signal.aborted)setError(failure(cause));}
    finally{if(job.current===controller){job.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }

  const analysis=state?.analysis;
  const feedbackVersion=analysis&&analysis.status!=='empty'&&analysis.candidates.length>0&&/^[a-f0-9]{64}$/.test(analysis.feedbackVersion??'')
    ?analysis.feedbackVersion:undefined;
  const feedbackEndpoint=conceptFeedbackPath(id);
  return <section className="source-concepts" aria-labelledby={prefix+'heading'} aria-busy={busy}>
    <h3 id={prefix+'heading'}>Notions candidates de la source (S2)</h3>
    <p>Ce sont des propositions non contextualisées. S3 n’a pas évalué leur importance ni leur proximité avec les connaissances existantes. Aucune notion n’est créée dans la bibliothèque.</p>
    {!state&&!error&&<p role="status">Vérification des notions candidates disponibles…</p>}
    {error&&<div className="notice notice-error" role="alert">
      <p>{error}</p>{!state&&<button type="button" className="secondary" onClick={()=>setRevision(n=>n+1)}>Réessayer</button>}
    </div>}
    {state&&!state.enabled&&<p>L’analyse de notions candidates est désactivée sur ce pilote.</p>}
    {state?.enabled&&!state.canAnalyze&&<p>{state.reason==='too_large'?
      'Le texte préparé dépasse la taille que S2 peut analyser en une fois.':
      'Il faut du texte préparé par S1 avec des passages citables avant de lancer l’analyse.'}</p>}
    {state?.enabled&&state.canAnalyze&&!state.mode&&<p>L’analyse S2 est momentanément indisponible.</p>}
    {state?.enabled&&state.canAnalyze&&state.mode&&<form className="concept-form" onSubmit={event=>void submit(event)}>
      <p id={prefix+'privacy'}>{state.mode==='mock'?
        'Mode test : S2 utilise le texte préparé localement pour produire un résultat simulé, sans fournisseur d’IA.':
        'Le texte préparé est envoyé au module local S2. Le fournisseur d’IA configuré dans S2 peut traiter ce texte. Le fichier original n’est pas envoyé.'}</p>
      {state.mode==='llm'&&<label className="concept-consent">
        <input type="checkbox" checked={allowProvider} onChange={event=>setAllowProvider(event.currentTarget.checked)} disabled={busy}/>
        J’autorise l’envoi du texte préparé pour cette analyse
      </label>}
      <button className="secondary" type="submit" disabled={busy||state.mode==='llm'&&!allowProvider} aria-describedby={prefix+'privacy'}>
        {busy?'Analyse en cours…':analysis?'Relancer la détection des notions candidates':'Détecter des notions candidates'}
      </button>
    </form>}
    {busy&&<p role="status">S2 analyse le texte préparé.</p>}
    {analysis&&<div className="concept-result">
      {analysis.mode==='mock'&&<p className="assist-note">Résultat simulé, non généré par un modèle.</p>}
      {analysis.status==='partial'&&<p className="notice notice-warning" role="status">Analyse partielle. Vérifie les propositions et leurs passages.</p>}
      {analysis.status==='empty'||!analysis.candidates.length
        ?<p className="notice" role="status">S2 n’a retourné aucune notion candidate exploitable. La source et son texte préparé restent disponibles.</p>
        :<ul className="concept-list" aria-label="Notions candidates détectées">
          {analysis.candidates.map((candidate,index)=><CandidateCard key={index} candidate={candidate} source={source} blocks={blocks}/>)}
        </ul>}
      {analysis.flags.length>0&&<ul className="concept-flags" aria-label="Limites de l’analyse">
        {analysis.flags.map((flag,index)=><li key={index}>{flag}</li>)}
      </ul>}
    </div>}
    <SummaryFeedback key={feedbackEndpoint} endpoint={feedbackEndpoint} version={feedbackVersion} disabled={busy}
      subject="analysis" refresh={()=>setRevision(n=>n+1)}/>
  </section>;
}

function CandidateCard({candidate,source,blocks}:{candidate:Candidate;source:Source;blocks:Map<string,DocumentBlock>}){
  const verified=candidate.citations.filter(citation=>blocks.has(citation.blockId));
  return <li className="concept-card">
    <h4>{candidate.label}</h4>
    {candidate.definition?<p className="concept-description">{candidate.definition}</p>:<p className="assist-note">Aucune description renvoyée par S2.</p>}
    {candidate.aliases.length>0&&<p className="assist-note">Autres noms : {candidate.aliases.join(', ')}.</p>}
    {candidate.isInference&&<p className="assist-note">Inférence signalée par S2.</p>}
    {verified.length>0?<><p><strong>Passages cités</strong></p><ul className="concept-citations">
      {verified.map((citation,index)=><li key={index}><CitationReference source={source} citation={citation} block={blocks.get(citation.blockId)!}/></li>)}
    </ul></>:<p className="assist-note">Aucun passage citable n’est disponible pour cette proposition.</p>}
  </li>;
}

function CitationReference({source,citation,block}:{source:Source;citation:Citation;block:DocumentBlock}){
  const {blockId,page,timestampStartSec:start,timestampEndSec:end}=citation;
  const fromVerified=isMediaKind(source.kind)&&validMediaTime(start)&&start===block.sourceRef?.timestampStartSec;
  const toVerified=fromVerified&&validMediaTime(end)&&end>start&&end===block.sourceRef?.timestampEndSec;
  const pdf=source.kind==='pdf'||source.kind===undefined;
  return <div className="concept-reference">
    <button className="text-button" type="button" onClick={()=>document.getElementById(blockAnchor(blockId))?.focus()}>Bloc {blockId}</button>
    {pdf&&validPage(page)&&page===block.sourceRef?.page&&<a href={sourceOriginal(source.id,page)} target="_blank" rel="noopener noreferrer">Page {page} du PDF original</a>}
    {fromVerified&&<span>Repère média : {formatMediaTime(start)}{toVerified?' à '+formatMediaTime(end):''}</span>}
  </div>;
}
