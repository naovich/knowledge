import {acceptScopeOrder,useScopeOrder} from './ScopeOrderDraft';
import {RelationMapLink} from '../maps/RelationMap';
import {TagNavigationProvider,TagTargetTitle,useTagNavigation} from './TagNavigation';
import {ContentTags,TagLibrary} from './TagPanels';
import { useCallback,useEffect,useId,useRef,useState,type ChangeEvent,type FormEvent,type ReactNode } from 'react';
import { type Domain,type DomainFields,type FieldName,DomainApiError,changedFields,createDomain,domainNameError,fieldsOf,listDomains,maxDomainName,maxDomainText,normalizedName,rebaseFields,reorderDomains,saveDomain } from './domain-model';
import { CoursePanel } from './CoursePanel';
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

type SavePhase='saved'|'pending'|'saving'|'error'|'conflict';

function DomainCard({domain,onUpdated,initialOpen=false}:{
  domain:Domain;onUpdated:(domain:Domain)=>void;initialOpen?:boolean;
}){
  const [open,setOpen]=useState(initialOpen),[visited,setVisited]=useState(initialOpen);
  const tagged=useTagNavigation()?.target;
  useEffect(()=>{
    if(tagged?.context.domain.id===domain.id&&tagged.kind!=='domain'){setOpen(true);setVisited(true);}
  },[tagged,domain.id]);
  const [saved,setSaved]=useState(domain);
  const [draft,setDraft]=useState<DomainFields>(()=>fieldsOf(domain));
  const [lastName,setLastName]=useState(domain.name);
  const [phase,setPhase]=useState<SavePhase>('saved'),[error,setError]=useState('');
  const [remote,setRemote]=useState<Domain|null>(null),[checking,setChecking]=useState(false);
  const request=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const id=useId();
  useEffect(()=>()=>{request.current?.abort();lookup.current?.abort();},[]);

  const updateName=domainNameError(draft.name);
  const writable={...draft,name:lastName};
  const patch=changedFields(saved,writable);
  const dirty=Object.keys(patch).length>0;
  useEffect(()=>{
    // Serialize writes. Responses update the revision/baseline, never replace draft inputs.
    // Once a response is known, any edits entered in flight are rebased onto that revision.
    if(!dirty||phase==='saving'||phase==='error'||phase==='conflict')return;
    const timer=setTimeout(()=>{
      if(request.current)return;
      const abort=new AbortController();
      request.current=abort;setPhase('saving');setError('');
      void saveDomain(saved.id,changedFields(saved,{name:lastName,description:draft.description,goal:draft.goal}),saved.revision,abort.signal)
        .then(updated=>{
          if(abort.signal.aborted)return;
          setSaved(updated);onUpdated(updated);setPhase('saved');
        })
        .catch(cause=>{
          if(abort.signal.aborted)return;
          setPhase(isCode(cause,'STALE_REVISION')?'conflict':'error');setError(message(cause));setRemote(null);
        })
        .finally(()=>{if(request.current===abort)request.current=null;});
    },debounceMs);
    return ()=>clearTimeout(timer);
  },[dirty,phase,saved,lastName,draft.description,draft.goal,onUpdated]);

  function change(field:FieldName,value:string){
    setDraft(current=>({...current,[field]:value}));
    if(field==='name'&&!domainNameError(value))setLastName(value.trim().normalize('NFC'));
    if(phase!=='saving'&&phase!=='conflict'){setPhase('pending');setError('');}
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
    setSaved(remote);onUpdated(remote);setDraft(merged);setLastName(merged.name);setRemote(null);setError('');setPhase('saved');
  }
  const status=phase==='saving'?'Enregistrement…':phase==='error'?'Non enregistré.':
    phase==='conflict'?'Conflit : tes modifications ne sont pas enregistrées.':dirty?'Modifications à enregistrer…':'Enregistré.';
  return <article className="domains-card">
    <TagTargetTitle as="h2" kind="domain" id={domain.id}>{lastName}</TagTargetTitle>
    {!open&&<><p>{saved.description||'Aucune description.'}</p>{saved.goal&&<p><strong>Objectif :</strong> {saved.goal}</p>}</>}
    <div className="domains-actions">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={()=>{setVisited(true);setOpen(value=>!value);}}>
        {open?'Masquer les informations':'Modifier le domaine'}
      </button>
      <span className="domains-status" role="status">{status}</span>
    </div>
    <div id={id} hidden={!open}><div className="domains-form">
      <DomainFieldsForm draft={draft} change={change} error={updateName}/>
      <p>Les modifications valides sont enregistrées automatiquement. Un nom invalide ne remplace jamais le dernier nom valide.</p>
      {phase==='error'&&<div className="domains-conflict">
        <p role="alert" className="domains-error">{error}</p>
        <button type="button" disabled={!dirty} onClick={()=>{setPhase('pending');setError('');}}>Réessayer l’enregistrement</button>
      </div>}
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
      {visited&&<CoursePanel domainId={domain.id} domainName={lastName}/>}
    </div>
    <RelationMapLink scope={{domainId:domain.id}}/>
      <ContentTags target={{kind:'domain',id:domain.id,label:lastName}} names={{domains:{[domain.id]:lastName}}}/>
  </article>;
}

export function DomainsPage(){
  const [domains,setDomains]=useState<Domain[]>([]),[loadKey,retry]=useState(0);
  const [loading,setLoading]=useState(true),[error,setError]=useState('');
  const [creating,setCreating]=useState(false),[created,setCreated]=useState<string|null>(null);
  const [notice,setNotice]=useState('');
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
  const add=useCallback((domain:Domain)=>{
    setDomains(current=>[domain,...current.filter(item=>item.id!==domain.id)]);
    setCreated(domain.id);setCreating(false);setNotice('Domaine « '+domain.name+' » créé.');
  },[]);
  const reloadDomains=()=>{setLoading(true);setError('');retry(key=>key+1);};
  const order=useScopeOrder(domains,reorderDomains,'STALE_DOMAIN_ORDER',
    items=>setDomains(current=>acceptScopeOrder(current,items)),reloadDomains,
    {title:'Réorganiser les domaines',list:'Ordre proposé des domaines',done:'Ordre des domaines enregistré.'});
  return <TagNavigationProvider><section className="domains-page" aria-labelledby="knowledge-domains-title">
    <header className="domains-header">
      <div><h1 id="knowledge-domains-title">Domaines de la bibliothèque</h1>
        <p>Regroupe tes cours autour de grands sujets d’apprentissage.</p></div>
      {!loading&&!error&&!creating&&!order.isDraft&&<button type="button" onClick={()=>{setCreating(true);setNotice('');}}>Nouveau domaine</button>}
    </header>
    {loading&&<p role="status">Chargement des domaines…</p>}
    {error&&<div className="domains-card"><p role="alert" className="domains-error">{error}</p>
      <button type="button" onClick={reloadDomains}>Recharger les domaines</button></div>}
    {!loading&&!error&&<TagLibrary domains={domains}/>}
    {creating&&<CreateDomain domains={domains} onCreated={add} onCancel={()=>setCreating(false)}/>}
    {order.status}
    {!loading&&!error&&!creating&&order.editor}
    {notice&&<p role="status">{notice}</p>}
    {!loading&&!error&&domains.length===0&&!creating&&<p>Aucun domaine pour le moment.</p>}
    {domains.length>0&&<ul className="domains-list" aria-label="Liste des domaines">
      {domains.map(domain=><li key={domain.id}><DomainCard domain={domain} onUpdated={updated} initialOpen={created===domain.id}/></li>)}
    </ul>}
  </section></TagNavigationProvider>;
}
export default DomainsPage;
