import {useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError} from '../domains/domain-model';
import {getNotion} from '../domains/notion-model';
import {normalizedSearch} from '../domains/notion-links-model';
import {getTree} from '../library-tree/tree-model';
import {assessments,formatDay,libraryCandidates,localAfter,maxReviewResponseLength,phase,planReview,readPlans,reasons,recordSession,reviewsRoute,scopedTarget,targetKey,
  type Assessment,type Candidate,type ReviewPlan,type ReviewReason,type ReviewScope} from './model';
import {PostponeReviewForm} from './PostponeReviewForm';
import {ExamReviewPanel} from './ExamReviewPanel';
import {suggestMaintenanceReview} from './maintenance-review-model';
import './study-reviews.css';

const message=(error:unknown)=>error instanceof Error?error.message:'La révision est momentanément indisponible.';
type Load<T>={phase:'loading'}|{phase:'error';error:string}|{phase:'ready';value:T};
export function StudyReviewsPage({scope}:{scope:ReviewScope}){
  const fixed=scopedTarget(scope),invalid=Object.keys(scope).length>0&&!fixed;
  const [state,setState]=useState<Load<ReviewPlan[]>>({phase:'loading'});
  const [attempt,setAttempt]=useState(0),[forming,setForming]=useState(Boolean(fixed)),[notice,setNotice]=useState('');
  const [exam,setExam]=useState(false);
  const planningRequest=useRef<AbortController|null>(null);
  const examMode=exam&&!fixed&&!invalid;
  function refresh(){setAttempt(value=>value+1);}
  function replacePlans(plans:ReviewPlan[]){
    planningRequest.current?.abort();
    setState({phase:'ready',value:plans});
  }
  useEffect(()=>{
    const controller=new AbortController();
    planningRequest.current=controller;
    void readPlans(controller.signal).then(result=>{
      if(!controller.signal.aborted)setState({phase:'ready',value:result.plans});
    }).catch(error=>{if(!controller.signal.aborted)setState({phase:'error',error:message(error)});});
    return ()=>{
      controller.abort();
      if(planningRequest.current===controller)planningRequest.current=null;
    };
  },[attempt]);
  const all=state.phase==='ready'?state.value:[];
  const scoped=fixed?all.filter(row=>targetKey(fixed)===targetKey(row.target)):all;
  const plans=scoped.slice().sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.notionName.localeCompare(b.notionName,'fr'));
  const today=localAfter(0);
  const showingForm=forming&&(!fixed||!plans.some(plan=>plan.available));
  function update(plan:ReviewPlan,note:string){
    setState(current=>({phase:'ready',value:[plan,...(current.phase==='ready'?current.value:[]).filter(row=>row.id!==plan.id)]}));
    setNotice(note);
  }
  const card=(plan:ReviewPlan)=><ReviewCard key={plan.id} plan={plan} today={today} refresh={refresh}
    onSaved={newPlan=>update(newPlan,'Séance enregistrée et prochaine date mise à jour.')}
    onPostponed={newPlan=>update(newPlan,'Révision reportée. Aucune séance ajoutée.')}/>;
  return <section className="panel study-reviews" aria-labelledby="study-reviews-title">
    <div className="reader-actions"><Link to="/workspace">Retour à mon espace</Link>
      {Object.keys(scope).length>0&&<Link to={reviewsRoute} search={{}}>Voir tout le planning</Link>}
    </div>
    <h1 id="study-reviews-title">Planning de révision</h1>
    <p>Choisis une notion, la date et la raison de la revoir. Seules tes séances explicitement enregistrées apparaissent ici. Une réponse est une auto-évaluation, pas une mesure de maîtrise.</p>
    {!fixed&&!invalid&&<div className="reader-actions" aria-label="Vue du planning">
      <button type="button" className="secondary" aria-pressed={!examMode} onClick={()=>setExam(false)}>Planning général</button>
      <button type="button" className="secondary" aria-pressed={examMode} onClick={()=>setExam(true)}>Avant un examen</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
    {state.phase==='loading'&&<p role="status">Chargement du planning…</p>}
    {state.phase==='error'&&<div role="alert" className="notice notice-error"><p>{state.error}</p><button className="secondary" type="button" onClick={()=>{setState({phase:'loading'});refresh();}}>Recharger le planning</button></div>}
    {invalid&&<p role="alert">La notion demandée n’est pas identifiée par un contexte complet. Reviens au planning général.</p>}
    {examMode&&state.phase==='ready'&&<ExamReviewPanel plans={all} today={today} renderPlan={card} onRefreshPlans={replacePlans}/>}
    {!invalid&&!examMode&&state.phase==='ready'&&<>
      {plans.length>0&&<p className="assist-note">Date du calendrier local : <time dateTime={today}>{formatDay(today)}</time> · Ordre : échéances les plus proches ou dépassées d’abord.</p>}
      {!plans.length&&<p className="notice">{fixed?'Aucune révision n’est planifiée pour cette notion.':'Aucune révision n’est planifiée. Choisis une notion pour commencer.'}</p>}
      {!showingForm&&(!fixed||!plans.some(plan=>plan.available))&&<button className="primary" type="button" onClick={()=>{setNotice('');setForming(true);}}>Planifier une révision</button>}
      {showingForm&&<PlanForm key={fixed?targetKey(fixed):'all'} scope={fixed} existing={new Set(all.filter(row=>row.available).map(row=>targetKey(row.target)))}
        onCancel={()=>setForming(false)} onSaved={plan=>{update(plan,'Révision planifiée.');setForming(false);}}/>}
      {plans.length>0&&<ul className="revision-plans" aria-label="Notions à réviser">{plans.map(card)}</ul>}
    </>}
  </section>;
}
type Fixed=ReturnType<typeof scopedTarget>;
function PlanForm({scope,existing,onCancel,onSaved}:{scope:Fixed;existing:Set<string>;onCancel:()=>void;onSaved:(plan:ReviewPlan)=>void}){
  const prefix=useId();
  const [inventory,setInventory]=useState<Load<{items:Candidate[];truncated:boolean}>>({phase:'loading'});
  const [attempt,setAttempt]=useState(0),[selection,setSelection]=useState(''),[filter,setFilter]=useState('');
  const [date,setDate]=useState(localAfter(0)),[reason,setReason]=useState<ReviewReason|''>(''),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    const controller=new AbortController();
    const read=scope?getNotion(scope,scope.notionId,controller.signal).then(notion=>({items:[{target:scope,name:notion.name,trail:''}],truncated:false}))
      :getTree({},controller.signal).then(tree=>({items:libraryCandidates(tree.roots),truncated:tree.truncated}));
    void read.then(value=>{if(!controller.signal.aborted)setInventory({phase:'ready',value});})
      .catch(error=>{if(!controller.signal.aborted)setInventory({phase:'error',error:message(error)});});
    return ()=>controller.abort();
  },[scope,attempt]);
  const options=useMemo(()=>inventory.phase==='ready'?inventory.value.items.filter(item=>normalizedSearch(item.name+' '+item.trail).includes(normalizedSearch(filter))):[],[inventory,filter]);
  const target=scope?options[0]:options.find(row=>targetKey(row.target)===selection);
  const duplicate=target&&existing.has(targetKey(target.target));
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!target||duplicate||!date||!reason||request.current)return;
    const controller=new AbortController();request.current=controller;setSaving(true);setError('');
    try{
      const payload=await planReview({target:target.target,dueDate:date,reason},controller.signal);
      if(!controller.signal.aborted)onSaved(payload.plan);
    }catch(cause){if(!controller.signal.aborted)setError(message(cause));}
    finally{if(request.current===controller)request.current=null;if(!controller.signal.aborted)setSaving(false);}
  }
  return <form className="revision-card" aria-label="Planifier une révision" onSubmit={submit}>
    {inventory.phase==='loading'&&<p role="status">Recherche des notions existantes…</p>}
    {inventory.phase==='error'&&<div role="alert"><p>{inventory.error}</p><button className="secondary" type="button" onClick={()=>{setInventory({phase:'loading'});setAttempt(n=>n+1);}}>Recharger les notions</button></div>}
    {inventory.phase==='ready'&&(inventory.value.items.length===0
      ?<p>Il n’y a pas encore de notion à planifier. <Link to="/domains">Ouvrir les domaines</Link>.</p>
      :<>
        {scope?<p>Notion : <strong>{target?.name}</strong></p>:<>
          <label htmlFor={prefix+'search'}>Rechercher une notion</label>
          <input type="search" id={prefix+'search'} value={filter} disabled={saving} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} onChange={event=>{setFilter(event.currentTarget.value);setSelection('');}}/>
          <label htmlFor={prefix+'notion'}>Notion à réviser</label>
          <select id={prefix+'notion'} required value={selection} disabled={saving} onChange={event=>setSelection(event.currentTarget.value)}>
            <option value="">Choisir une notion</option>
            {options.map(row=><option key={targetKey(row.target)} value={targetKey(row.target)} disabled={existing.has(targetKey(row.target))}>
              {row.name+' · '+row.trail+(existing.has(targetKey(row.target))?' (déjà planifiée)':'')}
            </option>)}
          </select>
          {!options.length&&<p>Aucune notion ne correspond à la recherche.</p>}
        </>}
        {inventory.value.truncated&&<p>La liste est limitée. Ouvre la notion dans son cours pour la planifier directement.</p>}
        <label htmlFor={prefix+'date'}>Date de révision</label>
        <input id={prefix+'date'} type="date" required value={date} disabled={saving} onChange={event=>setDate(event.currentTarget.value)}/>
        <label htmlFor={prefix+'reason'}>Raison de la révision</label>
        <select id={prefix+'reason'} value={reason} disabled={saving} onChange={event=>setReason(event.currentTarget.value as ReviewReason|'')} required>
          <option value="">Choisir une raison</option>{Object.entries(reasons).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
        <button className="primary" type="submit" disabled={!target||duplicate||!date||!reason||saving}>{saving?'Enregistrement…':'Ajouter au planning'}</button>
      </>)}
    {error&&<p role="alert">{error}</p>}
    <button className="secondary" type="button" disabled={saving} onClick={onCancel}>Annuler</button>
  </form>;
}

const timeFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
type PendingSession={assessment:Assessment;nextDueDate:string;responseNote:string;previousIds:Set<string>};
function ReviewCard({plan,today,onSaved,onPostponed,refresh}:{plan:ReviewPlan;today:string;onSaved:(plan:ReviewPlan)=>void;onPostponed:(plan:ReviewPlan)=>void;refresh:()=>void}){
  const prefix=useId();
  const [postponing,setPostponing]=useState(false);
  const [forming,setForming]=useState(false),[assessment,setAssessment]=useState<Assessment|''>(''),[next,setNext]=useState('');
  const [saving,setSaving]=useState(false),[error,setError]=useState(''),[conflictAt,setConflictAt]=useState<number|null>(null);
  const [response,setResponse]=useState(''),[attempted,setAttempted]=useState<PendingSession|null>(null);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const conflict=conflictAt===plan.revision;
  const suggested=(value:Assessment)=>localAfter(value==='again'?1:7);
  const maintenance=suggestMaintenanceReview(plan,assessment||null,today);
  const responseNote=response.trim();
  const invalidResponse=response.length>maxReviewResponseLength||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(response);
  const alreadySaved=Boolean(attempted&&attempted.assessment===assessment&&attempted.nextDueDate===next&&attempted.responseNote===responseNote
    &&plan.sessions.some(session=>!attempted.previousIds.has(session.id)&&session.assessment===assessment&&session.nextDueDate===next
      &&(session.responseNote??'')===responseNote));
  function open(){
    setAssessment('');setNext('');setError('');setConflictAt(null);setResponse('');setAttempted(null);setForming(true);
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!assessment||!next||next<today||invalidResponse||alreadySaved||conflict||request.current)return;
    const previousIds=new Set(plan.sessions.map(session=>session.id));
    setAttempted({assessment,nextDueDate:next,responseNote,previousIds});
    const controller=new AbortController();request.current=controller;setSaving(true);setError('');
    try{
      const payload=await recordSession(plan.id,{assessment,nextDueDate:next,expectedRevision:plan.revision,
        ...(responseNote?{responseNote}:{})},controller.signal);
      if(!controller.signal.aborted){onSaved(payload.plan);setForming(false);setConflictAt(null);}
    }catch(error){
      if(!controller.signal.aborted){
        if(error instanceof DomainApiError&&error.code==='STALE_STUDY_REVIEW')setConflictAt(plan.revision);
        setError(message(error));
      }
    }finally{if(request.current===controller)request.current=null;if(!controller.signal.aborted)setSaving(false);}
  }
  const urgency=phase(plan.dueDate,today);
  return <li className="revision-card">
    <h2>{plan.notionName}</h2><p>{[plan.domainName,plan.courseName,plan.sectionName].filter(Boolean).join(' › ')}</p>
    <p><strong>{urgency}</strong> · <time dateTime={plan.dueDate}>{formatDay(plan.dueDate)}</time> · {reasons[plan.reason]}</p>
    {plan.available?<div className="reader-actions">
      <Link to="/domains/$domainId/courses/$courseId/read" params={{domainId:plan.target.domainId,courseId:plan.target.courseId}}
        search={{section:plan.target.sectionId,notion:plan.target.notionId,fiche:true}}>Ouvrir la fiche de révision</Link>
      {!forming&&!postponing&&<>
        <button className="secondary" type="button" onClick={open}>Noter une séance</button>
        <button className="secondary" type="button" onClick={()=>setPostponing(true)}>Reporter</button>
      </>}
    </div>:<p className="notice">Cette notion n’est plus disponible. Son planning et ses séances précédentes sont conservés sans nouvelle saisie.</p>}
    {forming&&plan.available&&<form className="revision-card" aria-label={'Séance : '+plan.notionName} onSubmit={submit}>
      <label htmlFor={prefix+'assessment'}>Comment s’est passée la révision ?</label>
      <select id={prefix+'assessment'} value={assessment} disabled={saving} required onChange={event=>{
        const choice=event.currentTarget.value as Assessment|'';setAssessment(choice);setNext(choice&&plan.reason!=='entretien'?suggested(choice):'');
      }}>
        <option value="">Choisir une auto-évaluation</option>
        {Object.entries(assessments).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
      <label htmlFor={prefix+'next'}>Prochaine date de révision</label>
      <input id={prefix+'next'} type="date" required min={today} value={next} disabled={saving} onChange={event=>setNext(event.currentTarget.value)}/>
      {maintenance&&<div className="notice">
        <p>Suggestion d’entretien : dans {maintenance.days} jour{maintenance.days===1?'':'s'}, d’après tes auto-évaluations. Tu peux modifier la date.</p>
        <button className="secondary" type="button" disabled={saving||conflict} onClick={()=>setNext(maintenance.dueDate)}>
          Choisir le {formatDay(maintenance.dueDate)}
        </button>
      </div>}
      {assessment&&plan.reason!=='entretien'&&<p className="assist-note">Date proposée : {formatDay(suggested(assessment))}. Tu peux la modifier avant d’enregistrer.</p>}
      <label htmlFor={prefix+'response'}>Réponse personnelle (facultative)</label>
      <textarea id={prefix+'response'} value={response} rows={4} maxLength={maxReviewResponseLength} disabled={saving}
        aria-describedby={prefix+'response-help'} aria-invalid={invalidResponse}
        onChange={event=>setResponse(event.currentTarget.value)}/>
      <p className="assist-note" id={prefix+'response-help'}>Une note privée, conservée sur cet appareil dans l’historique de la séance et incluse si tu exportes tes données. Elle n’est ni notée ni envoyée à une IA. {response.length} / {maxReviewResponseLength}</p>
      {invalidResponse&&<p role="alert">La réponse doit être un texte valide de {maxReviewResponseLength} caractères au maximum.</p>}
      {alreadySaved&&<p role="status">Une séance identique figure déjà dans l’historique depuis ton dernier essai. Aucun nouvel enregistrement n’est nécessaire.</p>}
      {error&&!alreadySaved&&<p role="alert">{error}</p>}
      {(conflict||error)&&!alreadySaved&&<button className="secondary" type="button" disabled={saving} onClick={refresh}>Recharger l’état du planning</button>}
      <div className="reader-actions">
        <button className="primary" type="submit" disabled={!assessment||!next||next<today||saving||conflict||invalidResponse||alreadySaved}>{saving?'Enregistrement…':'Enregistrer la séance'}</button>
        <button className="secondary" type="button" disabled={saving} onClick={()=>setForming(false)}>Annuler</button>
      </div>
    </form>}
    {postponing&&plan.available&&<PostponeReviewForm plan={plan} today={today} refresh={refresh} onCancel={()=>setPostponing(false)}
      onSaved={newPlan=>{onPostponed(newPlan);setPostponing(false);}}/>}
    <details className="revision-history"><summary>Historique des séances</summary>
      {!plan.sessions.length?<p>Aucune séance enregistrée.</p>:<ul>
        {plan.sessions.slice().sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt)).map(session=><li key={session.id}>
          <time dateTime={session.occurredAt}>{timeFormat.format(new Date(session.occurredAt))}</time>
          {' · '+assessments[session.assessment]+' · Prochaine date : '}<time dateTime={session.nextDueDate}>{formatDay(session.nextDueDate)}</time>
          {session.responseNote&&<p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><strong>Réponse personnelle :</strong>{' '+session.responseNote}</p>}
        </li>)}
      </ul>}
    </details>
    {!!plan.adjustments?.length&&<details className="revision-history">
      <summary>Historique des reports</summary>
      <ul>{plan.adjustments.slice().reverse().map(adjustment=><li key={adjustment.id}>
        <time dateTime={adjustment.occurredAt}>{timeFormat.format(new Date(adjustment.occurredAt))}</time>
        {' · Du '}<time dateTime={adjustment.previousDueDate}>{formatDay(adjustment.previousDueDate)}</time>
        {' au '}<time dateTime={adjustment.dueDate}>{formatDay(adjustment.dueDate)}</time>
      </li>)}</ul>
    </details>}
  </li>;
}
