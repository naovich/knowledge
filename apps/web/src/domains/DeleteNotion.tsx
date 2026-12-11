import {useEffect,useId,useRef,useState} from 'react';
import {DomainApiError} from './domain-model';
import {deleteNotion,getNotion,notionDeletedEvent,type Notion,type NotionScope} from './notion-model';

const explain=(error:unknown)=>error instanceof DomainApiError&&error.code==='NOTION_DELETE_CHANGED'
  ?'Cette notion a changé depuis la vérification. Vérifie-la de nouveau avant de confirmer.'
  :error instanceof DomainApiError&&error.code==='NOTION_NOT_FOUND'
    ?'Cette notion n’est plus dans cette section : elle a peut-être déjà été supprimée ou déplacée. La liste est rechargée.'
    :error instanceof Error?error.message:'Impossible de supprimer la notion. Réessaie.';

/**
 * E1-US08: removes a notion from the active library after an inline, explicit confirmation (never a browser dialog).
 * The notion is read again before confirming, and only that fresh revision is sent, so a change made meanwhile in
 * another tab is never deleted unseen. Once the deletion is sent it cannot be cancelled: its answer is always applied.
 */
export function DeleteNotion({scope,notion,disabled,onDeleted,onMissing}:{
  scope:NotionScope;notion:Notion;disabled:boolean;onDeleted:(name:string)=>void;onMissing:()=>void;
}){
  const id=useId(),request=useRef<AbortController|null>(null),confirmButton=useRef<HTMLButtonElement|null>(null),opener=useRef<HTMLButtonElement|null>(null);
  const [current,setCurrent]=useState<Notion|null>(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false);
  const [deleting,setDeleting]=useState(false),[error,setError]=useState('');
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{if(current)confirmButton.current?.focus();},[current]);
  // Opening the editor closes a pending confirmation: a notion being edited is never deleted.
  useEffect(()=>{if(disabled&&open&&!deleting)cancel(false);},[disabled]);

  async function check(){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');
    try{const fresh=await getNotion(scope,notion.id,c.signal);if(!c.signal.aborted)setCurrent(fresh);}
    catch(cause){if(!c.signal.aborted){setError(explain(cause));if(cause instanceof DomainApiError&&cause.code==='NOTION_NOT_FOUND')onMissing();}}
    finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  async function confirm(target:Notion){
    request.current?.abort();
    // Not aborted on cancel: the server may already have deleted the notion, so its answer must reach the views.
    request.current=null;
    setBusy(true);setDeleting(true);setError('');
    try{
      const {deleted}=await deleteNotion(scope,target.id,target.revision,new AbortController().signal);
      window.dispatchEvent(new CustomEvent(notionDeletedEvent,{detail:deleted}));
      onDeleted(deleted.name);
    }catch(cause){
      setError(explain(cause));setCurrent(null);
      if(cause instanceof DomainApiError&&cause.code==='NOTION_NOT_FOUND')onMissing();
    }finally{setBusy(false);setDeleting(false);}
  }
  function cancel(refocus=true){
    request.current?.abort();request.current=null;setOpen(false);setCurrent(null);setError('');setBusy(false);
    if(refocus)requestAnimationFrame(()=>opener.current?.focus());
  }

  if(!open)return <button type="button" className="danger-ghost" ref={opener} disabled={disabled} onClick={()=>{setOpen(true);void check();}}>Supprimer la notion</button>;
  return <div className="domains-form" role="group" aria-labelledby={id+'title'}>
    <p id={id+'title'}><strong>Supprimer la notion « {current?.name??notion.name} » ?</strong></p>
    <p>Elle sera retirée de ta bibliothèque active : elle n’apparaîtra plus dans cette section, ni dans les tags, les liens,
      la cartographie, la progression ou les prochaines révisions. Les sources importées sont conservées. La section reste visible.</p>
    {!current&&busy&&!deleting&&<p role="status">Vérification de la notion…</p>}
    {error&&<p className="domains-error" role="alert">{error}</p>}
    <div className="domains-actions">
      {current&&<button type="button" className="danger" ref={confirmButton} disabled={busy||disabled} onClick={()=>void confirm(current)}>
        {deleting?'Suppression…':'Confirmer la suppression'}</button>}
      {!current&&!busy&&<button type="button" onClick={()=>void check()}>Vérifier de nouveau</button>}
      <button type="button" disabled={deleting} onClick={()=>cancel()}>Annuler la suppression</button>
    </div>
  </div>;
}
