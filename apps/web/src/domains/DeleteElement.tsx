import {useEffect,useId,useRef,useState} from 'react';
import {DomainApiError} from './domain-model';
import {elementDeletedEvent,type DeleteResult} from './delete-model';
import {notionDeletedEvent} from './notion-model';

const stale=new Set(['STALE_REVISION','STRUCTURE_DELETE_CHANGED','DELETE_SCOPE_CHANGED']);
const missing=new Set(['DOMAIN_NOT_FOUND','COURSE_NOT_FOUND','STRUCTURE_NODE_NOT_FOUND']);
const explain=(error:unknown)=>error instanceof DomainApiError&&stale.has(error.code)
  ?'Cet élément a changé depuis la vérification. Vérifie-le de nouveau avant de confirmer.'
  :error instanceof DomainApiError&&missing.has(error.code)
    ?'Cet élément n’existe plus : il a peut-être déjà été supprimé ou déplacé. L’affichage est rechargé.'
    :error instanceof Error?error.message:'Impossible de supprimer cet élément. Réessaie.';

/**
 * E1-US08: removes a domain, course, module, chapter or section after an inline, explicit confirmation (never a
 * browser dialog). The element is checked again from the server first, so the confirmation shows what is affected
 * now and sends that fresh revision. Once sent, a deletion cannot be cancelled: its answer always reaches the views.
 */
export function DeleteElement<T>({label,disabled,check,describe,remove,onDeleted,onMissing}:{
  /** "le chapitre « Optique »" */
  label:string;disabled:boolean;
  check:(signal:AbortSignal)=>Promise<T>;
  /** What leaves the library with the element, from the fresh check. */
  describe:(fresh:T)=>string;
  remove:(fresh:T,signal:AbortSignal)=>Promise<DeleteResult>;
  onDeleted:(result:DeleteResult)=>void;onMissing?:()=>void;
}){
  const id=useId(),request=useRef<AbortController|null>(null),confirmButton=useRef<HTMLButtonElement|null>(null),opener=useRef<HTMLButtonElement|null>(null);
  const [fresh,setFresh]=useState<{value:T}|null>(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false);
  const [deleting,setDeleting]=useState(false),[error,setError]=useState('');
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{if(fresh)confirmButton.current?.focus();},[fresh]);
  useEffect(()=>{if(disabled&&open&&!deleting)cancel(false);},[disabled]);

  function failed(cause:unknown){
    setError(explain(cause));setFresh(null);
    if(cause instanceof DomainApiError&&missing.has(cause.code))onMissing?.();
  }
  async function verify(){
    request.current?.abort();
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setFresh(null);
    try{const value=await check(c.signal);if(!c.signal.aborted)setFresh({value});}
    catch(cause){if(!c.signal.aborted)failed(cause);}
    finally{if(request.current===c){request.current=null;setBusy(false);}}
  }
  async function confirm(value:T){
    request.current?.abort();request.current=null;
    setBusy(true);setDeleting(true);setError('');
    try{
      const result=await remove(value,new AbortController().signal);
      window.dispatchEvent(new CustomEvent(elementDeletedEvent,{detail:result.deleted}));
      setOpen(false);setFresh(null);
      onDeleted(result);
    }catch(cause){failed(cause);}
    finally{setBusy(false);setDeleting(false);}
  }
  function cancel(refocus=true){
    request.current?.abort();request.current=null;setOpen(false);setFresh(null);setError('');setBusy(false);
    if(refocus)requestAnimationFrame(()=>opener.current?.focus());
  }

  const name='Supprimer '+label;
  if(!open)return <button type="button" className="danger-ghost" ref={opener} disabled={disabled} onClick={()=>{setOpen(true);void verify();}}>{name}</button>;
  const affected=fresh?describe(fresh.value):'';
  return <div className="domains-form" role="group" aria-labelledby={id+'title'}>
    <p id={id+'title'}><strong>{name} ?</strong></p>
    {fresh&&<p>{affected?'Seront aussi retirés de ta bibliothèque active : '+affected+'. ':'Il sera retiré de ta bibliothèque active. '}
      Les sources importées sont conservées, ainsi que l’élément parent, même s’il devient vide.</p>}
    {!fresh&&busy&&!deleting&&<p role="status">Vérification de ce qui sera supprimé…</p>}
    {error&&<p className="domains-error" role="alert">{error}</p>}
    <div className="domains-actions">
      {fresh&&<button type="button" className="danger" ref={confirmButton} disabled={busy||disabled} onClick={()=>void confirm(fresh.value)}>
        {deleting?'Suppression…':'Confirmer la suppression'}</button>}
      {!fresh&&!busy&&<button type="button" onClick={()=>void verify()}>Vérifier de nouveau</button>}
      <button type="button" disabled={deleting} onClick={()=>cancel()}>Annuler la suppression</button>
    </div>
  </div>;
}

/** E1-US08: a counter that changes after any deletion, so views reading the library can load it again. */
export function useDeletions(){
  const [count,setCount]=useState(0);
  useEffect(()=>{
    const bump=()=>setCount(n=>n+1);
    for(const name of [elementDeletedEvent,notionDeletedEvent])window.addEventListener(name,bump);
    return ()=>{for(const name of [elementDeletedEvent,notionDeletedEvent])window.removeEventListener(name,bump);};
  },[]);
  return count;
}
