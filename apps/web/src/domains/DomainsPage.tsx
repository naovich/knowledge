import {Link} from '@tanstack/react-router';
import {ContentTags,TagLibrary} from './TagPanels';
import {LearningPreferences} from './LearningPreferences';
import {LibraryReviewAttention} from './LibraryReviewAttention';
import {LibraryTree} from './LibraryTree';
import { useCallback,useEffect,useId,useRef,useState,type ChangeEvent,type FormEvent,type ReactNode } from 'react';
import { type Domain,type DomainFields,type FieldName,DomainApiError,changedFields,createDomain,domainNameError,fieldsOf,listDomains,maxDomainName,maxDomainText,normalizedName,readDomainDraft,rebaseFields,saveDomain,storeDomainDraft } from './domain-model';
import { CoursePanel } from './CoursePanel';
import {CourseWorkshop} from './CourseWorkshop';
import type {WorkshopTab} from './workshop-tabs';
import {DangerZone} from '../ui/Workshop';
import {Pencil,PencilOff} from 'lucide-react';
import { Enrichments } from './Enrichments';
import {DeleteElement} from './DeleteElement';
import {affectedText,deleteDomain,type DeleteResult} from './delete-model';
import {listCourses} from './course-model';
import './domains.css';

const empty:DomainFields={name:'',description:'',goal:''};
const debounceMs=450;
const message=(error:unknown)=>error instanceof Error?error.message:'Une erreur est survenue. Réessaie.';
const isCode=(error:unknown,code:string)=>error instanceof DomainApiError&&error.code===code;

function DomainFieldsForm({draft,change,error='',disabled=false,extra}:{
  draft:DomainFields;change:(name:FieldName,value:string)=>void;error?:string;disabled?:boolean;extra?:ReactNode;
}){
  const prefix=useId();
  function field(name:FieldName){return (e:ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>change(name,e.currentTarget.value);}
  return <>
    <label htmlFor={prefix+'name'}>Nom du domaine <span aria-hidden="true">*</span></label>
    <input id={prefix+'name'} value={draft.name} onChange={field('name')} disabled={disabled} maxLength={maxDomainName}
      aria-required="true" aria-invalid={Boolean(error)} aria-describedby={error?prefix+'name-error':undefined}/>
    {error&&<p id={prefix+'name-error'} className="domains-error" role="alert">{error}</p>}
    <label htmlFor={prefix+'description'}>Description <span>(facultative)</span></label>
    <textarea id={prefix+'description'} value={draft.description} onChange={field('description')} disabled={disabled} rows={3} maxLength={maxDomainText}/>
    <label htmlFor={prefix+'goal'}>Objectif général <span>(facultatif)</span></label>
    <textarea id={prefix+'goal'} value={draft.goal} onChange={field('goal')} disabled={disabled} rows={3} maxLength={maxDomainText}/>
    {extra}
  </>;
}

function CreateDomain({domains,onCreated,onCancel}:{
  domains:Domain[];onCreated:(domain:Domain)=>void;onCancel:()=>void;
}){
  const [draft,setDraft]=useState<DomainFields>(empty);
  const [duplicate,setDuplicate]=useState<{name:string;existing:Domain[]}|null>(null);
  const [attempted,setAttempted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const controller=useRef<AbortController|null>(null),status=useRef<HTMLHeadingElement|null>(null);
  useEffect(()=>()=>{controller.current?.abort();},[]);
  useEffect(()=>{if(duplicate)status.current?.focus();},[duplicate]);
  function change(name:FieldName,value:string){
    setDraft(current=>({...current,[name]:value}));setError('');setDuplicate(null);
  }
  async function submit(confirm=false){
    if(controller.current)return;
    const nameError=domainNameError(draft.name);
    setAttempted(true);setError('');
    if(nameError)return;
    const name=draft.name.trim(),same=domains.filter(d=>normalizedName(d.name)===normalizedName(name));
    if(!confirm&&same.length){setDuplicate({name,existing:same});return;}
    if(confirm&&duplicate?.name!==name)return;
    const abort=new AbortController();
    controller.current=abort;setBusy(true);
    try{
      const domain=await createDomain(draft,confirm,abort.signal);
      if(!abort.signal.aborted)onCreated(domain);
    }catch(cause){
      if(abort.signal.aborted)return;
      if(isCode(cause,'DUPLICATE_DOMAIN')){
        // Another session may have inserted the matching domain since the initial load.
        let existing=same;
        try{existing=(await listDomains(abort.signal)).filter(d=>normalizedName(d.name)===normalizedName(name));}catch{/* Confirmation remains explicit even if the latest list is unavailable. */}
        if(!abort.signal.aborted)setDuplicate({name,existing});
      }else setError(message(cause));
    }finally{
      if(controller.current===abort){controller.current=null;if(!abort.signal.aborted)setBusy(false);}
    }
  }
  return <section className="domains-card">
    <h2>Créer un domaine</h2>
    <p>Un domaine peut rester vide. Aucun cours n’est créé automatiquement.</p>
    <form className="domains-form" onSubmit={(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();void submit();}} noValidate>
      <DomainFieldsForm draft={draft} change={change} error={attempted?domainNameError(draft.name):''} disabled={busy}/>
      {error&&<p className="domains-error" role="alert">{error}</p>}
      <div className="domains-actions">
        <button type="submit" disabled={busy||Boolean(duplicate)}>{busy?'Création…':'Créer le domaine'}</button>
        <button type="button" disabled={busy} onClick={onCancel}>Annuler</button>
      </div>
    </form>
    {duplicate&&<aside className="domains-conflict" aria-label="Doublon de domaine">
      <h3 ref={status} tabIndex={-1}>Un domaine nommé « {duplicate.name} » existe déjà</h3>
      {duplicate.existing.length>0&&<ul>{duplicate.existing.map(d=><li key={d.id}><strong>{d.name}</strong>{d.description?' · '+d.description:''}{d.goal?' · Objectif : '+d.goal:''}</li>)}</ul>}
      <p>Si tu confirmes, un deuxième domaine distinct sera créé. Aucun domaine ne sera fusionné.</p>
      <div className="domains-actions">
        <button type="button" disabled={busy} onClick={()=>void submit(true)}>Créer quand même</button>
        <button type="button" disabled={busy} onClick={()=>setDuplicate(null)}>Revenir au formulaire</button>
      </div>
    </aside>}
  </section>;
}

type SavePhase='saved'|'pending'|'saving'|'error'|'conflict'|'duplicate'|'recovered';

function DomainCard({domain,onUpdated,onDeleted,onMissing,initialOpen=false}:{
  domain:Domain;onUpdated:(domain:Domain)=>void;onDeleted:(result:DeleteResult)=>void;onMissing:()=>void;initialOpen?:boolean;
}){
  const [recovered]=useState(()=>readDomainDraft(domain));
  const [open,setOpen]=useState(initialOpen||Boolean(recovered)),[visited,setVisited]=useState(initialOpen||Boolean(recovered));
  useEffect(()=>{if(initialOpen){setVisited(true);setOpen(true);}},[initialOpen]);
  const [saved,setSaved]=useState(recovered?.baseline??domain);
  const [draft,setDraft]=useState<DomainFields>(()=>recovered?.draft??fieldsOf(domain));
  const [lastName,setLastName]=useState(recovered?.lastName??domain.name);
  const [phase,setPhase]=useState<SavePhase>(()=>!recovered?'saved':saved.revision===domain.revision?'recovered':'conflict');
  const [error,setError]=useState(''),[recoverable,setRecoverable]=useState(true);
  const [remote,setRemote]=useState<Domain|null>(()=>phase==='conflict'?domain:null),[checking,setChecking]=useState(false);
  const [duplicateName,setDuplicateName]=useState<string|null>(null);
  const live=useRef({draft,lastName}),baseline=useRef(saved);
  const request=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const id=useId();
  useEffect(()=>()=>{request.current?.abort();lookup.current?.abort();},[]);

  const updateName=domainNameError(draft.name);
  const writable={...draft,name:lastName};
  const dirty=Object.keys(changedFields(saved,writable)).length>0;
  const localDirty=dirty||Boolean(updateName);
  useEffect(()=>{
    if(recoverable||!localDirty)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[recoverable,localDirty]);

  const attemptSave=useCallback(async(confirmName?:string)=>{
    if(request.current)return;
    const current=baseline.current,{draft,lastName}=live.current;
    const patch=changedFields(current,{...draft,name:lastName});
    if(!Object.keys(patch).length||(confirmName&&patch.name!==confirmName))return;
    const abort=new AbortController();
    request.current=abort;setPhase('saving');setError('');
    try{
      const updated=await saveDomain(current.id,patch,current.revision,abort.signal,Boolean(confirmName));
      if(abort.signal.aborted)return;
      // Preserve keystrokes entered while the request was in flight.
      baseline.current=updated;
      const latest=live.current;
      const stillDirty=Boolean(domainNameError(latest.draft.name))||
        Object.keys(changedFields(updated,{...latest.draft,name:latest.lastName})).length>0;
      if(!stillDirty) live.current={draft:fieldsOf(updated),lastName:updated.name};
      setRecoverable(storeDomainDraft({baseline:updated,...live.current}));
      setSaved(updated);onUpdated(updated);setDuplicateName(null);setPhase('saved');
    }catch(cause){
      if(abort.signal.aborted)return;
      if(isCode(cause,'DUPLICATE_DOMAIN')&&patch.name){
        if(patch.name===live.current.lastName){setDuplicateName(patch.name);setPhase('duplicate');}
        else setPhase('pending');
      }else{
        setPhase(isCode(cause,'STALE_REVISION')?'conflict':'error');setError(message(cause));setRemote(null);
      }
    }finally{if(request.current===abort)request.current=null;}
  },[onUpdated]);

  useEffect(()=>{
    if(!dirty||(phase!=='pending'&&phase!=='saved'))return;
    const timer=setTimeout(()=>void attemptSave(),debounceMs);
    return ()=>clearTimeout(timer);
  },[dirty,phase,saved,lastName,draft.description,draft.goal,attemptSave]);

  function change(field:FieldName,value:string){
    const previous=live.current;
    const next={draft:{...previous.draft,[field]:value},
      lastName:field==='name'&&!domainNameError(value)?value.trim().normalize('NFC'):previous.lastName};
    live.current=next;
    setRecoverable(storeDomainDraft({baseline:baseline.current,...next}));
    setDraft(next.draft);setLastName(next.lastName);
    if(phase==='saving'||phase==='conflict'||phase==='recovered')return;
    if(phase==='duplicate'&&next.lastName===duplicateName)return;
    setDuplicateName(null);setPhase('pending');setError('');
  }
  async function loadRemote(){
    if(lookup.current)return;
    const abort=new AbortController();
    lookup.current=abort;setChecking(true);setError('');
    try{
      const current=(await listDomains(abort.signal)).find(item=>item.id===saved.id);
      if(abort.signal.aborted)return;
      if(!current){setError('Ce domaine n’est plus disponible dans la bibliothèque.');return;}
      setRemote(current);
    }catch(cause){if(!abort.signal.aborted)setError(message(cause));}
    finally{if(lookup.current===abort){lookup.current=null;if(!abort.signal.aborted)setChecking(false);}}
  }
  function reconcile(useMine:boolean){
    if(!remote)return;
    const merged=useMine?rebaseFields(saved,writable,remote):fieldsOf(remote);
    const rawName=useMine&&updateName?draft.name:merged.name;
    live.current={draft:{...merged,name:rawName},lastName:merged.name};baseline.current=remote;
    setRecoverable(storeDomainDraft({baseline:remote,...live.current}));
    setSaved(remote);onUpdated(remote);setDraft(live.current.draft);setLastName(merged.name);setRemote(null);setError('');
    setDuplicateName(null);setPhase('saved');
  }
  const status=phase==='saving'?'Enregistrement…':phase==='error'?'Non enregistré.':
    phase==='conflict'?'Conflit : tes modifications ne sont pas enregistrées.':
    phase==='duplicate'?'Doublon : confirmation nécessaire.':phase==='recovered'?'Brouillon récupéré, non enregistré.':
    dirty?'Modifications à enregistrer…':updateName?'Nom non enregistré.':'Enregistré.';
  return <article className={'domains-card domain-tile'+(open?' is-open':'')}>
    <header className="domain-tile-head">
      <div><h2>{lastName}</h2>
        {!open&&<>{saved.description&&<p className="muted">{saved.description}</p>}{saved.goal&&<p className="muted"><strong>Objectif :</strong> {saved.goal}</p>}</>}</div>
      <button type="button" className="secondary" aria-expanded={open} aria-controls={id} onClick={()=>{setVisited(true);setOpen(value=>!value);}}>
        {open?<PencilOff aria-hidden="true"/>:<Pencil aria-hidden="true"/>}{open?'Masquer les informations':'Modifier le domaine'}
      </button>
    </header>
    <span className={'domains-status'+(open||phase!=='saved'?'':' sr-only')} role="status">{status}</span>
    <div id={id} hidden={!open} className="domain-tile-edit"><div className="domains-form">
      <DomainFieldsForm draft={draft} change={change} error={updateName}/>
      <p>Les modifications valides sont enregistrées automatiquement. Un nom invalide ne remplace jamais le dernier nom valide.</p>
      {phase==='error'&&<div className="domains-conflict">
        <p role="alert" className="domains-error">{error}</p>
        <button type="button" disabled={!dirty} onClick={()=>{setPhase('pending');setError('');}}>Réessayer l’enregistrement</button>
      </div>}
      {!recoverable&&localDirty&&<p role="alert">Ce navigateur n’a pas pu conserver le brouillon. Ne quitte pas cette page sans avoir enregistré ou copié tes saisies.</p>}
      {phase==='recovered'&&<div className="domains-conflict">
        <p>Les saisies de cet onglet ont été récupérées. Elles ne sont pas envoyées sans ton accord.</p>
        <div className="domains-actions">
          <button type="button" disabled={!dirty} onClick={()=>setPhase('pending')}>Reprendre l’enregistrement</button>
          <button type="button" onClick={()=>{
            live.current={draft:fieldsOf(saved),lastName:saved.name};
            setRecoverable(storeDomainDraft({baseline:saved,...live.current}));
            setDraft(live.current.draft);setLastName(saved.name);setPhase('saved');
          }}>Abandonner le brouillon</button>
        </div>
      </div>}
      {phase==='duplicate'&&duplicateName&&<aside className="domains-conflict" aria-label="Doublon de domaine à la modification">
        <p role="alert">Un autre domaine porte déjà le nom « {duplicateName} ». Les deux domaines resteront distincts.</p>
        <button type="button" onClick={()=>void attemptSave(duplicateName)}>Conserver ce nom malgré le doublon</button>
      </aside>}
      {phase==='conflict'&&<div className="domains-conflict">
        <p role="alert">Ce domaine a été modifié ailleurs. Tes saisies sont conservées et n’écrasent pas la version du serveur.</p>
        {error&&<p className="domains-error">{error}</p>}
        {!remote&&<button type="button" disabled={checking} onClick={()=>void loadRemote()}>{checking?'Chargement…':'Voir la version enregistrée'}</button>}
        {remote&&<>
          <dl><dt>Nom enregistré</dt><dd>{remote.name}</dd><dt>Description enregistrée</dt><dd>{remote.description||'Non renseignée'}</dd>
            <dt>Objectif enregistré</dt><dd>{remote.goal||'Non renseigné'}</dd></dl>
          <div className="domains-actions">
            <button type="button" onClick={()=>reconcile(false)}>Garder la version enregistrée</button>
            <button type="button" onClick={()=>reconcile(true)}>Réappliquer mes modifications</button>
          </div>
        </>}
      </div>}
      </div>
      {visited&&<details><summary>Rechercher des informations pour ce domaine</summary>
        <Enrichments target={{kind:'domain',domainId:domain.id}} label={lastName}/></details>}
      <DangerZone>
      <DeleteElement label={'le domaine « '+lastName+' »'} disabled={phase==='saving'||phase==='pending'}
        check={async signal=>{
          const fresh=(await listDomains(signal)).find(item=>item.id===domain.id);
          if(!fresh)throw new DomainApiError('DOMAIN_NOT_FOUND','Ce domaine n’existe plus.');
          return {domain:fresh,courseIds:(await listCourses(domain.id,signal)).map(course=>course.id)};
        }}
        describe={({courseIds})=>courseIds.length?affectedText({courses:courseIds.length},false)+' avec toute leur structure et leurs notions':''}
        remove={({domain:fresh,courseIds},signal)=>deleteDomain(fresh.id,fresh.revision,courseIds,signal)}
        onMissing={onMissing} onDeleted={onDeleted}/>
      </DangerZone>
    </div>
    <CoursePanel domainId={domain.id} domainName={lastName}/>
    <ContentTags target={{kind:'domain',id:domain.id,label:lastName}} names={{domains:{[domain.id]:lastName}}}/>
  </article>;
}

export function DomainsPage({focusDomainId,focusCourseId,focusNodeId,planSourceId,tab='plan'}:{focusDomainId?:string;focusCourseId?:string;focusNodeId?:string;planSourceId?:string;tab?:WorkshopTab}={}){
  // A message belongs to the page it was written for (a moved course announces itself in its new domain), so it
  // never follows the user to another course or back to the grid.
  const here=(focusDomainId??'')+':'+(focusCourseId??'');
  const [message,setMessage]=useState<{text:string;at:string}|null>(null);
  const notice=message?.at===here?message.text:'';
  const setNotice=useCallback((text:string)=>setMessage({text,at:here}),[here]);
  // E16-US13: editing a course opens its workshop, alone on the page.
  if(focusDomainId&&focusCourseId)return <>
    {notice&&<p className="state state-success" role="status">{notice}</p>}
    <CourseWorkshop key={here} domainId={focusDomainId} courseId={focusCourseId} tab={tab}
      focusNodeId={focusNodeId} planSourceId={planSourceId} onNotice={(text,at)=>setMessage({text,at})}/>
  </>;
  return <DomainList focusDomainId={focusDomainId} notice={notice} setNotice={setNotice}/>;
}

function DomainList({focusDomainId,notice,setNotice}:{focusDomainId?:string;notice:string;setNotice:(text:string)=>void}){
  const [domains,setDomains]=useState<Domain[]>([]),[loadKey,retry]=useState(0);
  const [loading,setLoading]=useState(true),[error,setError]=useState('');
  const [creating,setCreating]=useState(false),[created,setCreated]=useState<string|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void listDomains(abort.signal).then(result=>{
      if(!abort.signal.aborted){setDomains(result);setError('');setLoading(false);}
    }).catch(cause=>{
      if(!abort.signal.aborted){setError(message(cause));setLoading(false);}
    });
    return ()=>abort.abort();
  },[loadKey]);
  const updated=useCallback((domain:Domain)=>{
    setDomains(current=>current.map(item=>item.id===domain.id&&item.revision<=domain.revision?domain:item));
  },[]);
  const removed=useCallback((result:DeleteResult)=>{
    setDomains(current=>current.filter(item=>item.id!==result.deleted.id));
    setNotice('Domaine « '+result.deleted.name+' » supprimé de ta bibliothèque active.');
  },[setNotice]);
  const add=useCallback((domain:Domain)=>{
    setDomains(current=>[...current.filter(item=>item.id!==domain.id),domain]);
    setCreated(domain.id);setCreating(false);setNotice('Domaine « '+domain.name+' » créé.');
  },[setNotice]);
  return <section className="domains-page" aria-labelledby="knowledge-domains-title">
    <header className="domains-header">
      <div><p className="eyebrow">Mode édition</p><h1 id="knowledge-domains-title">Domaines de la bibliothèque</h1>
        <p>Regroupe tes cours autour de grands sujets. Choisis un cours pour ouvrir son atelier.</p></div>
      <div className="domains-actions">
        <Link to="/bibliotheque" className="secondary">Revenir à la consultation</Link>
        {!loading&&!error&&!creating&&<button type="button" className="primary" onClick={()=>{setCreating(true);setNotice('');}}>Nouveau domaine</button>}
      </div>
    </header>
    {loading&&<p role="status">Chargement des domaines…</p>}
    {error&&<div className="domains-card"><p role="alert" className="domains-error">{error}</p>
      <button type="button" onClick={()=>{setLoading(true);setError('');retry(key=>key+1);}}>Recharger les domaines</button></div>}
    {creating&&<CreateDomain domains={domains} onCreated={add} onCancel={()=>setCreating(false)}/>}
    {notice&&<p className="state state-success" role="status">{notice}</p>}
    {!loading&&!error&&domains.length===0&&!creating&&<p>Aucun domaine pour le moment.</p>}
    {domains.length>0&&<ul className="domains-grid" aria-label="Liste des domaines">
      {domains.map(domain=><li key={domain.id} className={created===domain.id||focusDomainId===domain.id?'is-wide':undefined}>
        <DomainCard domain={domain} onUpdated={updated} onDeleted={removed}
        onMissing={()=>setDomains(current=>current.filter(item=>item.id!==domain.id))}
        initialOpen={created===domain.id||focusDomainId===domain.id}/></li>)}
    </ul>}
    {!loading&&!error&&<section className="domains-tools" aria-labelledby="domains-tools-title">
      <h2 id="domains-tools-title">Outils de la bibliothèque</h2>
      <LibraryReviewAttention key={focusDomainId??''} domainId={focusDomainId}/>
      <LibraryTree domains={domains}/>
      <TagLibrary domains={domains}/>
      <LearningPreferences/>
    </section>}
  </section>;
}
export default DomainsPage;
