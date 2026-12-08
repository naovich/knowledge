import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError} from './domain-model';
import {createNotion,notionCreatedEvent,notionNameError,type Notion} from './notion-model';
import {createNotionLink,identity,listNotionLinks,relations,type LinkRelation,type NotionIdentity,type NotionLink} from './notion-links-model';

const relationTypes=Object.keys(relations) as LinkRelation[];
const notionRoute='/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId';

export function CreateMapNode({from,name,onLinked,onClose}:{
  from:NotionIdentity;name:string;onLinked:(link:NotionLink)=>void;onClose:()=>void;
}){
  const prefix=useId(),input=useRef<HTMLInputElement>(null),createdHeading=useRef<HTMLHeadingElement>(null);
  const request=useRef<AbortController|null>(null);
  const [title,setTitle]=useState(''),[created,setCreated]=useState<Notion|null>(null);
  const [relation,setRelation]=useState<LinkRelation>('related'),[note,setNote]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{input.current?.focus();return ()=>request.current?.abort();},[]);
  useEffect(()=>{if(created)createdHeading.current?.focus();},[created]);

  function refreshSection(){
    const {domainId,courseId,sectionId}=from;
    window.dispatchEvent(new CustomEvent(notionCreatedEvent,{detail:{domainId,courseId,sectionId}}));
  }

  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(request.current||created)return;
    const invalid=notionNameError(title);
    if(invalid){setError(invalid);input.current?.focus();return;}
    const c=new AbortController();request.current=c;setBusy(true);setError('');
    try{
      const notion=await createNotion(from,title,c.signal);
      if(!c.signal.aborted){
        setCreated(notion);
        refreshSection();
      }
    }catch(cause){
      if(!c.signal.aborted){
        const duplicate=cause instanceof DomainApiError&&cause.code==='DUPLICATE_NOTION';
        refreshSection();
        setError(duplicate?'Une notion porte déjà ce nom dans cette section. Tu peux la relier avec « Ajouter un lien ».':
          'La création n’a pas été confirmée. Vérifie la liste de la section avant de réessayer.');
      }
    }finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }

  async function link(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!created||request.current)return;
    const c=new AbortController();request.current=c;setBusy(true);setError('');
    const target={...identity(from),notionId:created.id};
    try{
      const linked=await createNotionLink(from,target,note,c.signal,relation);
      if(!c.signal.aborted)onLinked(linked);
    }catch{
      if(c.signal.aborted)return;
      // A response can be lost after the link was written. Re-read before suggesting a retry.
      const current=await listNotionLinks(from,c.signal).catch(()=>null);
      if(c.signal.aborted)return;
      const saved=current?.find(item=>item.target.notionId===target.notionId&&item.target.sectionId===target.sectionId&&
        item.target.courseId===target.courseId&&item.target.domainId===target.domainId);
      if(saved)onLinked(saved);
      else setError('La notion est enregistrée, mais le lien n’a pas été confirmé. Réessaie de la relier, sans recréer la notion.');
    }finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }

  return <section className="domains-card notion-input" aria-labelledby={prefix+'heading'} aria-busy={busy}>
    <h5 id={prefix+'heading'} tabIndex={-1} ref={createdHeading}>{created?'Notion créée : '+created.name:'Créer une notion dans la section actuelle'}</h5>
    {!created?<form className="notion-input" onSubmit={create}>
      <p>La notion sera enregistrée dans la même section que « {name} ». Tu pourras ensuite la relier à la carte.</p>
      <label htmlFor={prefix+'name'}>Nom de la nouvelle notion</label>
      <input id={prefix+'name'} ref={input} value={title} maxLength={160} disabled={busy}
        onChange={event=>{setTitle(event.currentTarget.value);setError('');}}/>
      <div className="domains-actions"><button type="submit" disabled={busy||!title.trim()}>{busy?'Création…':'Créer la notion'}</button>
        <button type="button" disabled={busy} onClick={onClose}>Annuler la création</button></div>
    </form>:<form className="notion-input" onSubmit={link}>
      <p>La notion existe déjà dans la section. Choisis, si tu veux, le lien à créer depuis « {name} ».</p>
      <label htmlFor={prefix+'kind'}>Relation depuis la notion centrale</label>
      <select id={prefix+'kind'} value={relation} disabled={busy} onChange={event=>setRelation(event.currentTarget.value as LinkRelation)}>
        {relationTypes.map(kind=><option key={kind} value={kind}>{relations[kind]}</option>)}
      </select>
      <label htmlFor={prefix+'note'}>Justification du lien (facultative)</label>
      <textarea id={prefix+'note'} rows={2} maxLength={4000} value={note} disabled={busy}
        onChange={event=>setNote(event.currentTarget.value)}/>
      <div className="domains-actions"><button type="submit" disabled={busy}>{busy?'Rattachement…':'Relier à la carte'}</button>
        <button type="button" disabled={busy} onClick={onClose}>Fermer sans relier</button>
        {!busy&&<Link to={notionRoute} params={{...identity(from),notionId:created.id}}>Ouvrir la nouvelle notion</Link>}</div>
    </form>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
  </section>;
}
