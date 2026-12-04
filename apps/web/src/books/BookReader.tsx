import {useEffect,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {sourceOriginal,type Source} from '../api';
import {SummaryPanel} from '../summaries/SummaryPanel';
import {BookNotionForm,type BookNotionDraft} from './BookNotionForm';
import {ManualStudyPanel} from './ManualStudyPanel';
import {BookCriticalNotes} from './BookCriticalNotes';
import './book-reader.css';

export const bookReaderRoute='/sources/$sourceId/book' as const;
export type BookSelection={context?:string;segment?:string};
export function readBookSearch(raw:Record<string,unknown>):BookSelection{
  return {context:typeof raw.context==='string'&&raw.context.trim().length<=2000?raw.context.trim()||undefined:undefined,
    segment:typeof raw.segment==='string'&&raw.segment.length<=160?raw.segment||undefined:undefined};
}
export function isBookKind(kind:Source['kind']){return kind==='pdf'||kind===undefined;}
type Segment={id:string;kind:'part'|'chapter'|'section'|'appendix'|'page';title?:string;level?:number;page?:number;completed:boolean};
type Passage=Segment&{text:string;truncated:boolean};
type Book={sourceId:string;filename:string;context?:string|null;version:string;status:'ready'|'partial'|'empty';structure:'s1'|'pages'|'none';
  segments:Segment[];warnings:{code:string;message:string;sourceRef?:{page?:number}}[];progress:{completed:number;total:number}};
type Load<T>={kind:'loading'}|{kind:'ready';value:T}|{kind:'error';message:string};
const pageNumber=(page:unknown):page is number=>typeof page==='number'&&Number.isSafeInteger(page)&&page>0;
const sourceLabel=(segment:Segment)=>segment.title?.trim()||(pageNumber(segment.page)?'Page '+segment.page:'Passage sans titre');
const segmentKind={part:'Partie',chapter:'Chapitre',section:'Section',appendix:'Annexe',page:'Page'};
const errors:Record<string,string>={
  BOOK_SEGMENT_NOT_FOUND:'Ce passage n’est plus disponible dans la structure actuelle.',
  BOOK_PDF_REQUIRED:'La lecture complète du livre est disponible pour les PDF.',
  BOOK_PROGRESS_UNREADABLE:'La progression de lecture locale ne peut pas être lue. Le PDF original reste accessible sur sa fiche.',
  SOURCE_NOT_FOUND:'Cette source n’est plus disponible.',
  STALE_BOOK_VERSION:'La structure a changé. Vérifie le passage avant de modifier sa progression.',
};
class BookError extends Error{constructor(public readonly code:string){super(errors[code]??'La lecture est momentanément indisponible.');}}
async function read<T>(path:string,signal:AbortSignal,body?:unknown):Promise<T>{
  const response=await fetch(path,{signal,credentials:'same-origin',cache:'no-store',headers:{
    Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'}),
  },...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw new BookError(data?.error?.code??'UNAVAILABLE');
  return data as T;
}
function message(error:unknown){return error instanceof BookError?error.message:'La lecture est momentanément indisponible.';}
function Notice({text,retry}:{text:string;retry?:()=>void}){
  return <div className="notice notice-error" role="alert"><p>{text}</p>{retry&&<button className="secondary" type="button" onClick={retry}>Réessayer</button>}</div>;
}
function PDFLink({sourceId,page}:{sourceId:string;page?:number}){
  return <a className="reference" href={sourceOriginal(sourceId,page)} target="_blank" rel="noopener noreferrer">{pageNumber(page)?'Page '+page+' du PDF original':'Consulter le PDF original'}</a>;
}

export function BookReader({sourceId,selection}:{sourceId:string;selection:BookSelection}){
  const [book,setBook]=useState<Load<Book>>({kind:'loading'}),[attempt,refresh]=useState(0);
  const [passage,setPassage]=useState<Load<{segment:Passage;version:string}>>({kind:'loading'}),[passageAttempt,retryPassage]=useState(0);
  const [saving,setSaving]=useState(false),[failure,setFailure]=useState(''),[feedback,setFeedback]=useState('');
  const notionDrafts=useRef(new Map<string,BookNotionDraft>());
  const staleDraft=useRef<{sourceId:string;segmentId:string;draft:BookNotionDraft}|null>(null);
  const refreshedVersion=useRef<string|null>(null);
  const pendingWrite=useRef<AbortController|null>(null);
  const endpoint='/api/sources/'+encodeURIComponent(sourceId)+'/book';
  const context=selection.context;
  useEffect(()=>()=>{pendingWrite.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setBook({kind:'loading'});
    read<{book:Book}>(endpoint,controller.signal).then(({book:next})=>{
      if(controller.signal.aborted)return;
      if(context&&next.context!==context)throw new BookError('SOURCE_NOT_FOUND');
      setBook({kind:'ready',value:next});
    }).catch(error=>{if(!controller.signal.aborted)setBook({kind:'error',message:message(error)});});
    return ()=>controller.abort();
  },[endpoint,context,attempt]);
  const model=book.kind==='ready'?book.value:null;
  const active=model?.segments.find(item=>item.id===selection.segment)??model?.segments[0];
  const version=model?.version,activeId=active?.id;
  const draftKey=JSON.stringify([sourceId,activeId]);
  const recovery=staleDraft.current;
  const unavailableDraft=model&&recovery?.sourceId===sourceId
    &&(!model.segments.some(segment=>segment.id===recovery.segmentId)
      ||(activeId===recovery.segmentId&&passage.kind==='ready'&&passage.value.version===version&&!passage.value.segment.text.trim()))
    ?recovery.draft:null;
  useEffect(()=>{
    setPassage({kind:'loading'});
    if(!activeId||!version)return;
    const controller=new AbortController();
    read<{segment:Passage;version:string}>(endpoint+'/segments/'+encodeURIComponent(activeId),controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      if(result.version!==version){
        if(refreshedVersion.current!==version){
          refreshedVersion.current=version;
          setFailure(errors.STALE_BOOK_VERSION!);
          refresh(value=>value+1);
          return;
        }
        throw new BookError('STALE_BOOK_VERSION');
      }
      refreshedVersion.current=null;
      setPassage({kind:'ready',value:result});
    }).catch(error=>{if(!controller.signal.aborted)setPassage({kind:'error',message:message(error)});});
    return ()=>controller.abort();
  },[endpoint,activeId,version,passageAttempt]);

  async function mark(segment:Segment){
    if(!model||pendingWrite.current)return;
    const controller=new AbortController();pendingWrite.current=controller;
    setSaving(true);setFailure('');setFeedback('');
    try{
      const payload=await read<{book:Book}>(endpoint+'/progress',controller.signal,{version:model.version,segmentId:segment.id,completed:!segment.completed});
      if(!controller.signal.aborted){setBook({kind:'ready',value:payload.book});setFeedback(segment.completed?'Marque de lecture retirée.':'Passage marqué comme lu.');}
    }catch(error){
      if(controller.signal.aborted)return;
      setFailure(message(error));
      if(error instanceof BookError&&error.code==='STALE_BOOK_VERSION')refresh(value=>value+1);
    }finally{
      if(pendingWrite.current===controller)pendingWrite.current=null;
      if(!controller.signal.aborted)setSaving(false);
    }
  }

  return <article className="panel reader book-reader" aria-labelledby="book-reader-title">
    <div className="reader-actions"><Link className="text-button" to="/sources/$sourceId" params={{sourceId}} search={{context}}>Retour à la fiche source</Link></div>
    <p className="section-kicker">Livre source · Lecture complète</p>
    <h1 id="book-reader-title">{model?.filename||'Lecture complète du livre'}</h1>
    {book.kind==='loading'&&<p role="status">Chargement du livre…</p>}
    {book.kind==='error'&&<Notice text={book.message} retry={()=>refresh(value=>value+1)}/>}
    {failure&&<Notice text={failure}/>}
    {model&&<>
      <PDFLink sourceId={sourceId}/>
      <section className="book-progress" aria-label="Progression de la lecture complète">
        <p><strong>{model.progress.completed} / {model.progress.total}</strong> passages marqués comme lus</p>
        {model.progress.total>0&&<progress aria-label="Progression de la lecture complète" value={model.progress.completed} max={model.progress.total}/>}
        <p className="assist-note">Seules les validations manuelles sont comptées. L’apprentissage ciblé n’est pas disponible automatiquement. La sélection d’étude manuelle ne partage pas cette progression.</p>
      </section>
    </>}
    <ManualStudyPanel key={'manual-study:'+sourceId} sourceId={sourceId} version={version} context={context}
      segments={model?.segments.map(segment=>({id:segment.id,label:sourceLabel(segment),page:segment.kind==='page'?undefined:segment.page}))??[]}
      refreshBook={()=>refresh(value=>value+1)}/>
    {model&&<>
      {feedback&&<p className="assist-note" role="status">{feedback}</p>}
      {model.status==='partial'&&<p className="notice notice-warning">La préparation comporte des limites. Consulte le PDF original pour les passages non couverts.</p>}
      {!!model.warnings.length&&<details className="book-warnings"><summary>Limites signalées par S1</summary>
        <ul>{model.warnings.map((warning,index)=><li key={warning.code+'-'+index}>{warning.message}{pageNumber(warning.sourceRef?.page)&&<> · <PDFLink sourceId={sourceId} page={warning.sourceRef.page}/></>}</li>)}</ul>
      </details>}
      <h2>Structure du livre</h2>
      {model.structure==='s1'&&<p className="assist-note">Ordre et titres issus de la préparation S1 du document.</p>}
      {model.structure==='pages'&&<p className="notice">La structure détectée par S1 est trop faible. Knowledge propose un découpage par pages référencées dans le PDF, sans inventer de chapitres.</p>}
      {model.structure==='none'&&<p className="notice">S1 n’a fourni ni structure exploitable ni page référencée. Le PDF original reste consultable.</p>}
      {selection.segment!==undefined&&selection.segment!==activeId&&<p role="status">Le passage demandé n’est plus disponible. Le premier passage est affiché s’il existe.</p>}
      {unavailableDraft&&<section className="book-notion-form" aria-label="Brouillon du passage indisponible">
        <p>Le passage d’origine n’est plus disponible. Voici le brouillon pour le copier ; il ne sera pas associé automatiquement à un autre passage.</p>
        <p>Nom : {unavailableDraft.name}</p>
        {unavailableDraft.definition&&<p>Définition : {unavailableDraft.definition}</p>}
      </section>}
      {active&&<div className="book-layout">
        <nav aria-label="Passages dans l’ordre du livre">
          <ol className="book-segments">{model.segments.map(item=><li key={item.id} style={{paddingInlineStart:Math.min(Math.max((item.level??1)-1,0),4)*.65+'rem'}}>
            <Link to={bookReaderRoute} params={{sourceId}} search={{context,segment:item.id}} aria-current={item.id===activeId?'step':undefined}>
              <span>{sourceLabel(item)}</span><small>{segmentKind[item.kind]}{pageNumber(item.page)&&item.kind!=='page'?' · p. '+item.page:''}{item.completed?' · Lu':''}</small>
            </Link>
          </li>)}</ol>
        </nav>
        <section className="book-passage" aria-labelledby="book-passage-title">
          <h2 id="book-passage-title">{sourceLabel(active)}</h2>
          {pageNumber(active.page)&&<PDFLink sourceId={sourceId} page={active.page}/>}
          {passage.kind==='loading'&&<p role="status">Chargement du passage…</p>}
          {passage.kind==='error'&&<Notice text={passage.message} retry={()=>retryPassage(value=>value+1)}/>}
          {passage.kind==='ready'&&passage.value.segment.id===activeId&&passage.value.version===version&&<>
            {passage.value.segment.text.trim()?<div id="book-passage-text" tabIndex={-1} className="extracted" aria-label="Texte du passage">{passage.value.segment.text}</div>
              :<p className="notice">Aucun texte lisible n’a été préparé pour ce passage. Consulte le PDF original.</p>}
            {passage.value.segment.truncated&&<p role="status" className="assist-note">L’extrait affiché est tronqué. Consulte le PDF pour lire la suite.</p>}
            {version&&passage.value.segment.text.trim()&&(!selection.segment||selection.segment===active.id)&&
              <PassageSummary key={'summary:'+JSON.stringify([sourceId,active.id,version])} sourceId={sourceId}
                segmentId={active.id} label={sourceLabel(active)} version={version} reloadBook={()=>refresh(value=>value+1)}/>}
            {version&&passage.value.segment.text.trim()&&(!selection.segment||selection.segment===active.id)&&
              <BookNotionForm key={'notion:'+JSON.stringify([sourceId,active.id,version])} sourceId={sourceId}
                segmentId={active.id} label={sourceLabel(active)} version={version} initial={notionDrafts.current.get(draftKey)}
                refreshBook={()=>refresh(value=>value+1)} onDraft={draft=>{
                  const drafts=notionDrafts.current;
                  drafts.delete(draftKey);
                  if(draft){
                    drafts.set(draftKey,draft);
                    if(draft.reviewVersion)staleDraft.current={sourceId,segmentId:active.id,draft};
                  }else if(staleDraft.current?.sourceId===sourceId&&staleDraft.current.segmentId===active.id)staleDraft.current=null;
                  if(drafts.size>20){const oldest=drafts.keys().next().value;if(oldest)drafts.delete(oldest);}
                }}/>}
            {version&&passage.value.segment.text.trim()&&(!selection.segment||selection.segment===active.id)&&
              <BookCriticalNotes key={'critical:'+JSON.stringify([sourceId,active.id,version])} sourceId={sourceId}
                segmentId={active.id} label={sourceLabel(active)} version={version} reloadBook={()=>refresh(value=>value+1)}/>}
            <button type="button" className="secondary" disabled={saving} onClick={()=>void mark(active)}>
              {active.completed?'Retirer la marque de lecture':'Marquer ce passage comme lu'}
            </button>
          </>}
          <div className="reader-actions">{[-1,1].map(offset=>{
            const item=model.segments[model.segments.findIndex(row=>row.id===activeId)+offset];
            return item&&<Link className="text-button" key={offset} to={bookReaderRoute} params={{sourceId}} search={{context,segment:item.id}}>
              {offset<0?'Passage précédent':'Passage suivant'}
            </Link>;
          })}</div>
        </section>
      </div>}
    </>}
  </article>;
}


function PassageSummary({sourceId,segmentId,label,version,reloadBook}:{
  sourceId:string;segmentId:string;label:string;version:string;reloadBook:()=>void;
}){
  const [open,setOpen]=useState(false);
  return <details className="book-summary" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Résumé S2 du passage</summary>
    {open&&<SummaryPanel sourceId={sourceId} preparation={version} segment={{id:segmentId,version,label,reloadBook}}/>}
  </details>;
}
