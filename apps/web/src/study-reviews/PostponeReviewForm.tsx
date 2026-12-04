import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError} from '../domains/domain-model';
import {formatDay,localAfter,postponeReview,type ReviewPlan} from './model';

export function PostponeReviewForm({plan,today,onCancel,onSaved,refresh}:{
  plan:ReviewPlan;today:string;onCancel:()=>void;onSaved:(plan:ReviewPlan)=>void;refresh:()=>void;
}){
  const prefix=useId();
  const minimum=nextPostponementDate(plan.dueDate,today);
  const [date,setDate]=useState(minimum),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const [conflictAt,setConflictAt]=useState<number|null>(null);
  const controller=useRef<AbortController|null>(null);
  const conflicted=conflictAt===plan.revision;
  const recovered=conflictAt!==null&&!conflicted;
  const valid=!!date&&date>=minimum;
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!valid||conflicted||controller.current)return;
    const pending=new AbortController();controller.current=pending;setSaving(true);setError('');setConflictAt(null);
    try{
      const payload=await postponeReview(plan.id,{expectedRevision:plan.revision,dueDate:date},pending.signal);
      if(!pending.signal.aborted)onSaved(payload.plan);
    }catch(cause){
      if(pending.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='STALE_STUDY_REVIEW'){
        setConflictAt(plan.revision);
        setError('Le planning a été modifié ailleurs. Recharge la date enregistrée avant de confirmer ton report.');
      }else setError(cause instanceof Error?cause.message:'Impossible de reporter cette révision.');
    }finally{
      if(controller.current===pending)controller.current=null;
      if(!pending.signal.aborted)setSaving(false);
    }
  }

  return <form className="revision-card" aria-label={'Reporter : '+plan.notionName} onSubmit={submit}>
    <p>Reporter change seulement la date du planning. Aucune séance ni auto-évaluation n’est enregistrée.</p>
    <p>Date actuelle : <time dateTime={plan.dueDate}>{formatDay(plan.dueDate)}</time></p>
    {recovered&&<p role="status">Date enregistrée rechargée. Vérifie la date choisie avant de confirmer.</p>}
    <label htmlFor={prefix+'date'}>Nouvelle date de révision</label>
    <input id={prefix+'date'} type="date" min={minimum} required value={date} disabled={saving}
      onChange={event=>setDate(event.currentTarget.value)}/>
    <p className="assist-note">Date proposée : {formatDay(minimum)}. Tu peux choisir une date ultérieure.</p>
    {error&&!recovered&&<p role="alert">{error}</p>}
    {conflicted&&<button className="secondary" type="button" onClick={refresh}>Recharger l’état du planning</button>}
    {recovered&&!valid&&<button className="secondary" type="button" onClick={()=>setDate(minimum)}>Choisir la date proposée</button>}
    <div className="reader-actions">
      <button className="primary" type="submit" disabled={!valid||saving||conflicted}>{saving?'Enregistrement…':'Confirmer le report'}</button>
      <button className="secondary" type="button" disabled={saving} onClick={onCancel}>Annuler</button>
    </div>
  </form>;
}

function nextPostponementDate(dueDate:string,today:string){
  const later=dueDate>=today?dueDate:today;
  const [year,month,day]=later.split('-').map(Number);
  return localAfter(1,new Date(year!,month!-1,day!,12));
}
