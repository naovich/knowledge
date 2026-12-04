import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError,domainRequest} from '../domains/domain-model';

const reasons={
  inaccurate:'Inexact',unsafe:'Dangereux',inappropriate:'Inapproprié',off_topic:'Hors sujet',biased:'Biaisé',other:'Autre',
} as const;
const commentLimit=1500;
type Reason=keyof typeof reasons;
type Draft={version:string;reason:Reason|'';comment:string;stale?:'summary'|'preparation'};
type Receipt={id:string;reason:Reason;createdAt:string;status:'recorded_locally'};

export function SummaryFeedback({endpoint,version,disabled,refresh,reloadPreparation,subject='summary'}:{
  endpoint:string;version?:string;disabled:boolean;refresh:()=>void;reloadPreparation?:()=>void;subject?:'summary'|'analysis';
}){
  const prefix=useId(),analysis=subject==='analysis';
  const [draft,setDraft]=useState<Draft|null>(null),[receipt,setReceipt]=useState<{version:string;data:Receipt}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=useRef<AbortController|null>(null);
  const reasonField=useRef<HTMLSelectElement>(null),opener=useRef<HTMLButtonElement>(null);
  const restoreFocus=useRef(false);
  const currentReceipt=Boolean(version&&receipt?.version===version&&receipt.data.status==='recorded_locally');
  const obsolete=Boolean(draft&&(draft.stale||draft.version!==version));
  useEffect(()=>()=>{pending.current?.abort();},[]);
  useEffect(()=>{
    if(draft&&!obsolete)reasonField.current?.focus();
    else if(!draft&&restoreFocus.current){restoreFocus.current=false;opener.current?.focus();}
  },[draft?.version,obsolete]);

  function discard(){
    restoreFocus.current=true;setDraft(null);setError('');
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||obsolete||pending.current||!draft?.reason)return;
    const comment=draft.comment.trim();
    if(comment.length>commentLimit||(draft.reason==='other'&&!comment))return;
    const controller=new AbortController();pending.current=controller;setBusy(true);setError('');
    try{
      const payload=await domainRequest<{feedback:Receipt}>(endpoint,controller.signal,'POST',{version:draft.version,reason:draft.reason,...(comment?{comment}:{})});
      if(!controller.signal.aborted){
        setReceipt({version:draft.version,data:payload.feedback});setDraft(null);
      }
    }catch(cause){
      if(controller.signal.aborted)return;
      const code=cause instanceof DomainApiError?cause.code:'';
      if(reloadPreparation&&['STALE_BOOK_VERSION','BOOK_SEGMENT_NOT_FOUND'].includes(code)){
        setDraft({...draft,stale:'preparation'});
      }else if(['STALE_SUMMARY_VERSION','SUMMARY_NOT_FOUND','STALE_CONCEPT_FEEDBACK_VERSION','CONCEPT_ANALYSIS_NOT_FOUND','SOURCE_NOT_FOUND'].includes(code)){
        setDraft({...draft,stale:'summary'});
      }else setError(code==='SUMMARY_SOURCE_BUSY'
        ?'La source est en cours de préparation ou de modification. Ton brouillon est conservé ; réessaie quand elle sera prête.'
        :'Impossible de confirmer l’enregistrement local. Ton brouillon est conservé.');
    }finally{
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  if(!version&&!draft)return null;
  return <section className="summary-feedback" aria-labelledby={prefix+'heading'}>
    <h4 id={prefix+'heading'}>{analysis?'Signalement local de l’analyse':'Signalement local du résumé'}</h4>
    <p id={prefix+'local'}>{analysis&&'Le signalement concerne toute la liste affichée, pas une notion individuelle. '}Le signalement reste dans cette application. Il n’est transmis ni au fournisseur d’IA ni à une équipe de modération.</p>
    {currentReceipt&&<p role="status">Signalement enregistré localement.</p>}
    {!draft&&version&&receipt?.version!==version&&<button ref={opener} className="secondary" type="button" disabled={disabled}
      onClick={()=>{setReceipt(null);setDraft({version,reason:'',comment:''});}}>{analysis?'Signaler cette analyse':'Signaler ce résumé'}</button>}
    {draft&&<form className="summary-form" aria-label={analysis?'Signalement de l’analyse':'Signalement du résumé'} aria-describedby={prefix+'local'} onSubmit={event=>void submit(event)}>
      {obsolete&&<p role="alert">Ce brouillon concerne {analysis?'une analyse':'un résumé'} qui n’est plus disponible dans cette version. Ce brouillon ne sera pas associé à un autre résultat. Si une tentative précédente a été interrompue, son enregistrement n’a pas pu être confirmé.</p>}
      <label htmlFor={prefix+'reason'}>Motif</label>
      <select id={prefix+'reason'} ref={reasonField} value={draft.reason} required disabled={obsolete||busy||disabled}
        onChange={event=>{setDraft({...draft,reason:event.currentTarget.value as Reason|''});setError('');}}>
        <option value="">Choisir un motif</option>
        {Object.entries(reasons).map(([reason,label])=><option key={reason} value={reason}>{label}</option>)}
      </select>
      <label htmlFor={prefix+'comment'}>Commentaire</label>
      <textarea id={prefix+'comment'} value={draft.comment} maxLength={commentLimit} rows={3}
        required={draft.reason==='other'&&!obsolete} readOnly={obsolete||busy||disabled}
        aria-describedby={prefix+'comment-hint'}
        onChange={event=>{setDraft({...draft,comment:event.currentTarget.value});setError('');}}/>
      <p id={prefix+'comment-hint'}>{draft.reason==='other'?'Précise le motif « Autre ».':'Facultatif. Indique ce qui pose problème.'} N’ajoute ni identifiants, ni secrets (mots de passe ou clés), ni données privées.</p>
      {error&&<p role="alert">{error}</p>}
      {!obsolete&&<button className="secondary" type="submit"
        disabled={disabled||busy||!draft.reason||(draft.reason==='other'&&!draft.comment.trim())}>
        {busy?'Enregistrement…':'Enregistrer le signalement'}
      </button>}
      {draft.stale==='summary'&&version===draft.version&&<button className="secondary" type="button" disabled={busy||disabled} onClick={refresh}>{analysis?'Actualiser l’analyse':'Actualiser le résumé'}</button>}
      {draft.stale==='preparation'&&reloadPreparation&&<>
        {draft.comment&&<p>Copie le commentaire si tu souhaites le conserver avant de recharger le passage.</p>}
        <button className="secondary" type="button" disabled={busy||disabled} onClick={reloadPreparation}>Recharger le passage</button>
      </>}
      <button className="secondary" type="button" disabled={busy} onClick={discard}>Abandonner ce brouillon</button>
    </form>}
  </section>;
}
