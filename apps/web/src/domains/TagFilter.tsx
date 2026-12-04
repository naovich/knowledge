import {useEffect,useId,useState} from 'react';
import {DomainApiError} from './domain-model';
import {contentBreadcrumb,contentKindName,tagContents,tagDescription,type ScopeNames,type Tag,type TagContents,type TagUsage} from './tag-model';
import {useTagNavigation} from './TagNavigation';

export function usageCount(count:number){
  return count+' contenu'+(count===1?' associé':'s associés');
}

export function TagFilter({tags,usage,names,serial}:{tags:Tag[];usage:Record<string,TagUsage>;names?:ScopeNames;serial:number}){
  const id=useId(),nav=useTagNavigation();
  const [selection,select]=useState(''),[refresh,retry]=useState(0);
  const [snapshot,setSnapshot]=useState<(TagContents&{requested:string})|null>(null);
  const [error,setError]=useState(''),[loading,setLoading]=useState(false);
  useEffect(()=>{
    if(!selection)return;
    const abort=new AbortController();
    setError('');setLoading(true);
    void tagContents(selection,abort.signal)
      .then(result=>{if(!abort.signal.aborted)setSnapshot({...result,requested:selection});})
      .catch(cause=>{
        if(abort.signal.aborted)return;
        setSnapshot(null);
        setError(cause instanceof DomainApiError&&cause.code==='TAG_NOT_FOUND'
          ?'Le tag sélectionné n’existe plus. Choisis un autre tag ou retire le filtre.'
          :cause instanceof DomainApiError&&cause.code==='TAG_MERGED'?cause.message
          :'Impossible de charger les contenus de ce tag. Réessaie.');
      }).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return ()=>abort.abort();
  },[selection,refresh,serial]);
  function choose(tagId:string){
    setSnapshot(null);setError('');setLoading(!!tagId);select(tagId);
  }
  const visible=snapshot?.requested===selection?snapshot:null;
  return <section className="tag-filter" aria-labelledby={id+'head'}>
    <h3 id={id+'head'}>Filtrer les contenus par tag</h3>
    <div className="domains-actions">
      <label htmlFor={id+'filter'}>Tag du filtre</label>
      <select id={id+'filter'} value={selection} onChange={event=>choose(event.target.value)}>
        <option value="">Tous les contenus</option>
        {selection&&!tags.some(tag=>tag.id===selection)&&<option value={selection}>{visible?.mergedFrom?'Tag fusionné : '+visible.mergedFrom.label:'Tag indisponible'}</option>}
        {tags.map(tag=><option key={tag.id} value={tag.id}>{tagDescription(tag,names)}{usage[tag.id]?' · '+usageCount(usage[tag.id].count):''}</option>)}
      </select>
      {selection&&<><button type="button" onClick={()=>choose('')}>Retirer le filtre</button>
        <button type="button" disabled={loading} onClick={()=>retry(x=>x+1)}>Actualiser les résultats</button></>}
    </div>
    {selection&&loading&&<p role="status">Recherche des contenus…</p>}
    {error&&<p role="alert" className="domains-error">{error}</p>}
    {visible&&!loading&&!error&&<>
      {visible.mergedFrom&&<p role="status">Le tag « {visible.mergedFrom.label} » a été fusionné vers « {visible.tag.label} ».</p>}
      <p className="tag-filter-current"><strong>Tag actif :</strong> {tagDescription(visible.tag,names)}</p>
      {visible.contents.length===0
        ?<p role="status">Ce tag n’a aucun contenu associé.</p>
        :<ul className="domains-list" aria-label="Contenus filtrés">{visible.contents.map(item=><li key={item.kind+':'+item.id}>
          <div><strong>{item.name}</strong> · {contentKindName[item.kind]}</div>
          {contentBreadcrumb(item)&&<p>{contentBreadcrumb(item)}</p>}
          {nav&&<button type="button" onClick={()=>nav.open(item)} aria-label={'Ouvrir '+item.name+' ('+contentKindName[item.kind]+')'}>Ouvrir le contenu</button>}
        </li>)}</ul>}
    </>}
  </section>;
}
