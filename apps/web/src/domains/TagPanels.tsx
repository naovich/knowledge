import {Reveal} from '../ui/Workshop';
import {useEffect,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {listCourses,type Course} from './course-model';
import {TagContents} from './TagContents';
import {TagMergePanel} from './TagMergePanel';
import {DomainApiError,type Domain} from './domain-model';
import {
  associationPath,availableScopes,changeAssociation,createTag,deleteTag,listAssociations,listTags,normalizedTag,suggestExistingTags,tagDescription,updateTag,
  type ScopeNames,type Tag,type TagAssociations as Associations,type TagFields,type TagScope,type TagTarget,
} from './tag-model';

const eventName='knowledge-tags-updated';
const publish=()=>window.dispatchEvent(new Event(eventName));
const blank:TagFields={label:'',description:'',color:null};
const scopeLabels={global:'Globale',domain:'Ce domaine',course:'Ce cours'};
const fail=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les tags. Réessaie.';
const stale=(error:unknown)=>error instanceof DomainApiError&&error.code==='STALE_REVISION';

function TagForm({purpose,initial=blank,save,busy,cancel,children,error,candidates=[],names,useExisting,useLabel='Voir ce tag'}:{
  purpose:string;initial?:TagFields;save:(fields:TagFields)=>void;busy:boolean;cancel:()=>void;children?:ReactNode;error:string;
  candidates?:Tag[];names?:ScopeNames;useExisting?:(tag:Tag)=>void;useLabel?:string;
}){
  const id=useId(),[fields,setFields]=useState<TagFields>(initial),[fieldError,setFieldError]=useState('');
  const suggestions=suggestExistingTags(fields.label,candidates);
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setFieldError('');
    try{save(normalizedTag(fields));}catch(cause){setFieldError(fail(cause));}
  }
  return <form className="domains-form" aria-label={purpose} onSubmit={submit} noValidate>
    <div><label htmlFor={id+'tag-label'}>Libellé du tag</label>
      <input id={id+'tag-label'} maxLength={120} aria-required="true" value={fields.label} disabled={busy}
        onChange={e=>setFields({...fields,label:e.target.value})}/></div>
    <div><label htmlFor={id+'tag-description'}>Description du tag</label>
      <textarea id={id+'tag-description'} maxLength={2000} rows={2} value={fields.description} disabled={busy}
        onChange={e=>setFields({...fields,description:e.target.value})}/></div>
    <div><label htmlFor={id+'tag-color'}>Couleur du tag (facultative)</label>
      <input id={id+'tag-color'} placeholder="#4E9D76" maxLength={7} value={fields.color??''} disabled={busy}
        onChange={e=>setFields({...fields,color:e.target.value||null})}/></div>
    {children}
    {!!suggestions.length&&<aside aria-label="Tags au libellé proche" className="domains-card">
      <p>Ces libellés se ressemblent. Vérifie leur portée ou leur description, ou crée un tag distinct si le sens est différent.</p>
      <ul>{suggestions.map(tag=><li key={tag.id}><TagName tag={tag} names={names}/>
        {useExisting&&<button type="button" className="text-button" disabled={busy}
          aria-label={useLabel+' : '+tagDescription(tag,names)} onClick={()=>useExisting(tag)}>{useLabel}</button>}
      </li>)}</ul>
    </aside>}
    {(fieldError||error)&&<p role="alert" className="domains-error">{fieldError||error}</p>}
    <div className="domains-actions"><button type="submit" disabled={busy}>{purpose}</button>
      <button type="button" disabled={busy} onClick={cancel}>Annuler</button></div>
  </form>;
}

function TagName({tag,names}:{tag:Tag;names?:ScopeNames}){
  return <span className="knowledge-tag-name">
    {tag.color&&/^#[\da-f]{6}$/i.test(tag.color)&&<span className="knowledge-tag-swatch" aria-hidden="true" style={{backgroundColor:tag.color}}/>}
    <span>{tagDescription(tag,names)}</span>
  </span>;
}

export function TagLibrary({domains}:{domains:Domain[]}){
  const id=useId(),[open,setOpen]=useState(false),[reload,retry]=useState(0),[tags,setTags]=useState<Tag[]|null>(null);
  const [creating,begin]=useState(false),[selected,select]=useState<Tag|null>(null),[confirm,ask]=useState<Tag|null>(null);
  const [scope,setScope]=useState<TagScope['kind']>('global'),[domainId,setDomainId]=useState(''),[courseId,setCourseId]=useState('');
  const [courses,setCourses]=useState<Record<string,Course[]>>({}),[courseError,setCourseError]=useState('');
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    const update=()=>retry(x=>x+1);
    window.addEventListener(eventName,update);
    return ()=>window.removeEventListener(eventName,update);
  },[]);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();
    void listTags(c.signal).then(result=>{if(!c.signal.aborted)setTags(result);})
      .catch(cause=>{if(!c.signal.aborted)setError(fail(cause));});
    return ()=>c.abort();
  },[open,reload]);
  const catalogIds=[...new Set((tags??[]).flatMap(tag=>tag.scope.kind==='course'?[tag.scope.domainId]:[]))].sort().join(',');
  useEffect(()=>{
    if(!open||!catalogIds)return;
    const c=new AbortController();
    void Promise.all(catalogIds.split(',').map(async key=>{
      try{return [key,await listCourses(key,c.signal)] as const;}catch{return null;}
    })).then(results=>{
      if(!c.signal.aborted)setCourses(found=>({...found,...Object.fromEntries(results.filter(r=>r!==null))}));
    });
    return ()=>c.abort();
  },[open,catalogIds]);
  useEffect(()=>{
    if(!creating||scope!=='course'||!domainId)return;
    const c=new AbortController();
    setCourseError('');
    void listCourses(domainId,c.signal).then(rows=>{if(!c.signal.aborted)setCourses(found=>({...found,[domainId]:rows}));})
      .catch(cause=>{if(!c.signal.aborted)setCourseError(fail(cause));});
    return ()=>c.abort();
  },[creating,scope,domainId]);

  function reset(){
    begin(false);select(null);ask(null);setError('');setNotice('');
  }
  async function mutate(fields?:TagFields){
    if(request.current)return;
    setError('');setNotice('');
    let payload:TagScope={kind:'global'};
    if(creating&&scope!=='global'){
      if(!domainId){setError('Choisis un domaine.');return;}
      if(scope==='course'&&!courseId){setError('Choisis un cours.');return;}
      payload=scope==='domain'?{kind:scope,domainId}:{kind:scope,domainId,courseId};
    }
    const c=new AbortController();request.current=c;setBusy(true);
    try{
      if(confirm){
        await deleteTag(confirm,c.signal);
        if(c.signal.aborted)return;
        setTags(rows=>rows?.filter(row=>row.id!==confirm.id)??[]);
      }else if(fields){
        const tag=selected?await updateTag(selected,fields,c.signal):await createTag(payload,fields,c.signal);
        if(c.signal.aborted)return;
        setTags(rows=>[...(rows??[]).filter(row=>row.id!==tag.id),tag].sort((a,b)=>a.label.localeCompare(b.label,'fr')));
      }
      reset();setNotice(confirm?'Tag supprimé. Les contenus sont conservés.':selected?'Tag mis à jour.':'Tag créé.');
      publish();
    }catch(cause){
      if(!c.signal.aborted){
        setError(fail(cause));
        if(stale(cause)){begin(false);select(null);ask(null);retry(n=>n+1);}
      }
    }finally{
      if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}
    }
  }
  const names={
    domains:Object.fromEntries(domains.map(domain=>[domain.id,domain.name])),
    courses:Object.fromEntries(Object.values(courses).flat().map(course=>[course.id,course.name])),
  };
  return <details className="domains-card tag-library" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Gérer les tags</summary>
    {open&&<>
      <h2>Tags de la bibliothèque</h2>
      <p>Un tag classe un contenu sans modifier sa place dans le cours.</p>
      {!tags&&!error&&<p role="status">Chargement des tags…</p>}
      {error&&!creating&&!selected&&!confirm&&<p role="alert" className="domains-error">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      {tags?.length===0&&<p>Aucun tag pour le moment.</p>}
      {!!tags?.length&&<TagContents tags={tags} names={names} reload={reload}/>}
      {tags&&<TagMergePanel tags={tags} names={names} onMerged={publish}/>}
      {!!tags?.length&&<ul className="domains-list" aria-label="Tags existants">{tags.map(tag=><li key={tag.id} id={'library-tag-'+tag.id} tabIndex={-1} className="tag-library-item">
        <TagName tag={tag} names={names}/>
        <div className="domains-actions">
          <button type="button" aria-label={'Modifier '+tagDescription(tag,names)} disabled={busy} onClick={()=>{reset();select(tag);}}>Modifier</button>
          <button type="button" className="danger-ghost" aria-label={'Supprimer '+tagDescription(tag,names)} disabled={busy} onClick={()=>{reset();ask(tag);}}>Supprimer</button>
        </div>
      </li>)}</ul>}
      {!creating&&!selected&&!confirm&&<button type="button" onClick={()=>{reset();begin(true);setScope('global');setDomainId('');setCourseId('');}}>Nouveau tag</button>}
      {creating&&<TagForm purpose="Créer le tag" busy={busy} save={fields=>void mutate(fields)} cancel={reset} error={error||courseError}
        candidates={tags??[]} names={names} useExisting={tag=>document.getElementById('library-tag-'+tag.id)?.focus()}>
        <div><label htmlFor={id+'scope'}>Portée du tag</label><select id={id+'scope'} value={scope} disabled={busy}
          onChange={e=>{setScope(e.target.value as TagScope['kind']);setDomainId('');setCourseId('');setCourseError('');}}>
          <option value="global">Globale</option><option value="domain">Domaine</option><option value="course">Cours</option>
        </select></div>
        {scope!=='global'&&<div><label htmlFor={id+'domain'}>Domaine du tag</label><select id={id+'domain'} value={domainId} disabled={busy}
          onChange={e=>{setDomainId(e.target.value);setCourseId('');}}>
          <option value="">Choisir un domaine</option>{domains.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </select></div>}
        {scope==='course'&&domainId&&<div><label htmlFor={id+'course'}>Cours du tag</label><select id={id+'course'} value={courseId} disabled={busy}
          onChange={e=>setCourseId(e.target.value)}>
          <option value="">Choisir un cours</option>{courses[domainId]?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>}
      </TagForm>}
      {selected&&<TagForm key={selected.id} purpose="Enregistrer le tag" initial={selected} busy={busy} save={fields=>void mutate(fields)} cancel={reset} error={error}>
        <p>La portée et les associations de ce tag restent inchangées.</p>
      </TagForm>}
      {confirm&&<div className="domains-conflict" role="group" aria-label="Confirmer la suppression du tag">
        <p>Supprimer « {confirm.label} » retire seulement cette étiquette. Aucun contenu ne sera supprimé.</p>
        {error&&<p className="domains-error" role="alert">{error}</p>}
        <div className="domains-actions"><button type="button" disabled={busy} onClick={()=>void mutate()}>Confirmer la suppression</button>
          <button type="button" disabled={busy} onClick={reset}>Annuler</button></div>
      </div>}
    </>}
  </details>;
}

export function ContentTags({target,names,inline=false}:{target:TagTarget;names?:ScopeNames;inline?:boolean}){
  const id=useId(),[open,setOpen]=useState(inline),[rows,setRows]=useState<Associations|null>(null),[reload,retry]=useState(0);
  const [picked,pick]=useState(''),[forming,form]=useState(false),[scope,setScope]=useState<TagScope['kind']>('global');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const path=associationPath(target);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    const update=()=>retry(n=>n+1);
    window.addEventListener(eventName,update);
    return ()=>window.removeEventListener(eventName,update);
  },[]);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();
    // URL key is structural; target labels may change while editing without refetching.
    const currentTarget=target;
    void listAssociations(currentTarget,c.signal).then(result=>{if(!c.signal.aborted)setRows(result);})
      .catch(cause=>{if(!c.signal.aborted)setError(fail(cause));});
    return ()=>c.abort();
  },[open,path,reload]);
  const unassigned=(rows?.availableTags??[]).filter(tag=>!rows?.tags.some(existing=>existing.id===tag.id));
  const options=availableScopes(target);
  async function perform(tag?:Tag,attach=true,fields?:TagFields){
    if(request.current)return;
    const c=new AbortController();request.current=c;setBusy(true);setError('');setNotice('');
    let made:Tag|undefined;
    try{
      if(fields){
        const pickedScope=options.find(option=>option.kind===scope);
        if(!pickedScope)throw new Error('Choisis une portée disponible pour ce contenu.');
        made=await createTag(pickedScope,fields,c.signal);
        tag=made;
      }
      if(!tag)throw new Error('Sélectionne un tag.');
      const result=await changeAssociation(target,tag,attach,c.signal);
      if(c.signal.aborted)return;
      setRows(result);pick('');form(false);setNotice(attach?'Tag associé.':'Tag retiré de ce contenu.');
      window.dispatchEvent(new Event('knowledge-tag-association-changed'));
    }catch(cause){
      if(!c.signal.aborted){
        if(made){form(false);setError('Le tag a été créé mais pas associé. Sélectionne-le pour réessayer. '+fail(cause));}
        else setError(fail(cause));
      }
    }finally{
      if(made&&!c.signal.aborted)publish();
      if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}
    }
  }
  return <Reveal inline={inline} className="knowledge-content-tags" onOpen={setOpen} summary={'Tags : '+target.label}>
    {open&&<>
      {!rows&&!error&&<p role="status">Chargement des tags…</p>}
      {rows&&rows.tags.length===0&&<p>Aucun tag associé.</p>}
      {!!rows?.tags.length&&<ul aria-label="Tags associés" className="knowledge-tag-list">{rows.tags.map(tag=><li key={tag.id}>
        <TagName tag={tag} names={names}/>
        <button type="button" disabled={busy} aria-label={'Retirer '+tagDescription(tag,names)} onClick={()=>void perform(tag,false)}>Retirer</button>
      </li>)}</ul>}
      {rows&&!forming&&<div className="domains-actions">
        {unassigned.length>0&&<><label htmlFor={id+'tag'}>Tag à associer</label>
          <select id={id+'tag'} value={picked} disabled={busy} onChange={e=>pick(e.target.value)}>
            <option value="">Choisir un tag</option>{unassigned.map(tag=><option key={tag.id} value={tag.id}>{tagDescription(tag,names)}</option>)}
          </select>
          <button type="button" disabled={busy||!unassigned.some(tag=>tag.id===picked)}
            onClick={()=>void perform(unassigned.find(tag=>tag.id===picked))}>Associer le tag</button>
        </>}
        <button type="button" disabled={busy} onClick={()=>{form(true);setScope('global');setError('');}}>Créer et associer un tag</button>
      </div>}
      {forming&&<TagForm purpose="Créer puis associer" busy={busy} save={fields=>void perform(undefined,true,fields)} error={error}
        candidates={unassigned} names={names} useLabel="Sélectionner ce tag" useExisting={tag=>{setError('');form(false);pick(tag.id);}}
        cancel={()=>{setError('');form(false);}}>
        <div><label htmlFor={id+'tag-scope'}>Portée du tag</label><select id={id+'tag-scope'} value={scope} disabled={busy}
          onChange={e=>setScope(e.target.value as TagScope['kind'])}>
          {options.map(option=><option key={option.kind} value={option.kind}>{scopeLabels[option.kind]}</option>)}
        </select></div>
      </TagForm>}
      {error&&!forming&&<p role="alert" className="domains-error">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
    </>}
  </Reveal>;
}
