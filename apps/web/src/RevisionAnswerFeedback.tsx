import {useEffect,useId,useRef,useState} from 'react';
import {readAnswerFeedbackEnabled,requestAnswerFeedback,type AnswerFeedback} from './revision-api';

const verdicts={complete:'Réponse complète',partial:'Réponse partielle',incorrect:'Réponse à revoir',uncertain:'Correction incertaine'} as const;

/** On request only: the saved written answer is compared with the reference by the server's AI model. No score. */
export function RevisionAnswerFeedback({sessionId,attemptId}:{sessionId:string;attemptId:string}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false);
  const [result,setResult]=useState<AnswerFeedback|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    const c=new AbortController();
    void readAnswerFeedbackEnabled(c.signal).then(value=>{if(!c.signal.aborted)setEnabled(value);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  async function ask(){
    if(!enabled||request.current||result)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{
      const answer=await requestAnswerFeedback(sessionId,attemptId,c.signal);
      if(!c.signal.aborted)setResult(answer.feedback);
    }catch(cause){
      if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'La correction par l’IA n’est pas disponible.');
    }finally{
      if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}
    }
  }
  if(!enabled)return null;
  const list=(title:string,items:string[])=>items.length>0&&<><p><strong>{title}</strong></p><ul>{items.map((item,index)=><li key={index+':'+item}>{item}</li>)}</ul></>;
  return <section className="revision-answer-feedback" aria-labelledby={id} aria-busy={busy}>
    <h4 id={id}>Correction par l’IA</h4>
    {!result&&<><p>Ta réponse, la question et le contenu de référence sont envoyés au modèle d’IA configuré sur ce serveur. Aucun score n’est enregistré.</p>
      <button type="button" className="secondary" disabled={busy} onClick={()=>void ask()}>Corriger ma réponse avec l’IA</button></>}
    {busy&&<p role="status">Correction en cours…</p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<div role="status">
      <p><strong>{verdicts[result.verdict]}</strong>{result.verdict==='uncertain'?' : le modèle n’a pas pu juger ta réponse de façon fiable.':''}</p>
      {list('Ce qui est juste',result.correctPoints)}
      {list('Erreurs',result.errors)}
      {list('Ce qui manque',result.missing)}
      <p><strong>Pour progresser :</strong> {result.nextStep}</p>
      <p>Correction indicative, sans score de maîtrise.</p>
    </div>}
  </section>;
}
