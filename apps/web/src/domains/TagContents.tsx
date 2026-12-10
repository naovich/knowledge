import {useEffect,useId,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {notionDeletedEvent} from './notion-model';
import {tagDescription,type Tag,type ScopeNames,type TagTarget} from './tag-model';

type Contents = {tag:Tag;items:Array<{target:TagTarget;name:string;context:Array<{name:string}>}>;total:number;complete:boolean;limitation:{message:string}|null};
const kind={domain:'Domaine',course:'Cours',module:'Module',chapter:'Chapitre',section:'Section',notion:'Notion'};

function ContentLink({target,name}:{target:TagTarget;name:string}){
  if(target.kind==='notion')return <Link to="/domains/$domainId/courses/$courseId/sections/$sectionId/notions/$notionId"
    params={{domainId:target.domainId,courseId:target.courseId,sectionId:target.sectionId,notionId:target.id}}>{name}</Link>;
  if(target.kind==='domain')return <Link to="/domains" search={{domainId:target.id,courseId:undefined}}>{name}</Link>;
  if(target.kind==='course')return <Link to="/domains" search={{domainId:target.domainId,courseId:target.id}}>{name}</Link>;
  return <Link to="/domains" search={{domainId:target.domainId,courseId:target.courseId,nodeId:target.id}}>{name}</Link>;
}
export function TagContents({tags,names,reload}:{tags:Tag[];names:ScopeNames;reload:number}){
  const id=useId();
  const [selected,setSelected]=useState(''),[content,setContent]=useState<Contents|null>(null);
  const [error,setError]=useState(''),[loading,setLoading]=useState(false),[retry,setRetry]=useState(0);
  const tag=tags.find(t=>t.id===selected);
  useEffect(()=>{
    const refresh=()=>setRetry(n=>n+1);
    // A deleted notion leaves the tag's contents (E1-US08).
    const events=['knowledge-tag-association-changed',notionDeletedEvent];
    for(const name of events)window.addEventListener(name,refresh);
    return ()=>{for(const name of events)window.removeEventListener(name,refresh);};
  },[]);
  useEffect(()=>{
    if(!selected)return;
    const c=new AbortController();
    setContent(null);setError('');setLoading(true);
    fetch('/api/tags/'+encodeURIComponent(selected)+'/contents',{signal:c.signal}).then(async response=>{
      const data=await response.json();
      if(!response.ok)throw Error(data?.error?.message??'Impossible de charger les contenus du tag.');
      if(data?.tag?.id!==selected||!Array.isArray(data.items)||!Number.isSafeInteger(data.total)||typeof data.complete!=='boolean')throw Error('Réponse de filtre invalide.');
      if(!c.signal.aborted)setContent(data as Contents);
    }).catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Impossible de charger les contenus du tag.');})
      .finally(()=>{if(!c.signal.aborted)setLoading(false);});
    return ()=>c.abort();
  },[selected,reload,retry]);
  function choose(value:string){setSelected(value);setContent(null);setError('');setLoading(!!value);}
  return <section aria-labelledby={id+'heading'} aria-busy={!!selected&&loading}>
    <h3 id={id+'heading'}>Contenus par tag</h3>
    <div className="field">
      <label htmlFor={id+'tag'}>Filtrer les contenus par tag</label>
      <select id={id+'tag'} value={selected} onChange={event=>choose(event.currentTarget.value)}>
        <option value="">Tous les tags, aucun filtre</option>
        {selected&&!tag&&<option value={selected}>Tag supprimé ou indisponible</option>}
        {tags.map(item=><option key={item.id} value={item.id}>{tagDescription(item,names)}</option>)}
      </select>
    </div>
    {selected&&<button type="button" onClick={()=>choose('')}>Retirer le filtre</button>}
    {selected&&loading&&<p role="status">Recherche des contenus…</p>}
    {selected&&!loading&&error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>setRetry(x=>x+1)}>Réessayer</button></div>}
    {content?.tag.id===selected&&<>
      <p role="status">{content.total} contenu{content.total===1?'':'s'} pour « {tagDescription(content.tag,names)} ».</p>
      {!content.items.length?<p>{content.complete?'Aucun contenu actif n’est associé à ce tag.':'Aucun contenu trouvé dans la partie examinée.'}</p>:
        <ul className="domains-list" aria-label="Contenus du tag">{content.items.map(({target,name,context})=><li key={target.kind+':'+target.id}>
          <ContentLink name={name} target={target}/>{' · '}{kind[target.kind]}{context.length?' · '+context.map(part=>part.name).join(' → '):''}
        </li>)}</ul>}
      {!content.complete&&<p role="status">{content.limitation?.message??'La liste des résultats est partielle.'}</p>}
    </>}
  </section>;
}
