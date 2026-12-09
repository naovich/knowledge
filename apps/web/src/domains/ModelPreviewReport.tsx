import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {reportS3ModelPreview,S3CoursePlanApiError} from './s3-course-plan-api';

const reasons={
  inaccurate:'Inexact',unsafe:'Dangereux',inappropriate:'Inapproprié','off-topic':'Hors sujet',biased:'Biaisé',other:'Autre',
} as const;
const feedback:Record<string,string>={
  MODEL_REPORT_PREVIEW_UNAVAILABLE:'Cet aperçu n’est plus disponible pour un signalement.',
  MODEL_REPORT_ALREADY_SAVED:'Cet aperçu a déjà été signalé.',
  INVALID_MODEL_REPORT:'Vérifie le motif et le commentaire.',
};

export function ModelPreviewReport({domainId,courseId,receipt}:{domainId:string;courseId:string;receipt:string}){
  const prefix=useId(),reasonInput=useRef<HTMLSelectElement>(null),openButton=useRef<HTMLButtonElement>(null),running=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false);
  const [reason,setReason]=useState(''),[comment,setComment]=useState(''),[error,setError]=useState('');
  useEffect(()=>()=>{running.current?.abort();},[]);
  useEffect(()=>{if(open)reasonInput.current?.focus();},[open]);

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(running.current||!Object.hasOwn(reasons,reason)||(reason==='other'&&!comment.trim()))return;
    const controller=new AbortController();running.current=controller;setBusy(true);setError('');
    try{
      await reportS3ModelPreview(domainId,courseId,{receipt,reason,comment},controller.signal);
      if(!controller.signal.aborted){setSaved(true);setOpen(false);}
    }catch(cause){
      if(!controller.signal.aborted)setError(cause instanceof S3CoursePlanApiError?
        feedback[cause.code]??'Impossible d’enregistrer le signalement. Réessaie.':'Impossible d’enregistrer le signalement. Réessaie.');
    }finally{if(running.current===controller){running.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }

  return <div className="domains-form">
    {saved?<p role="status">Signalement enregistré dans Knowledge.</p>:!open?
      <button ref={openButton} type="button" onClick={()=>setOpen(true)}>Signaler cet aperçu</button>:
      <form aria-label="Signaler un aperçu IA" onSubmit={submit}>
        <p>Le motif, ton commentaire et le texte du plan généré seront enregistrés dans Knowledge. Rien n’est renvoyé au fournisseur IA.</p>
        <label htmlFor={prefix+'reason'}>Motif du signalement</label>
        <select ref={reasonInput} id={prefix+'reason'} value={reason} onChange={event=>setReason(event.currentTarget.value)} disabled={busy} required>
          <option value="">Choisir un motif…</option>
          {Object.entries(reasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <label htmlFor={prefix+'comment'}>{reason==='other'?'Précision (obligatoire)':'Commentaire (facultatif)'}</label>
        <textarea id={prefix+'comment'} maxLength={1000} value={comment} disabled={busy} required={reason==='other'}
          onChange={event=>setComment(event.currentTarget.value)}/>
        {error&&<p role="alert" className="domains-error">{error}</p>}
        <div className="domains-actions">
          <button type="submit" disabled={busy||!reason||(reason==='other'&&!comment.trim())}>Enregistrer le signalement</button>
          <button type="button" disabled={busy} onClick={()=>{
            setOpen(false);setReason('');setComment('');setError('');
            requestAnimationFrame(()=>openButton.current?.focus());
          }}>Annuler le signalement</button>
        </div>
      </form>}
  </div>;
}
