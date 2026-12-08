import {useEffect,useId,useRef,useState} from 'react';
import {sourceOriginal,type PreparedDocument} from './api';
import {domainRequest} from './domains/domain-model';

type Part={id:string;title:string;page?:number;blockId?:string};
type Book={sourceId:string;preparedVersion:string;title:string;partial:boolean;mode:'chapters'|'sections'|'pages'|'blocks'|'unavailable';
  parts:Part[];truncated:boolean;revision:number;completedIds:string[]};
const label:Record<Book['mode'],string>={
  chapters:'Chapitres détectés par S1',
  sections:'Sections détectées par S1',
  pages:'Repères par pages extraites par S1 (pas des chapitres détectés)',
  blocks:'Repères par blocs extraits par S1 (pas des chapitres détectés)',
  unavailable:'Aucun repère exploitable',
};
const errorText=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer le parcours du livre.';

export function BookStudyPlan({sourceId,prepared,onBlock}:{sourceId:string;prepared:PreparedDocument;onBlock:(blockId:string)=>void}){
  const [open,setOpen]=useState(false),[reload,retry]=useState(0),[book,setBook]=useState<Book|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const request=useRef<AbortController|null>(null);
  const title=useId(),path='/api/sources/'+encodeURIComponent(sourceId)+'/book-study';
  useEffect(()=>{
    request.current?.abort();request.current=null;setBusy(false);
    if(!open)return;
    const c=new AbortController();setBook(null);setError('');setNotice('');
    void domainRequest<{book:Book}>(path,c.signal).then(result=>{
      if(!c.signal.aborted&&result.book.sourceId===sourceId)setBook(result.book);
    }).catch(cause=>{if(!c.signal.aborted)setError(errorText(cause));});
    return ()=>c.abort();
  },[open,path,sourceId,prepared,reload]);
  useEffect(()=>()=>request.current?.abort(),[]);
  function mark(part:Part,completed:boolean){
    if(!book||request.current||error)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setNotice('');
    void domainRequest<{book:Book}>(path,c.signal,'PATCH',{preparedVersion:book.preparedVersion,
      expectedRevision:book.revision,partId:part.id,completed}).then(result=>{
      if(!c.signal.aborted&&result.book.sourceId===sourceId){setBook(result.book);setNotice('Progression du livre enregistrée.');}
    }).catch(cause=>{if(!c.signal.aborted)setError(errorText(cause));})
      .finally(()=>{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}});
  }
  return <details className="document-outline book-study" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Étudier comme un livre</summary>
    {open&&<section aria-labelledby={title} aria-busy={busy}>
      <h3 id={title}>Parcours du livre</h3>
      {error&&<div role="alert"><p>{error}</p><button type="button" disabled={busy} onClick={()=>retry(value=>value+1)}>Recharger les repères</button></div>}
      {!book&&!error&&<p role="status">Chargement des repères…</p>}
      {book&&<>
        <p><strong>{book.title}</strong> · {label[book.mode]}.</p>
        <p>Les passages marqués comme étudiés restent liés à cette préparation du document. Aucun cours n’est modifié.</p>
        {book.partial&&<p>La préparation est partielle : certains passages peuvent manquer.</p>}
        {book.truncated&&<p>Seuls les premiers repères sont proposés dans ce parcours.</p>}
        {book.parts.length>0?<><p role="status">{book.completedIds.length}/{book.parts.length} repères étudiés.</p>
          <ol className="outline">{book.parts.map(part=><li key={part.id} className="book-study-row">
            <label><input type="checkbox" checked={book.completedIds.includes(part.id)} disabled={busy||!!error}
              onChange={event=>mark(part,event.currentTarget.checked)}/> {part.title}</label>
            {part.page!==undefined?<a className="reference" href={sourceOriginal(sourceId,part.page)} target="_blank" rel="noopener noreferrer">Page {part.page}</a>:
              part.blockId&&<button type="button" className="reference" onClick={()=>onBlock(part.blockId!)}>Consulter le bloc</button>}
          </li>)}</ol></>:
          <p>Tu peux consulter le document original ou relancer sa préparation.</p>}
        {(busy||notice)&&<p role="status">{busy?'Enregistrement de la progression…':notice}</p>}
      </>}
    </section>}
  </details>;
}
