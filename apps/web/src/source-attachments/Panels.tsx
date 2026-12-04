import { useEffect,useId,useMemo,useRef,useState,type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { sourceOriginal,type Source } from '../api';
import { DomainApiError } from '../domains/domain-model';
import { addSourceAttachment,attachmentReferenceView,distinguishTargets,listAttachmentTargets,listSourceAttachments,listTargetAttachments,roleLabels,sourceReferences,targetKey,targetLabels,targetTrail,
  type AttachmentRole,type AttachmentTarget,type SourceAttachment,type TargetRef,
} from './model';
import './attachments.css';

const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les rattachements. Réessaie.';
const codeOf=(error:unknown)=>error instanceof DomainApiError?error.code:'';
const optionOrder=new Intl.Collator('fr',{numeric:true});
const options=(items:AttachmentTarget[],key:'courseId'|'domainId',name:'courseName'|'domainName')=>{
  const choices=[...new Map(items.map(item=>[item[key],item[name]])).entries()].sort((a,b)=>optionOrder.compare(a[1],b[1]));
  const totals=new Map<string,number>(),seen=new Map<string,number>();
  for(const [,label] of choices)totals.set(label,(totals.get(label)??0)+1);
  return choices.map(([id,label])=>{
    const rank=(seen.get(label)??0)+1,total=totals.get(label)??1;
    seen.set(label,rank);
    return [id,total>1?label+' ('+rank+'/'+total+')':label] as const;
  });
};
type Load<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};

function AttachmentRows({items,side}:{items:SourceAttachment[];side:'source'|'target'}){
  if(items.length===0)return <p>Aucun rattachement.</p>;
  return <ul className="source-attachments-list" aria-label="Rattachements">
    {items.map(item=>{
      const reference=attachmentReferenceView(item);
      return <li key={item.id}>
      <strong>{side==='source'?targetTrail(item.target):item.source.title||item.source.filename}</strong>
      <span className="source-attachment-role">{roleLabels[item.role]??item.role}</span>
      <span>{reference.label}</span>
      <a href={sourceOriginal(item.source.id,reference.page)} target="_blank" rel="noopener noreferrer">Consulter l’original</a>
      {side==='target'&&<Link to="/sources/$sourceId" params={{sourceId:item.source.id}} search={{context:''}}>Ouvrir la fiche source</Link>}
      {side==='source'&&item.target.kind==='notion'&&<Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
        params={{domainId:item.target.domainId,courseId:item.target.courseId,sectionId:item.target.sectionId,notionId:item.target.id}}>Ouvrir la notion</Link>}
    </li>;})}
  </ul>;
}

const newerPassage='La préparation a changé. Recharge le passage, puis choisis de nouveau une référence ou la source entière.';
const attachmentVersion=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
export function SourceAttachmentsPanel({source,preparing,reloadPreparation}:{
  source:Source;preparing:boolean;reloadPreparation:(signal:AbortSignal)=>Promise<void>;
}){
  const id=useId(),sourceId=source.id;
  const version=attachmentVersion(source.attachmentPreparationVersion)?source.attachmentPreparationVersion:undefined;
  const scope=useMemo(()=>({sourceId,version,prepared:source.prepared}),[sourceId,version,source.prepared]);
  const [snapshot,setSnapshot]=useState<{scope:typeof scope;attempt:number;data:Load<SourceAttachment[]>}|null>(null);
  const [reloadAttachments,setReloadAttachments]=useState(0),[staleScope,setStaleScope]=useState<typeof scope|null>(null);
  const [referenceVersion,setReferenceVersion]=useState<string|undefined>(),[needsDecision,setNeedsDecision]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const repereRequest=useRef<AbortController|null>(null);
  const awaitingCurrent=staleScope===scope;
  const attachments:Load<SourceAttachment[]>=!preparing&&!awaitingCurrent&&snapshot?.scope===scope&&snapshot.attempt===reloadAttachments
    ?snapshot.data:{state:'loading'};
  const [targets,setTargets]=useState<Load<AttachmentTarget[]>>({state:'loading'}),[reloadTargets,setReloadTargets]=useState(0);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [selection,setSelection]=useState({domain:'',course:'',target:'',role:'',reference:''});
  const controller=useRef<AbortController|null>(null);
  const refs=useMemo(()=>sourceReferences(source),[source]);
  useEffect(()=>{
    if(preparing||awaitingCurrent)return;
    const abort=new AbortController();
    const update=(data:Load<SourceAttachment[]>)=>{
      if(!abort.signal.aborted)setSnapshot({scope,attempt:reloadAttachments,data});
    };
    void listSourceAttachments(scope.sourceId,abort.signal)
      .then(value=>update({state:'ready',value}))
      .catch(cause=>update({state:'error',message:failure(cause)}));
    return ()=>abort.abort();
  },[scope,reloadAttachments,preparing,awaitingCurrent]);
  useEffect(()=>{
    if(!open)return;
    const abort=new AbortController();
    void listAttachmentTargets(sourceId,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setTargets({state:'ready',value});})
      .catch(cause=>{if(!abort.signal.aborted)setTargets({state:'error',message:failure(cause)});});
    return ()=>abort.abort();
  },[open,sourceId,reloadTargets]);
  useEffect(()=>()=>{controller.current?.abort();repereRequest.current?.abort();},[]);
  const all=targets.state==='ready'?targets.value:[];
  const byDomain=all.filter(t=>t.domainId===selection.domain),byCourse=byDomain.filter(t=>t.courseId===selection.course);
  const chosen=byCourse.find(t=>targetKey(t)===selection.target);
  const passageOptions=version&&!awaitingCurrent&&!preparing&&!refreshing?refs:[];
  const chosenPassage=passageOptions.find(item=>item.key===selection.reference);
  const choiceObsolete=Boolean(selection.reference&&(!version||referenceVersion!==version||!refs.some(item=>item.key===selection.reference)));
  const requireReferenceChoice=needsDecision||choiceObsolete;
  const checkingPassage=preparing&&Boolean(selection.reference)&&!requireReferenceChoice;
  const matching=attachments.state==='ready'&&chosen?
    attachments.value.some(item=>targetKey(item.target)===targetKey(chosen)&&item.role===selection.role):false;
  const select=(key:keyof typeof selection,value:string)=>{
    setError('');setNotice('');
    setSelection(previous=>({...previous,[key]:value,...(key==='domain'?{course:'',target:''}:key==='course'?{target:''}:{})}));
  };
  function reset(){
    setSelection({domain:'',course:'',target:'',role:'',reference:''});setReferenceVersion(undefined);setNeedsDecision(false);setError('');setOpen(false);
  }
  function selectPassage(value:string){
    if(value&&(!version||!passageOptions.some(item=>item.key===value)))return;
    select('reference',value);setReferenceVersion(value?version:undefined);setNeedsDecision(false);
  }
  async function refreshPassage(){
    if(repereRequest.current||controller.current||preparing)return;
    const abort=new AbortController();repereRequest.current=abort;setRefreshing(true);setError('');
    try{
      await reloadPreparation(abort.signal);
      if(!abort.signal.aborted){
        setSelection(previous=>({...previous,reference:''}));setReferenceVersion(undefined);setNeedsDecision(true);setStaleScope(null);
        setReloadAttachments(value=>value+1);
      }
    }catch(cause){if(!abort.signal.aborted)setError(failure(cause));}
    finally{if(repereRequest.current===abort){repereRequest.current=null;if(!abort.signal.aborted)setRefreshing(false);}}
  }
  function refreshTargets(){
    setTargets({state:'loading'});setReloadTargets(value=>value+1);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(controller.current||refreshing)return;
    if(requireReferenceChoice){setError(newerPassage);return;}
    if(!chosen||!Object.hasOwn(roleLabels,selection.role)){setError('Choisis un élément cible et un rôle.');return;}
    if(matching){setError('Cette source est déjà rattachée à cet élément avec ce rôle.');return;}
    const reference=chosenPassage?.reference;
    if(selection.reference&&(!reference||!version||referenceVersion!==version)){setError(newerPassage);return;}
    const abort=new AbortController();controller.current=abort;setBusy(true);setError('');setNotice('');
    try{
      await addSourceAttachment(sourceId,chosen,selection.role as AttachmentRole,reference,abort.signal,reference?version:undefined);
      if(!abort.signal.aborted){
        setReloadAttachments(value=>value+1);
        setNotice('Rattachement ajouté.');reset();
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      const code=codeOf(cause);
      if(code==='STALE_SOURCE_ATTACHMENT_PREPARATION'){
        setStaleScope(scope);setNeedsDecision(true);setError(newerPassage);
      }else if(code==='DUPLICATE_SOURCE_ATTACHMENT'){
        setError('Cette source est déjà rattachée à cet élément avec ce rôle.');
        setReloadAttachments(value=>value+1);
      }else if(code.includes('TARGET')||['DOMAIN_NOT_FOUND','COURSE_NOT_FOUND','SECTION_NOT_FOUND','NOTION_NOT_FOUND','STRUCTURE_NOT_FOUND'].includes(code)){
        setError('Cet élément n’est plus disponible. Choisis une autre cible.');
        setSelection(previous=>({...previous,domain:'',course:'',target:''}));
        refreshTargets();
      }else if(code.includes('REFERENCE')){
        setError('Ce passage n’est plus disponible. Choisis une autre référence ou la source entière.');
        setNeedsDecision(true);
      }else setError(failure(cause));
    }finally{if(controller.current===abort){controller.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }

  return <section className="source-attachments-panel" aria-labelledby={id+'title'}>
    <h3 id={id+'title'}>Rattachements de la source</h3>
    {attachments.state==='loading'&&<p role="status">{awaitingCurrent?'Repères indisponibles jusqu’au rechargement de la préparation.':'Chargement des rattachements…'}</p>}
    {attachments.state==='error'&&<p role="alert">{attachments.message} <button type="button" onClick={()=>setReloadAttachments(value=>value+1)}>Recharger les rattachements</button></p>}
    {(awaitingCurrent||requireReferenceChoice)&&<button type="button" className="secondary" disabled={busy||preparing||refreshing} onClick={()=>void refreshPassage()}>Recharger le passage</button>}
    {attachments.state==='ready'&&<AttachmentRows items={attachments.value} side="source"/>}
    {!open&&<button type="button" className="secondary" onClick={()=>{setNotice('');setTargets({state:'loading'});setOpen(true);}}>Rattacher à un élément de connaissance</button>}
    {open&&<>
      {targets.state==='loading'&&<p role="status">Chargement des éléments de connaissance…</p>}
      {targets.state==='error'&&<p role="alert">{targets.message} <button type="button" onClick={refreshTargets}>Recharger les éléments</button></p>}
      {targets.state==='ready'&&all.length===0&&<p>Aucun cours, module, chapitre, section ou notion disponible. Crée d’abord un élément dans <Link to="/domains">Domaines</Link>.</p>}
      {targets.state==='ready'&&all.length>0&&<form className="source-attachment-form" onSubmit={submit} aria-label="Rattacher la source">
        <label htmlFor={id+'domain'}>Domaine</label>
        <select id={id+'domain'} required value={selection.domain} disabled={busy} onChange={event=>select('domain',event.currentTarget.value)}>
          <option value="">Choisir un domaine</option>
          {options(all,'domainId','domainName').map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
        <label htmlFor={id+'course'}>Cours</label>
        <select id={id+'course'} required value={selection.course} disabled={busy||!selection.domain} onChange={event=>select('course',event.currentTarget.value)}>
          <option value="">Choisir un cours</option>
          {options(byDomain,'courseId','courseName').map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
        <label htmlFor={id+'target'}>Élément cible</label>
        <select id={id+'target'} required value={selection.target} disabled={busy||!selection.course} onChange={event=>select('target',event.currentTarget.value)}>
          <option value="">Choisir un élément</option>
          {distinguishTargets(byCourse).map(({target,label})=><option key={targetKey(target)} value={targetKey(target)}>{label}</option>)}
        </select>
        <label htmlFor={id+'role'}>Rôle du rattachement</label>
        <select id={id+'role'} required value={selection.role} disabled={busy} onChange={event=>select('role',event.currentTarget.value)}>
          <option value="">Choisir le rôle</option>
          {Object.entries(roleLabels).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
        {(passageOptions.length>0||requireReferenceChoice||Boolean(selection.reference))&&<>
          <label htmlFor={id+'ref'}>Passage de la source (facultatif)</label>
          <select id={id+'ref'} value={requireReferenceChoice?'unconfirmed':checkingPassage?'checking':selection.reference} disabled={busy||refreshing||checkingPassage}
            aria-describedby={requireReferenceChoice?id+'ref-change':undefined}
            onChange={event=>selectPassage(event.currentTarget.value)}>
            {requireReferenceChoice&&<option value="unconfirmed" disabled>Choisir de nouveau la référence</option>}
            {checkingPassage&&<option value="checking" disabled>Passage en cours de vérification</option>}
            <option value="">Source entière</option>
            {passageOptions.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
          {requireReferenceChoice&&<p id={id+'ref-change'}>Choisis un passage actuel ou sélectionne explicitement « Source entière ».</p>}
        </>}
        {matching&&<p>Cette source est déjà rattachée à cet élément avec ce rôle.</p>}
        <button type="submit" className="primary" disabled={busy||refreshing||matching||requireReferenceChoice||Boolean(selection.reference&&!chosenPassage)}>{busy?'Rattachement…':'Créer le rattachement'}</button>
      </form>}
      <button type="button" className="secondary" disabled={busy} onClick={reset}>Annuler le rattachement</button>
    </>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}

export function TargetAttachmentsPanel({target}:{target:TargetRef}){
  const {kind,domainId,courseId,id,sectionId}=target;
  const path=useMemo<TargetRef>(()=>kind==='notion'
    ?{kind,domainId,courseId,id,sectionId:sectionId!}:{kind,domainId,courseId,id},[kind,domainId,courseId,id,sectionId]);
  const [open,setOpen]=useState(false),[attempt,setAttempt]=useState(0);
  const [attachments,setAttachments]=useState<Load<SourceAttachment[]>>({state:'loading'});
  useEffect(()=>{
    if(!open)return;
    const abort=new AbortController();
    void listTargetAttachments(path,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setAttachments({state:'ready',value});})
      .catch(cause=>{if(!abort.signal.aborted)setAttachments({state:'error',message:failure(cause)});});
    return ()=>abort.abort();
  },[open,path,attempt]);
  return <details className="target-attachments-panel" onToggle={event=>{
    const expanded=event.currentTarget.open;
    if(expanded)setAttachments({state:'loading'});
    setOpen(expanded);
  }}>
    <summary>Sources rattachées</summary>
    {open&&(attachments.state==='loading'?<p role="status">Chargement des sources…</p>:
      attachments.state==='error'?<p role="alert">{attachments.message} <button type="button" onClick={()=>{setAttachments({state:'loading'});setAttempt(value=>value+1);}}>Recharger les sources</button></p>
      :<AttachmentRows items={attachments.value} side="target"/>)}
  </details>;
}
