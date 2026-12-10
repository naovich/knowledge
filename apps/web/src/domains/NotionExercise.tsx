import {useEffect,useId,useRef,useState} from 'react';
import {readAnswerFeedbackEnabled,type AnswerFeedback} from '../revision-api';
import {domainRequest} from './domain-model';

export type ExerciseProposal={kind:'exercise';statement:string;steps:Array<{instruction:string;hint:string}>;solution:string};
const verdicts={complete:'Réponse complète',partial:'Réponse partielle',incorrect:'Réponse à revoir',uncertain:'Correction incertaine'} as const;
export const exerciseAnswerLimit=3_000;
/** The text sent as the question: the statement and its numbered steps, as the learner saw them. */
export function exerciseQuestion(exercise:ExerciseProposal){
  return [exercise.statement,...exercise.steps.map((step,index)=>'Étape '+(index+1)+' : '+step.instruction)].join('\n');
}

/**
 * A guided exercise written by the AI (E6-US07): practice before being assessed. The learner works step by step with
 * optional hints, then asks the AI for a correction or reads the worked solution. Nothing is saved and nothing is scored.
 */
export function NotionExercise({exercise,onClose}:{exercise:ExerciseProposal;onClose:()=>void}){
  const id=useId(),request=useRef<AbortController|null>(null);
  const [answer,setAnswer]=useState(''),[aiEnabled,setAiEnabled]=useState(false),[busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState<AnswerFeedback|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    const c=new AbortController();
    void readAnswerFeedbackEnabled(c.signal).then(value=>{if(!c.signal.aborted)setAiEnabled(value);}).catch(()=>{});
    return ()=>{c.abort();request.current?.abort();};
  },[]);
  async function correct(){
    if(busy||!answer.trim())return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setFeedback(null);
    try{
      const result=await domainRequest<{feedback:AnswerFeedback}>('/api/practice/answer-feedback',c.signal,'POST',
        {question:exerciseQuestion(exercise),reference:exercise.solution,answer:answer.trim()});
      if(!c.signal.aborted)setFeedback(result.feedback);
    }catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'La correction par l’IA n’est pas disponible.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  const list=(title:string,items:string[])=>items.length>0&&<><p><strong>{title}</strong></p><ul>{items.map((item,index)=><li key={index+':'+item}>{item}</li>)}</ul></>;
  return <div className="notion-exercise" aria-labelledby={id} aria-busy={busy}>
    <h3 id={id}>Exercice guidé</h3>
    <p style={{whiteSpace:'pre-wrap'}}>{exercise.statement}</p>
    <ol>{exercise.steps.map((step,index)=><li key={index}>{step.instruction}
      <details><summary>Indice</summary><p>{step.hint}</p></details></li>)}</ol>
    <label htmlFor={id+'-answer'}>Ta réponse (en suivant les étapes)</label>
    <textarea id={id+'-answer'} rows={6} maxLength={exerciseAnswerLimit} value={answer} disabled={busy}
      onChange={event=>{setAnswer(event.currentTarget.value);setFeedback(null);}}/>
    <div className="notion-tutor-actions">
      {aiEnabled&&<button type="button" className="primary" disabled={busy||!answer.trim()} onClick={()=>void correct()}>Corriger ma réponse avec l’IA</button>}
      <button type="button" className="secondary" disabled={busy} onClick={onClose}>Fermer l’exercice</button>
    </div>
    {aiEnabled&&<p>Ta réponse, l’exercice et son corrigé sont envoyés au modèle d’IA configuré sur ce serveur. C’est un entraînement : rien n’est enregistré ni noté.</p>}
    {busy&&<p role="status">Correction en cours…</p>}
    {error&&<p role="alert">{error}</p>}
    {feedback&&<div role="status">
      <p><strong>{verdicts[feedback.verdict]}</strong>{feedback.verdict==='uncertain'?' : le modèle n’a pas pu juger ta réponse de façon fiable.':''}</p>
      {list('Ce qui est juste',feedback.correctPoints)}
      {list('Erreurs',feedback.errors)}
      {list('Ce qui manque',feedback.missing)}
      <p><strong>Pour progresser :</strong> {feedback.nextStep}</p>
    </div>}
    <details><summary>Voir le corrigé détaillé</summary><p style={{whiteSpace:'pre-wrap'}}>{exercise.solution}</p></details>
  </div>;
}
