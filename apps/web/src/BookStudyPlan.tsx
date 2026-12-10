import {useEffect,useId,useRef,useState} from 'react';
import {sourceOriginal,type PreparedDocument} from './api';
import {domainRequest} from './domains/domain-model';
import {BookCoursePlan} from './BookCoursePlan';
import {BookKnownNotions} from './BookKnownNotions';
import {BookPartQuestions} from './domains/ChapterBoss';
import {ConceptPanel,SummaryPanel} from './semantic/SemanticPanels';

type Part={id:string;title:string;page?:number;blockId?:string};
type Book={sourceId:string;preparedVersion:string;title:string;partial:boolean;mode:'chapters'|'sections'|'pages'|'blocks'|'unavailable';
  parts:Part[];truncated:boolean;revision:number;completedIds:string[];resumePartId:string|null;selection:string[]|null};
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
  const [editingSelection,setEditingSelection]=useState(false),[selectionDraft,setSelectionDraft]=useState<string[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  // E11-US04 and E11-US06: one chapter at a time shows its summary and its candidate notions.
  const [analysedPart,setAnalysedPart]=useState<string|null>(null);
  const request=useRef<AbortController|null>(null);
  const title=useId(),path='/api/sources/'+encodeURIComponent(sourceId)+'/book-study';
  useEffect(()=>{
    request.current?.abort();request.current=null;setBusy(false);
    if(!open)return;
    const c=new AbortController();setBook(null);setError('');setNotice('');setEditingSelection(false);setAnalysedPart(null);
    void domainRequest<{book:Book}>(path,c.signal).then(result=>{
      if(!c.signal.aborted&&result.book.sourceId===sourceId)setBook(result.book);
    }).catch(cause=>{if(!c.signal.aborted)setError(errorText(cause));});
    return ()=>c.abort();
  },[open,path,sourceId,prepared,reload]);
  useEffect(()=>()=>request.current?.abort(),[]);
  function change(update:{partId:string;completed:boolean}|{partId:string;bookmark:boolean}|{selection:string[]|null}){
    if(!book||request.current||error)return;
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setNotice('');
    void domainRequest<{book:Book}>(path,c.signal,'PATCH',{preparedVersion:book.preparedVersion,
      expectedRevision:book.revision,...update}).then(result=>{
      if(!c.signal.aborted&&result.book.sourceId===sourceId){
        setBook(result.book);
        if('selection' in update){setEditingSelection(false);setNotice('Sélection enregistrée.');}
        else setNotice('bookmark' in update?(update.bookmark?'Point de reprise enregistré.':'Point de reprise effacé.'):'Progression du livre enregistrée.');
      }
    }).catch(cause=>{if(!c.signal.aborted)setError(errorText(cause));})
      .finally(()=>{if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}});
  }
  const resumePart=book?.parts.find(part=>part.id===book.resumePartId);
  const visible=book?.parts.filter(part=>!book.selection||book.selection.includes(part.id))??[];
  function openPart(part:Part,bookmarked=false){
    return part.page!==undefined?<a className="reference" href={sourceOriginal(sourceId,part.page)} target="_blank" rel="noopener noreferrer">
      {bookmarked?'Reprendre à la page '+part.page:'Page '+part.page}</a>:
      part.blockId&&<button type="button" className="reference" onClick={()=>onBlock(part.blockId!)}>
        {bookmarked?'Reprendre à ce bloc':'Consulter le bloc'}</button>;
  }
  return <details className="document-outline book-study" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Étudier comme un livre</summary>
    {open&&<section aria-labelledby={title} aria-busy={busy}>
      <h3 id={title}>Parcours du livre</h3>
      {error&&<div role="alert"><p>{error}</p><button type="button" disabled={busy} onClick={()=>retry(value=>value+1)}>Recharger les repères</button></div>}
      {!book&&!error&&<p role="status">Chargement des repères…</p>}
      {book&&<>
        <p><strong>{book.title}</strong> · {label[book.mode]}.</p>
        <p>Les passages marqués comme étudiés restent liés à cette préparation du document. Les cocher ne modifie aucun cours.</p>
        <BookCoursePlan key={book.sourceId} sourceId={book.sourceId} bookTitle={book.title}/>
        {book.partial&&<p>La préparation est partielle : certains passages peuvent manquer.</p>}
        {book.truncated&&<p>Seuls les premiers repères sont proposés dans ce parcours.</p>}
        {book.parts.length>0?<><section className="book-resume" aria-labelledby={title+'-resume'}>
          <h4 id={title+'-resume'}>Point de reprise</h4>
          {resumePart?<div><p>{resumePart.title}</p>{openPart(resumePart,true)}{' '}
            <button type="button" disabled={busy||!!error} onClick={()=>change({partId:resumePart.id,bookmark:false})}>Effacer le point de reprise</button>
          </div>:<p>Aucun point de reprise. Tu peux en garder un dans la liste ci-dessous.</p>}
        </section>
        <h4>Passages étudiés</h4>
        <p role="status">{book.completedIds.length}/{book.parts.length} repères étudiés.</p>
        <button type="button" disabled={busy||!!error} onClick={()=>{
          setSelectionDraft(book.selection??book.parts.map(part=>part.id));setEditingSelection(true);
        }}>Choisir les passages à étudier</button>
        {book.selection&&<><p>Dans ta sélection : {visible.filter(part=>book.completedIds.includes(part.id)).length}/{visible.length} repères étudiés.</p>
          <button type="button" disabled={busy||!!error} onClick={()=>change({selection:null})}>Afficher de nouveau tous les passages</button></>}
        {editingSelection&&<fieldset className="book-targeted" disabled={busy||!!error}>
          <legend>Ma sélection pour l’étude ciblée</legend>
          <p>Tu choisis les passages à garder. Cette sélection ne mesure pas ta maîtrise et n’efface aucune progression.</p>
          {book.parts.map(part=><label key={part.id}><input type="checkbox" checked={selectionDraft.includes(part.id)}
            onChange={event=>{const checked=event.currentTarget.checked;setSelectionDraft(current=>checked?[...current,part.id]:current.filter(id=>id!==part.id));}}/>
            {' '}Inclure : {part.title}</label>)}
          <button type="button" onClick={()=>change({selection:selectionDraft})}>Enregistrer ma sélection</button>
          <button type="button" onClick={()=>setEditingSelection(false)}>Annuler la sélection</button>
        </fieldset>}
        {!visible.length&&<p>Aucun repère dans ta sélection.</p>}
          <ol className="outline">{visible.map(part=><li key={part.id} className="book-study-row">
            <label><input type="checkbox" checked={book.completedIds.includes(part.id)} disabled={busy||!!error}
              onChange={event=>change({partId:part.id,completed:event.currentTarget.checked})}/> {part.title}</label>
            {openPart(part)}
            {part.id!==book.resumePartId&&<button type="button" className="text-button" disabled={busy||!!error}
              aria-label={'Garder comme point de reprise : '+part.title} onClick={()=>change({partId:part.id,bookmark:true})}>Garder ce repère</button>}
            <button type="button" className="text-button" aria-expanded={analysedPart===part.id}
              aria-label={(analysedPart===part.id?'Masquer le résumé, les notions et les questions : ':'Résumé, notions et questions : ')+part.title}
              onClick={()=>setAnalysedPart(current=>current===part.id?null:part.id)}>{analysedPart===part.id?'Masquer le résumé, les notions et les questions':'Résumé, notions et questions du chapitre'}</button>
            {analysedPart===part.id&&<div className="book-part-analysis">
              <SummaryPanel key={'summary-'+book.preparedVersion+part.id} id={sourceId} prepared={prepared} part={{id:part.id,title:part.title}}/>
              <ConceptPanel key={'concepts-'+book.preparedVersion+part.id} source={{id:sourceId}} prepared={prepared} part={{id:part.id,title:part.title}}/>
              <BookKnownNotions key={'known-'+book.preparedVersion+part.id} sourceId={sourceId} part={{id:part.id,title:part.title}}/>
              <BookPartQuestions key={'questions-'+book.preparedVersion+part.id} sourceId={sourceId} part={{id:part.id,title:part.title}}/>
            </div>}
          </li>)}</ol></>:
          <p>Tu peux consulter le document original ou relancer sa préparation.</p>}
        {(busy||notice)&&<p role="status">{busy?'Enregistrement de la progression…':notice}</p>}
      </>}
    </section>}
  </details>;
}
