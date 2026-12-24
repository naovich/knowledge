import {useEffect,useId,useRef,useState} from 'react';
import {readAnswerFeedbackEnabled,requestAnswerFeedback,type AnswerFeedback} from './revision-api';

const verdicts={complete:'Réponse complète',partial:'Réponse partielle',incorrect:'Réponse à revoir',uncertain:'Correction incertaine'} as const;

/** On request only: the saved written answer is compared with the reference by the server's AI model; a clear verdict counts. */
export function RevisionAnswerFeedback({sessionId,attemptId,onCounted}:{sessionId:string;attemptId:string;onCounted?:()=>void}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false);
  const [result,setResult]=useState<AnswerFeedback|null>(null),[counted,setCounted]=useState(false),[error,setError]=useState('');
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
      if(!c.signal.aborted){setResult(answer.feedback);setCounted(answer.counted===true);if(answer.counted)onCounted?.();}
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
    {!result&&<><p>Ta réponse et le contenu de la notion sont envoyés à l’IA, qui les compare. Son avis compte dans ta progression, un peu moins qu’un exercice corrigé par l’application.</p>
      <button type="button" className="primary" disabled={busy} onClick={()=>void ask()}>Corriger ma réponse avec l’IA</button></>}
    {busy&&<p role="status">Correction en cours…</p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<div role="status">
      <p><strong>{verdicts[result.verdict]}</strong>{result.verdict==='uncertain'?' : le modèle n’a pas pu juger ta réponse de façon fiable.':''}</p>
      {list('Ce qui est juste',result.correctPoints)}
      {list('Erreurs',result.errors)}
      {list('Ce qui manque',result.missing)}
      <p><strong>Pour progresser :</strong> {result.nextStep}</p>
      <p>{counted?'Cette correction compte dans ta progression et fixe la prochaine révision. L’IA peut se tromper : compare avec la notion.':'Correction indicative : elle ne compte pas dans ta progression.'}</p>
    </div>}
  </section>;
}
