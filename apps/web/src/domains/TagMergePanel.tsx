import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError} from './domain-model';
import {
  applyTagMerge,contentBreadcrumb,contentKindName,listTagMerges,previewTagMerge,tagDescription,
  type ScopeNames,type Tag,type TagMerge,type TagMergeInput,type TagMergePreview,
} from './tag-model';

const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer la fusion. Réessaie.';

export function TagMergePanel({tags,names,onMerged}:{tags:Tag[];names?:ScopeNames;onMerged:()=>void}){
  const id=useId(),[open,setOpen]=useState(false),[target,setTarget]=useState(''),[sourceIds,setSourceIds]=useState<string[]>([]),[label,setLabel]=useState('');
  const [preview,setPreview]=useState<{input:TagMergeInput;result:TagMergePreview}|null>(null),[confirmed,confirm]=useState(false);
  const [history,setHistory]=useState<TagMerge[]|null>(null),[historyOpen,setHistoryOpen]=useState(false),[historyError,setHistoryError]=useState(''),[historyRevision,refreshHistory]=useState(0);
  const [notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if(!historyOpen)return;
    const c=new AbortController();
    setHistoryError('');
    void listTagMerges(c.signal).then(result=>{if(!c.signal.aborted)setHistory(result);})
      .catch(cause=>{if(!c.signal.aborted)setHistoryError(failure(cause));});
    return ()=>c.abort();
  },[historyOpen,historyRevision]);
  const active=new Set(tags.map(tag=>tag.id));
  const sources=sourceIds.filter(id=>active.has(id)&&id!==target);
  const allowed=active.has(target)&&sources.length>0&&sources.length<=20;

  function resetPreview(){
    setPreview(null);confirm(false);setError('');setNotice('');
  }
  async function stage(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(request.current||!allowed)return;
    resetPreview();
    const c=new AbortController();request.current=c;setBusy(true);
    const input={targetId:target,sourceIds:sources,...(label.trim()?{targetLabel:label.trim()}:{})};
    try{
      const result=await previewTagMerge(input,c.signal);
      if(!c.signal.aborted)setPreview({input,result});
    }catch(cause){if(!c.signal.aborted)setError(failure(cause));}
    finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  async function apply(){
    if(request.current||!confirmed||!preview)return;
    const c=new AbortController();request.current=c;setBusy(true);setError('');
    try{
      const saved=await applyTagMerge(preview.input,preview.result.token,c.signal);
      if(c.signal.aborted)return;
      setPreview(null);confirm(false);setTarget('');setLabel('');setSourceIds([]);
      refreshHistory(n=>n+1);setNotice('Tags fusionnés vers « '+saved.tag.label+' ». Aucun contenu n’a été supprimé ni déplacé.');
      onMerged();
    }catch(cause){
      if(!c.signal.aborted){
        if(cause instanceof DomainApiError&&cause.code==='STALE_TAG_MERGE'){
          setPreview(null);confirm(false);setError('La fusion a changé depuis l’aperçu. Vérifie le nouvel aperçu avant de confirmer.');
        }else setError(failure(cause));
      }
    }finally{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  return <details className="tag-merge" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Fusionner des tags</summary>
    {open&&<>
      <p>Vérifie leur sens, leur portée et leurs usages. Un libellé identique n’est pas une raison suffisante pour fusionner.</p>
      {tags.length<2?<p>Il faut au moins deux tags distincts pour une fusion.</p>:
        <form className="domains-form" onSubmit={stage} aria-label="Préparer la fusion des tags">
          <label htmlFor={id+'target'}>Tag final (conservé)</label>
          <select id={id+'target'} value={target} disabled={busy} onChange={event=>{
            setTarget(event.target.value);setSourceIds(current=>current.filter(key=>key!==event.target.value));resetPreview();
          }}>
            <option value="">Choisir le tag final</option>
            {tags.map(tag=><option key={tag.id} value={tag.id}>{tagDescription(tag,names)}</option>)}
          </select>
          {target&&<fieldset className="tag-merge-sources"><legend>Tags à absorber</legend>
            {tags.filter(tag=>tag.id!==target).map(tag=><label key={tag.id}>
              <input type="checkbox" checked={sourceIds.includes(tag.id)} disabled={busy} onChange={event=>{
                setSourceIds(current=>event.target.checked?[...current,tag.id]:current.filter(id=>id!==tag.id));resetPreview();
              }}/>
              {' '+tagDescription(tag,names)}
            </label>)}
          </fieldset>}
          <label htmlFor={id+'label'}>Nouveau libellé final (facultatif)</label>
          <input id={id+'label'} value={label} maxLength={160} disabled={busy} onChange={event=>{setLabel(event.target.value);resetPreview();}}/>
          <button type="submit" disabled={!allowed||busy}>Prévisualiser la fusion</button>
        </form>}
      {sources.length>20&&<p role="alert">Choisis au plus 20 tags à absorber à la fois.</p>}
      {preview&&<section aria-label="Impact de la fusion">
        <h4>Aperçu de la fusion</h4>
        <p>Tag conservé : {tagDescription(preview.result.target,names)} → {preview.result.targetLabel}</p>
        <p>{preview.result.affectedCount} contenu(s) concerné(s) · {preview.result.duplicateCount} association(s) en double regroupée(s).</p>
        <p>Aucun contenu ne sera supprimé ni déplacé. Les tags absorbés ne seront plus disponibles dans la liste active.</p>
        {preview.result.contents.length>0&&<ul aria-label="Contenus concernés" className="domains-list">
          {preview.result.contents.map(item=><li key={item.kind+':'+item.id}>
            <strong>{item.name}</strong> · {contentKindName[item.kind]}{contentBreadcrumb(item)?' · '+contentBreadcrumb(item):''}
          </li>)}
        </ul>}
        <div className="domains-actions">
          <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>confirm(event.target.checked)}/> Je confirme cet impact</label>
          <button type="button" disabled={!confirmed||busy} onClick={()=>void apply()}>Confirmer la fusion</button>
          <button type="button" disabled={busy} onClick={resetPreview}>Annuler l’aperçu</button>
        </div>
      </section>}
      {error&&<p className="domains-error" role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      <details onToggle={event=>setHistoryOpen(event.currentTarget.open)}>
        <summary>Historique des fusions</summary>
        {historyOpen&&<>
          {historyError?<p role="alert">{historyError}</p>:!history?<p role="status">Chargement de l’historique…</p>:
            history.length===0?<p>Aucune fusion enregistrée.</p>:<ul className="domains-list" aria-label="Fusions enregistrées">{history.map(entry=><li key={entry.id}>
              <p>{entry.sources.map(source=>tagDescription(source,names)).join(' ; ')} → <strong>{tagDescription(entry.target,names)}</strong></p>
              <p>{entry.affectedCount} contenu(s) concerné(s) · {entry.duplicateCount} association(s) regroupée(s) · <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString('fr-FR')}</time></p>
            </li>)}</ul>}
        </>}
      </details>
    </>}
  </details>;
}
