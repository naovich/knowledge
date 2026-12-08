import {useCallback,useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError} from './domain-model';
import {NotionRelationMap} from './NotionRelationMap';
import {NotionPrerequisites} from './NotionPrerequisites';
import {safeSourceUrl,sourceLabels,type NotionScope} from './notion-model';
import {
  createNotionLink,deleteNotionLink,hierarchy,identity,listLinkCandidates,listNotionLinks,matchesTarget,updateNotionLink,
  relationGroup,relations,type LinkRelation,type NotionIdentity,type NotionLink,type NotionTarget,
} from './notion-links-model';

const relationTypes=Object.keys(relations) as LinkRelation[];
const groups=[...new Set(Object.values(relationGroup))];
const noteLimit=4000;
const saveDelay=450;
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les relations. Réessaie.';
const isCode=(error:unknown,code:string)=>error instanceof DomainApiError&&error.code===code;

export function NotionLinks({scope,notionId,notionName,active=true}:{scope:NotionScope;notionId:string;notionName:string;active?:boolean}){
  const {domainId,courseId,sectionId}=scope;
  const from=useMemo(()=>({domainId,courseId,sectionId,notionId}),[domainId,courseId,sectionId,notionId]);
  const [links,setLinks]=useState<NotionLink[]>([]),[loading,setLoading]=useState(true),[failureMessage,setFailureMessage]=useState('');
  const [group,setGroup]=useState('');
  const [reload,setReload]=useState(0),[forming,setForming]=useState(false),[notice,setNotice]=useState('');
  const createButton=useRef<HTMLButtonElement>(null),focusCreate=useRef(false);
  const title=useId();
  useEffect(()=>{
    if(!active)return;
    const controller=new AbortController();
    setLoading(true);setFailureMessage('');
    void listNotionLinks(from,controller.signal).then(result=>{
      if(!controller.signal.aborted){setLinks(result);setLoading(false);}
    }).catch(error=>{
      if(!controller.signal.aborted){setFailureMessage(failure(error));setLoading(false);}
    });
    return ()=>controller.abort();
  },[active,from,reload]);
  useEffect(()=>{
    if(!forming&&focusCreate.current){focusCreate.current=false;createButton.current?.focus();}
  },[forming]);
  const update=useCallback((saved:NotionLink)=>{
    setLinks(current=>current.map(link=>link.id===saved.id&&link.revision<=saved.revision?saved:link));
  },[]);
  const remove=useCallback((id:string)=>{
    setLinks(current=>current.filter(link=>link.id!==id));
    setNotice('Lien supprimé. Les deux notions sont conservées.');
  },[]);
  function cancel(){focusCreate.current=true;setForming(false);}
  function add(link:NotionLink){
    setLinks(current=>[...current.filter(item=>item.id!==link.id),link]);
    setNotice('Lien avec « '+link.target.name+' » créé.');
    cancel();
  }
  const filtered=links.filter(link=>!group||relationGroup[link.relation]===group);
  return <section className="notion-group notion-links" aria-labelledby={title}>
    <h3 id={title}>Relations directes</h3>
    <p>Les notions directement liées à <strong>{notionName}</strong>. Un lien est visible des deux côtés. Les types et leur sens sont choisis manuellement ; ils ne changent pas le plan du cours.</p>
    {loading&&<p role="status">Chargement des relations directes…</p>}
    {failureMessage&&<><p role="alert" className="domains-error">{failureMessage}</p>
      <button type="button" onClick={()=>setReload(value=>value+1)}>Recharger les relations</button></>}
    {(!loading||links.length>0)&&!failureMessage&&<>
      <NotionPrerequisites links={links}/>
      {links.length>0&&<div className="notion-input">
        <label htmlFor={title+'-type'}>Filtrer les relations par type</label>
        <select id={title+'-type'} value={group} onChange={event=>setGroup(event.currentTarget.value)}>
          <option value="">Tous les types</option>
          {groups.map(name=><option key={name}>{name}</option>)}
        </select>
      </div>}
      <NotionRelationMap key={notionId+':'+group} from={from} name={notionName} links={filtered}/>
      {links.length===0&&<p>Aucune relation directe pour cette notion.</p>}
      {links.length>0&&<ul className="domains-list" aria-label="Notions directement liées">
        {links.map(link=><NotionLinkRow key={link.id} from={from} link={link} hidden={!!group&&relationGroup[link.relation]!==group}
          onUpdated={update} onRemoved={remove}/>)}
      </ul>}
      {links.length>0&&filtered.length===0&&<p>Aucune relation de ce type.</p>}
      {!forming?<button type="button" ref={createButton} onClick={()=>{setNotice('');setForming(true);}}>Ajouter un lien</button>
        :<AddNotionLink from={from} existing={links.map(link=>link.target.notionId)} onAdd={add} onCancel={cancel}/>}
      {notice&&<p role="status">{notice}</p>}
    </>}
  </section>;
}

function AddNotionLink({from,existing,onAdd,onCancel}:{
  from:NotionIdentity;existing:string[];onAdd:(link:NotionLink)=>void;onCancel:()=>void;
}){
  const prefix=useId(), searchInput=useRef<HTMLInputElement>(null);
  const [all,setAll]=useState<NotionTarget[]>([]),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  const [query,setQuery]=useState(''),[selected,setSelected]=useState(''),[note,setNote]=useState('');
  const [relation,setRelation]=useState<LinkRelation>('related');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
  const request=useRef<AbortController|null>(null);
  const options=all.filter(target=>target.notionId!==from.notionId&&!existing.includes(target.notionId)&&matchesTarget(target,query));
  const destination=options.find(target=>target.notionId===selected);
  useEffect(()=>{searchInput.current?.focus();return ()=>request.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setLoadError('');
    void listLinkCandidates(from,controller.signal).then(result=>{
      if(!controller.signal.aborted){setAll(result);setLoading(false);}
    }).catch(error=>{
      if(!controller.signal.aborted){setLoadError(failure(error));setLoading(false);}
    });
    return ()=>controller.abort();
  },[from,reload]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!destination||request.current)return;
    setError('');setBusy(true);
    const controller=new AbortController();request.current=controller;
    try{
      const link=await createNotionLink(from,destination,note,controller.signal,relation);
      if(!controller.signal.aborted)onAdd(link);
    }catch(cause){if(!controller.signal.aborted)setError(isCode(cause,'DUPLICATE_NOTION_LINK')?'Cette notion est déjà liée. Aucun doublon n’a été créé.':failure(cause));}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }
  return <form className="domains-card notion-input notion-link-form" onSubmit={submit} aria-label="Créer un lien entre notions">
    <label htmlFor={prefix+'search'}>Rechercher une notion</label>
    <input id={prefix+'search'} type="search" ref={searchInput} value={query} disabled={busy}
      onChange={event=>{setQuery(event.currentTarget.value);setSelected('');setError('');}}/>
    {loading&&<p role="status">Chargement des notions disponibles…</p>}
    {loadError&&<><p role="alert" className="domains-error">{loadError}</p><button type="button" onClick={()=>setReload(value=>value+1)}>Réessayer la recherche</button></>}
    {!loading&&!loadError&&<>
      {options.length===0?<p>Aucune autre notion disponible pour ce filtre.</p>:<>
        <label htmlFor={prefix+'target'}>Notion à relier</label>
        <select id={prefix+'target'} value={selected} disabled={busy} onChange={event=>{setSelected(event.currentTarget.value);setError('');}}>
          <option value="">Choisir une notion</option>
          {options.map(target=><option key={target.notionId} value={target.notionId}>
            {target.name} — {hierarchy(target)}
          </option>)}
        </select>
        {destination&&<p className="notion-link-path">{hierarchy(destination)}</p>}
      </>}
      <label htmlFor={prefix+'relation'}>Type et sens de la relation</label>
      <select id={prefix+'relation'} value={relation} disabled={busy} onChange={event=>setRelation(event.currentTarget.value as LinkRelation)}>
        {relationTypes.map(kind=><option value={kind} key={kind}>{relations[kind]}</option>)}
      </select>
      <label htmlFor={prefix+'note'}>Note du lien (facultative)</label>
      <textarea id={prefix+'note'} value={note} rows={2} maxLength={noteLimit} disabled={busy} onChange={event=>setNote(event.currentTarget.value)}/>
    </>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    <div className="domains-actions">
      <button type="submit" disabled={!destination||busy}>{busy?'Création…':'Créer le lien'}</button>
      <button type="button" disabled={busy} onClick={onCancel}>Annuler</button>
    </div>
  </form>;
}

type Phase='idle'|'pending'|'saving'|'saved'|'error'|'conflict';
const noteStatus:Record<Phase,string>={idle:'',pending:'Note à enregistrer…',saving:'Enregistrement de la note…',saved:'Note enregistrée.',error:'Note non enregistrée.',conflict:'Conflit : note non enregistrée.'};
const typeStatus:Record<Phase,string>={idle:'',pending:'Relation à enregistrer…',saving:'Enregistrement de la relation…',saved:'Type de relation enregistré.',error:'Relation non enregistrée.',conflict:'Conflit : relation non enregistrée.'};
function NotionLinkRow({from,link,hidden,onUpdated,onRemoved}:{
  from:NotionIdentity;link:NotionLink;hidden:boolean;onUpdated:(link:NotionLink)=>void;onRemoved:(id:string)=>void;
}){
  const prefix=useId();
  const [saved,setSaved]=useState(link),[note,setNote]=useState(link.note),[phase,setPhase]=useState<Phase>('idle');
  const [relation,setRelation]=useState(link.relation),[typedSave,setTypedSave]=useState(false);
  const [remote,setRemote]=useState<NotionLink|null>(null),[checking,setChecking]=useState(false);
  const [confirming,setConfirming]=useState(false),[deleting,setDeleting]=useState(false),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null),deleteButton=useRef<HTMLButtonElement>(null),confirmButton=useRef<HTMLButtonElement>(null);
  const typeDirty=relation!==saved.relation,noteDirty=note!==saved.note,dirty=noteDirty||typeDirty;
  const visiblePhase=phase==='saved'&&dirty?'pending':phase;
  const relationMessage=visiblePhase==='saved'||visiblePhase==='saving'?typedSave:typeDirty;
  const visibleStatus=(relationMessage?typeStatus:noteStatus)[visiblePhase];
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{if(confirming)confirmButton.current?.focus();},[confirming]);

  const save=useCallback(()=>{
    if(!dirty||request.current||phase==='conflict'||deleting||confirming)return;
    const controller=new AbortController();request.current=controller;
    setTypedSave(typeDirty);setPhase('saving');setError('');
    void updateNotionLink(from,saved,{...(noteDirty?{note}:{}),...(typeDirty?{relation}:{})},controller.signal).then(next=>{
      if(!controller.signal.aborted){setSaved(next);onUpdated(next);setPhase('saved');}
    }).catch(cause=>{
      if(!controller.signal.aborted){
        setPhase(isCode(cause,'STALE_REVISION')?'conflict':'error');setError(failure(cause));
      }
    }).finally(()=>{if(request.current===controller)request.current=null;});
  },[dirty,typeDirty,noteDirty,phase,deleting,confirming,from,saved,note,relation,onUpdated]);
  useEffect(()=>{
    if(!dirty||!['idle','pending','saved'].includes(phase)||request.current)return;
    const timer=setTimeout(save,saveDelay);
    return ()=>clearTimeout(timer);
  },[dirty,phase,save]);

  async function loadRemote(){
    if(request.current)return;
    const controller=new AbortController();request.current=controller;
    setChecking(true);setError('');
    try{
      const next=(await listNotionLinks(from,controller.signal)).find(item=>item.id===saved.id);
      if(!controller.signal.aborted){
        if(!next){onRemoved(saved.id);return;}
        setRemote(next);
      }
    }catch(cause){if(!controller.signal.aborted)setError(failure(cause));}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setChecking(false);}}
  }
  function reconcile(useMine:boolean){
    if(!remote)return;
    const nextNote=useMine&&noteDirty?note:remote.note;
    const nextRelation=useMine&&typeDirty?relation:remote.relation;
    setNote(nextNote);setRelation(nextRelation);setSaved(remote);onUpdated(remote);
    setRemote(null);setError('');setPhase(nextNote!==remote.note||nextRelation!==remote.relation?'pending':'idle');
  }
  async function remove(){
    if(request.current||deleting)return;
    const controller=new AbortController();request.current=controller;
    setDeleting(true);setError('');
    try{
      await deleteNotionLink(from,saved,controller.signal);
      if(!controller.signal.aborted)onRemoved(saved.id);
    }catch(cause){
      if(!controller.signal.aborted){
        setError(failure(cause));
        if(isCode(cause,'STALE_REVISION')){
          setConfirming(false);setPhase('conflict');
        }
      }
    }finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setDeleting(false);}}
  }

  return <li hidden={hidden} className="domains-card notion-input notion-link-row">
    <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId" params={identity(link.target)}>Ouvrir {link.target.name}</Link>
    <p className="notion-link-path">{hierarchy(link.target)}</p>
    {link.target.sources?.length>0&&<details><summary>Sources associées</summary><ul>{link.target.sources.map((source,index)=>{
      const url=source.url?safeSourceUrl(source.url):null;
      return <li key={index}>{sourceLabels[source.kind]} : {url?<a href={url} target="_blank" rel="noopener noreferrer">{source.label}</a>:source.label}{source.locator?' · '+source.locator:''}</li>;
    })}</ul></details>}
    <p>{relationGroup[saved.relation]} · {relations[saved.relation]}.</p>
    <label htmlFor={prefix+'relation'}>Type et sens du lien avec {link.target.name}</label>
    <select id={prefix+'relation'} value={relation} disabled={confirming||deleting} onChange={event=>{
      setRelation(event.currentTarget.value as LinkRelation);
      if(phase!=='saving'&&phase!=='conflict'){setPhase('pending');setError('');}
    }}>
      {relationTypes.map(kind=><option value={kind} key={kind}>{relations[kind]}</option>)}
    </select>
    <label htmlFor={prefix+'note'}>Note du lien avec {link.target.name}</label>
    <textarea id={prefix+'note'} value={note} rows={2} maxLength={noteLimit} disabled={confirming||deleting} onChange={event=>{
      setNote(event.currentTarget.value);
      if(phase!=='saving'&&phase!=='conflict'){setPhase('pending');setError('');}
    }} onBlur={()=>{if(phase==='pending'&&noteDirty)save();}}/>
    {visibleStatus&&<p role="status">{visibleStatus}</p>}
    {phase==='conflict'&&<div className="domains-conflict">
      <p role="alert">Ce lien a été modifié ailleurs. Tes modifications sont conservées.</p>
      {!remote?<button type="button" disabled={checking} onClick={()=>void loadRemote()}>{checking?'Chargement…':typeDirty?'Voir la relation enregistrée':'Voir la note enregistrée'}</button>:<>
        <p>Type enregistré : {relations[remote.relation]}.</p>
        <p>Note enregistrée : {remote.note||'Aucune note.'}</p>
        <div className="domains-actions">
          <button type="button" onClick={()=>reconcile(false)}>{typeDirty?'Garder la relation enregistrée':'Garder la note enregistrée'}</button>
          <button type="button" onClick={()=>reconcile(true)}>{typeDirty?'Réappliquer mes changements':'Réappliquer ma note'}</button>
        </div>
      </>}
    </div>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {phase==='error'&&dirty&&<button type="button" onClick={save}>{typeDirty?'Réessayer l’enregistrement du type':'Réessayer l’enregistrement de la note'}</button>}
    {confirming?<div className="domains-card notion-input" role="group" aria-label="Confirmer la suppression du lien">
      <p>Retirer le lien avec « {link.target.name} » ? Les deux notions et leurs sources seront conservées.</p>
      <div className="domains-actions">
        <button type="button" ref={confirmButton} disabled={deleting} onClick={()=>void remove()}>{deleting?'Suppression…':'Confirmer la suppression'}</button>
        <button type="button" disabled={deleting} onClick={()=>{setConfirming(false);setError('');requestAnimationFrame(()=>deleteButton.current?.focus());}}>Annuler la suppression</button>
      </div>
    </div>:<button type="button" ref={deleteButton} disabled={dirty||phase==='saving'||phase==='conflict'} onClick={()=>{setError('');setConfirming(true);}}>Supprimer le lien avec {link.target.name}</button>}
  </li>;
}
