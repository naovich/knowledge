import {useEffect,useId,useRef,useState} from 'react';
import {adoptS3ModelNotionTag,S3CoursePlanApiError,type S3SuggestedTag} from './s3-course-plan-api';

export function ModelPlanTagAdoption({domainId,courseId,receipt,tag,index,notionLabel,locked}:{
  domainId:string;courseId:string;receipt:string;tag:S3SuggestedTag;index:number;notionLabel:string;locked:boolean;
}){
  const id=useId(),review=useRef<HTMLHeadingElement>(null),prepare=useRef<HTMLButtonElement>(null);
  const request=useRef<AbortController|null>(null);
  const [confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false);
  const [error,setError]=useState(''),[stale,setStale]=useState(false);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{if(confirming)review.current?.focus();},[confirming]);

  async function confirm(){
    if(!tag.confirmation||!confirming||locked||request.current||saved||stale)return;
    const abort=new AbortController();request.current=abort;
    setBusy(true);setError('');
    try{
      await adoptS3ModelNotionTag(domainId,courseId,{receipt,suggestionIndex:index,choice:tag.confirmation,
        comparisonVersion:tag.comparisonVersion,confirm:true},abort.signal);
      if(!abort.signal.aborted){setSaved(true);setConfirming(false);}
    }catch(cause){
      if(!abort.signal.aborted){
        const code=cause instanceof S3CoursePlanApiError?cause.code:'';
        const changed=code==='S3_PLAN_TAG_CHANGED'||code==='S3_PLAN_TAG_CHOICE_REQUIRED';
        setStale(changed);
        setError(changed?'La comparaison n’est plus à jour. Génère un nouvel aperçu avant de confirmer.':
          code==='S3_PLAN_TAG_NOTION_REQUIRED'?'Ajoute d’abord cette notion au cours.':'L’ajout du tag n’a pas pu être confirmé.');
        setConfirming(false);
      }
    }finally{
      if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}
    }
  }

  if(tag.confirmation===null)return <p>Plusieurs tags ont le même contexte. Choisis-les manuellement depuis la notion.</p>;
  return <>
    {saved?<p role="status">Tag associé à la notion.</p>:!confirming&&!stale&&<button ref={prepare} type="button" disabled={locked||busy}
      onClick={()=>{setError('');setConfirming(true);}}>{tag.confirmation==='reuse'?'Préparer la réutilisation':'Préparer un nouveau tag du cours'}</button>}
    {confirming&&<aside aria-labelledby={id}>
      <h6 id={id} ref={review} tabIndex={-1}>Vérifier le tag à associer</h6>
      <p>{tag.confirmation==='reuse'?'Réutiliser le tag existant':'Créer un tag limité à ce cours'} : « {tag.label} » pour « {notionLabel} ».</p>
      <p>{tag.context} Aucun tag existant ne sera fusionné.</p>
      <div className="domains-actions">
        <button type="button" className="primary" disabled={locked||busy} onClick={()=>void confirm()}>Confirmer l’association du tag</button>
        <button type="button" disabled={busy} onClick={()=>{setConfirming(false);requestAnimationFrame(()=>prepare.current?.focus());}}>Annuler le tag</button>
      </div>
    </aside>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
  </>;
}
