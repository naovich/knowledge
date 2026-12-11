import {useNavigate} from '@tanstack/react-router';
import {useEffect,useId,useRef,useState} from 'react';
import {createCourse,targetLevels,type TargetLevel} from './domains/course-model';
import {listDomains,maxDomainName,type Domain} from './domains/domain-model';

const cut=(text:string,max:number)=>Array.from(text).slice(0,max).join('');

/**
 * E11-US03: create a course for the book, then open its plan with the book already chosen. S3 turns the book's
 * structure and notions into modules and steps there, each step citing its passage; nothing is applied without review.
 */
export function BookCoursePlan({sourceId,bookTitle}:{sourceId:string;bookTitle:string}){
  const id=useId(),navigate=useNavigate(),request=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[domains,setDomains]=useState<Domain[]|null>(null);
  const [domainId,setDomainId]=useState(''),[name,setName]=useState(cut(bookTitle,maxDomainName)),[level,setLevel]=useState<TargetLevel|''>('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    setDomains(null);setLoadError('');
    const c=new AbortController();
    void listDomains(c.signal).then(list=>{if(!c.signal.aborted){setDomains(list);if(list.length===1)setDomainId(list[0]!.id);}})
      .catch(cause=>{if(!c.signal.aborted)setLoadError(cause instanceof Error?cause.message:'Impossible de lire tes domaines.');});
    return ()=>c.abort();
  },[open,reload]);
  async function submit(){
    if(request.current)return;
    if(!domainId||!name.trim()||!level){setError('Choisis un domaine, un nom de cours et un niveau cible.');return;}
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{
      const course=await createCourse(domainId,{name,level,description:'Parcours basé sur le livre « '+cut(bookTitle,200)+' ».',goal:''},c.signal);
      if(!c.signal.aborted)void navigate({to:'/domains',search:{domainId,courseId:course.id,planSourceId:sourceId}});
    }catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Le cours n’a pas pu être créé.');}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  if(!open)return <button type="button" className="secondary" onClick={()=>setOpen(true)}>Créer un parcours basé sur ce livre</button>;
  return <form className="domains-form book-course-plan" aria-label="Créer un parcours basé sur ce livre" noValidate
    onSubmit={event=>{event.preventDefault();void submit();}}>
    <p>Un nouveau cours est créé pour ce livre, puis son plan s’ouvre avec le livre déjà choisi : l’IA y propose des modules et des étapes reliés aux passages du livre, à vérifier avant de les appliquer.</p>
    {!domains&&!loadError&&<p role="status">Chargement des domaines…</p>}
    {loadError&&<div role="alert"><p>{loadError}</p><button type="button" className="secondary" onClick={()=>setReload(n=>n+1)}>Réessayer</button></div>}
    {domains&&!domains.length&&<p>Crée d’abord un domaine dans ta bibliothèque.</p>}
    {domains&&domains.length>0&&<>
      <label htmlFor={id+'domain'}>Domaine</label>
      <select id={id+'domain'} value={domainId} disabled={busy} onChange={event=>setDomainId(event.currentTarget.value)}>
        <option value="">Choisir un domaine…</option>
        {domains.map(domain=><option key={domain.id} value={domain.id}>{domain.name}</option>)}
      </select>
      <label htmlFor={id+'name'}>Nom du cours</label>
      <input id={id+'name'} value={name} maxLength={maxDomainName} disabled={busy} onChange={event=>setName(event.currentTarget.value)}/>
      <label htmlFor={id+'level'}>Niveau cible</label>
      <select id={id+'level'} value={level} disabled={busy} onChange={event=>setLevel(event.currentTarget.value as TargetLevel|'')}>
        <option value="">Choisir un niveau…</option>
        {Object.entries(targetLevels).map(([value,text])=><option key={value} value={value}>{text}</option>)}
      </select>
    </>}
    {error&&<p role="alert">{error}</p>}
    <div className="revision-actions">
      <button type="submit" className="primary" disabled={busy||!domains?.length}>{busy?'Création…':'Créer le cours et préparer son plan'}</button>
      <button type="button" className="secondary" disabled={busy} onClick={()=>{setOpen(false);setError('');}}>Annuler</button>
    </div>
  </form>;
}
