import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import {sourceOriginal} from '../api';
import './book-critical-notes.css';

const types={old_practice:'Pratique ancienne',potentially_outdated:'Potentiellement obsolète',
  contradiction:'Contradiction',nuance:'Nuance',modern_alternative:'Alternative moderne'} as const;
type NoteType=keyof typeof types;
type Note={id:string;type:NoteType;justification:string;createdAt:string};
type Notes={annotations:Note[];olderVersionCount:number};
type HistoricalNote=Note&{origin:{version:string;segmentId:string;label:string;page?:number}};
type Props={sourceId:string;segmentId:string;version:string;label:string;reloadBook:()=>void};
const maximum=4000;
const dateFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});

export function BookCriticalNotes(props:Props){
  const [opened,setOpened]=useState(false);
  return <details className="book-critical-notes" onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
    <summary>Ouvrir les notes critiques du passage</summary>
    {opened&&<ScopedNotes {...props}/>}
  </details>;
}

function ScopedNotes({sourceId,segmentId,version,label,reloadBook}:Props){
  const id=useId();
  const path='/api/sources/'+encodeURIComponent(sourceId)+'/book/segments/'+encodeURIComponent(segmentId)
    +'/critical-annotations?'+new URLSearchParams({version});
  const [notes,setNotes]=useState<Notes|null>(null),[retry,setRetry]=useState(0);
  const [type,setType]=useState<NoteType|''>(''),[justification,setJustification]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [stale,setStale]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const unavailable=(cause:unknown)=>cause instanceof DomainApiError&&
    ['STALE_BOOK_VERSION','BOOK_SEGMENT_NOT_FOUND','BOOK_SEGMENT_NOT_READY','SOURCE_NOT_FOUND'].includes(cause.code);
  function invalidate(){
    setStale(true);setNotes(null);
    setError('Ce passage ou sa préparation n’est plus disponible. Recharge le livre pour vérifier son état actuel.');
  }
  useEffect(()=>()=>{pending.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setNotes(null);setError('');setStale(false);
    void domainRequest<Notes>(path,controller.signal).then(result=>{
      if(!controller.signal.aborted)setNotes(result);
    }).catch(cause=>{
      if(controller.signal.aborted)return;
      if(unavailable(cause))invalidate();
      else setError('Impossible de charger les notes critiques.');
    });
    return ()=>controller.abort();
  },[path,retry]);

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const text=justification.trim();
    if(stale||!notes||!type||!text||text.length>maximum||pending.current)return;
    const controller=new AbortController();pending.current=controller;setBusy(true);setError('');setNotice('');
    try{
      const payload=await domainRequest<{annotation:Note}>(path,controller.signal,'POST',{type,justification:text});
      if(!controller.signal.aborted){
        const alreadyListed=notes.annotations.some(annotation=>annotation.id===payload.annotation.id);
        setNotes(current=>current&&(current.annotations.some(annotation=>annotation.id===payload.annotation.id)
          ?current:{...current,annotations:[payload.annotation,...current.annotations]}));
        setType('');setJustification('');
        setNotice(alreadyListed?'Cette note critique figure déjà dans ce passage.':'Note critique ajoutée à ce passage.');
      }
    }catch(cause){
      if(controller.signal.aborted)return;
      if(unavailable(cause))invalidate();
      else setError('Impossible de confirmer l’enregistrement de cette note. Ton texte est conservé. Vérifie la liste avant de réessayer.');
    }finally{
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <section aria-labelledby={id+'heading'} aria-busy={busy}>
    <h3 id={id+'heading'}>Notes critiques du passage</h3>
    <p>Pour « {label} ». Ces remarques manuelles invitent à vérifier le passage ; elles ne sont ni détectées automatiquement ni validées par Knowledge.</p>
    {!notes&&!error&&<p role="status">Chargement des notes critiques…</p>}
    {error&&<p className="notice notice-error" role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {error&&!stale&&<button type="button" className="secondary" onClick={()=>setRetry(n=>n+1)}>Recharger les notes</button>}
    {stale&&<>
      {justification&&<>
        <p>Ce brouillon reste lié à l’ancienne préparation. Copie son texte avant de recharger ; il ne sera pas associé à un autre passage.</p>
        <label htmlFor={id+'old'}>Justification du brouillon</label>
        <textarea id={id+'old'} readOnly value={justification} rows={3}/>
      </>}
      <button type="button" className="secondary" onClick={reloadBook}>Recharger le livre</button>
    </>}
    {notes&&<>
      {notes.olderVersionCount>0&&<BookCriticalHistory sourceId={sourceId} version={version} count={notes.olderVersionCount} reloadBook={reloadBook}/>}
      {notes.annotations.length===0?<p>Aucune note critique pour ce passage dans cette préparation.</p>:
        <ul aria-label="Notes de ce passage">{notes.annotations.map(note=><li key={note.id}>
          <p><strong>{types[note.type]}</strong> <NoteTime value={note.createdAt}/></p>
          <p className="book-critical-reason">{note.justification}</p>
        </li>)}</ul>}
      <form aria-label="Nouvelle note critique du passage" onSubmit={event=>void submit(event)}>
        <label htmlFor={id+'type'}>Type de note critique</label>
        <select id={id+'type'} required disabled={busy} value={type} onChange={event=>setType(event.currentTarget.value as NoteType|'')}>
          <option value="">Choisir un type</option>
          {Object.entries(types).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
        <label htmlFor={id+'justification'}>Justification</label>
        <textarea id={id+'justification'} aria-describedby={id+'help'} required maxLength={maximum} rows={3}
          disabled={busy} value={justification} onChange={event=>setJustification(event.currentTarget.value)}/>
        <p id={id+'help'}>Explique ce qui mérite une vérification. Tu peux indiquer une référence dans le texte.</p>
        <button type="submit" className="secondary" disabled={busy||!type||!justification.trim()}>
          {busy?'Enregistrement…':'Ajouter la note critique'}
        </button>
      </form>
    </>}
  </section>;
}

function NoteTime({value}:{value:string}){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?null:<time dateTime={value}>{dateFormat.format(date)}</time>;
}


function BookCriticalHistory({sourceId,version,count,reloadBook}:{sourceId:string;version:string;count:number;reloadBook:()=>void}){
  const [open,setOpen]=useState(false);
  return <details className="book-critical-history" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Afficher les notes des préparations précédentes ({count})</summary>
    {open&&<HistoryResults sourceId={sourceId} version={version} reloadBook={reloadBook}/>}
  </details>;
}

function HistoryResults({sourceId,version,reloadBook}:{sourceId:string;version:string;reloadBook:()=>void}){
  const heading=useId();
  const [result,setResult]=useState<{annotations:HistoricalNote[]}|null>(null),[error,setError]=useState<'stale'|'failed'|null>(null);
  const [attempt,retry]=useState(0);
  const endpoint='/api/sources/'+encodeURIComponent(sourceId)+'/book/critical-annotation-history?'+new URLSearchParams({version});
  useEffect(()=>{
    const request=new AbortController();
    setResult(null);setError(null);
    void domainRequest<{annotations:HistoricalNote[]}>(endpoint,request.signal).then(data=>{
      if(!request.signal.aborted)setResult(data);
    }).catch(cause=>{
      if(!request.signal.aborted)setError(cause instanceof DomainApiError&&['STALE_BOOK_VERSION','SOURCE_NOT_FOUND'].includes(cause.code)?'stale':'failed');
    });
    return ()=>request.abort();
  },[endpoint,attempt]);

  return <section aria-labelledby={heading}>
    <h4 id={heading}>Notes des préparations précédentes</h4>
    <p>Archives de ce livre : ces notes gardent leur repère d’origine et ne sont pas rattachées aux passages actuels.</p>
    {!result&&!error&&<p role="status">Chargement des notes archivées…</p>}
    {error==='stale'&&<><p role="alert">La préparation affichée n’est plus disponible. Recharge le livre pour vérifier l’historique actuel.</p>
      <button type="button" className="secondary" onClick={reloadBook}>Recharger le livre</button></>}
    {error==='failed'&&<><p role="alert">Impossible de charger les notes archivées.</p>
      <button type="button" className="secondary" onClick={()=>retry(n=>n+1)}>Réessayer</button></>}
    {result&&(result.annotations.length===0
      ?<p>Aucune note conservée sur une préparation précédente de ce livre.</p>
      :<ul aria-label="Notes archivées">{result.annotations.map(note=>{
        const page=typeof note.origin.page==='number'&&Number.isSafeInteger(note.origin.page)&&note.origin.page>0?note.origin.page:undefined;
        return <li key={note.id}>
          <p><strong>{types[note.type]}</strong> <NoteTime value={note.createdAt}/></p>
          <p className="book-critical-reason">{note.justification}</p>
          <p>Ancien repère : {note.origin.label}</p>
          <p>Préparation : <code title={note.origin.version}>{note.origin.version.slice(0,8)}</code></p>
          <a href={sourceOriginal(sourceId,page)} target="_blank" rel="noopener noreferrer">
            {page?'Page '+page+' du PDF original':'Consulter le PDF original'}
          </a>
        </li>;
      })}</ul>)}
  </section>;
}
