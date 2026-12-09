import {useEffect,useId,useRef,useState} from 'react';
import {adoptS3ModelNotionLink,S3CoursePlanApiError,type S3SuggestedNotionLink} from './s3-course-plan-api';

export function ModelPlanLinkAdoption({domainId,courseId,receipt,pair,from,to,locked}:{
  domainId:string;courseId:string;receipt:string;pair:S3SuggestedNotionLink;from:string;to:string;locked:boolean;
}){
  const id=useId(),review=useRef<HTMLHeadingElement>(null),prepare=useRef<HTMLButtonElement>(null);
  const request=useRef<AbortController|null>(null);
  const [confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{if(confirming)review.current?.focus();},[confirming]);

  async function confirm(){
    if(!confirming||locked||request.current||saved)return;
    const abort=new AbortController();request.current=abort;
    setBusy(true);setError('');
    try{
      await adoptS3ModelNotionLink(domainId,courseId,{receipt,...pair,confirm:true},abort.signal);
      if(!abort.signal.aborted){setSaved(true);setConfirming(false);}
    }catch(cause){
      if(!abort.signal.aborted){
        const messages:Record<string,string>={
          S3_PLAN_LINK_NOTIONS_REQUIRED:'Ajoute d’abord les deux notions à ce cours.',
          S3_PLAN_LINK_CHANGED:'Une notion, une source ou le cours a changé. Vérifie le plan avant de réessayer.',
          DUPLICATE_NOTION_LINK:'Ces deux notions sont déjà liées. Le lien existant reste inchangé.',
        };
        setError(cause instanceof S3CoursePlanApiError?messages[cause.code]??'L’ajout du lien n’a pas pu être confirmé.':
          'L’ajout du lien n’a pas pu être confirmé.');
        setConfirming(false);
      }
    }finally{
      if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}
    }
  }

  return <>
    {saved?<p role="status">Lien simple ajouté au cours.</p>:!confirming&&<button ref={prepare} type="button" disabled={locked||busy}
      onClick={()=>{setError('');setConfirming(true);}}>Préparer le lien</button>}
    {confirming&&<aside aria-labelledby={id}>
      <h6 id={id} ref={review} tabIndex={-1}>Vérifier le lien simple</h6>
      <p>{from} ↔ {to}. Aucune notion ne sera créée et aucun prérequis ne sera ajouté.</p>
      <div className="domains-actions">
        <button type="button" className="primary" disabled={locked||busy} onClick={()=>void confirm()}>Confirmer l’ajout de ce lien</button>
        <button type="button" disabled={busy} onClick={()=>{setConfirming(false);requestAnimationFrame(()=>prepare.current?.focus());}}>Annuler le lien</button>
      </div>
    </aside>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
  </>;
}
