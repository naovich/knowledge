import {useEffect,useId,useRef,useState} from 'react';
import {readVisualFeedbackEnabled,requestVisualFeedback,type VisualFeedback} from './revision-api';

const labels={met:'Critère satisfait',needs_work:'À retravailler',missing:'Élément manquant'} as const;

export function RevisionVisualFeedback({sessionId,attemptId,criteria}:{sessionId:string;attemptId:string;criteria:readonly string[]}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false);
  const [result,setResult]=useState<VisualFeedback|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    const c=new AbortController();
    void readVisualFeedbackEnabled(c.signal).then(enabled=>{if(!c.signal.aborted)setEnabled(enabled);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  async function ask(){
    if(!enabled||request.current||result)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{
      const answer=await requestVisualFeedback(sessionId,attemptId,c.signal);
      if(!c.signal.aborted)setResult(answer.feedback);
    }catch(cause){
      if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Le retour simulé n’est pas disponible.');
    }finally{
      if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}
    }
  }
  if(!enabled)return null;
  return <section className="revision-answer-photo" aria-labelledby={id} aria-busy={busy}>
    <h4 id={id}>Retour sur ta transcription (simulation)</h4>
    <p>Seul le texte vérifié est analysé. La photo n’est pas envoyée à l’IA et aucun score n’est enregistré.</p>
    {!result&&<button type="button" className="secondary" disabled={busy} onClick={()=>void ask()}>
      Demander un retour simulé sur le texte vérifié
    </button>}
    {busy&&<p role="status">Préparation du retour simulé…</p>}
    {error&&<p role="alert">{error}</p>}
    {result?.status==='uncertain'&&<div role="status"><p><strong>Le retour est incertain.</strong> Aucun critère n’a été évalué.</p><p>{result.clarification}</p></div>}
    {result?.status==='feedback'&&<div role="status">
      <ul>{result.findings.map((item,index)=><li key={item.criterionId}>
        <strong>{criteria[index]} : {labels[item.verdict]}</strong>
        {item.answerExcerpt&&<blockquote>{item.answerExcerpt}</blockquote>}
        <p>{item.explanation}</p>
      </li>)}</ul>
      <p><strong>Pour progresser :</strong> {result.nextStep}</p>
    </div>}
  </section>;
}
