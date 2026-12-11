import {Reveal} from '../ui/Workshop';
import {useEffect,useId,useRef,useState} from 'react';
import {DomainApiError,domainRequest} from './domain-model';

type Scope={domainId:string;courseId:string;sectionId?:string;notionId?:string};
type SavedNote={text:string;revision:number;updatedAt:string|null};
const limit=20_000;
const errorText=(error:unknown)=>error instanceof Error?error.message:'Impossible d’enregistrer la note pour le moment.';

function NoteEditor({path,title}:{path:string;title:string}){
  const key='knowledge:learning-note:'+path,id=useId();
  const controller=useRef(new AbortController());
  const [base,setBase]=useState<SavedNote|null>(null),[draft,setDraft]=useState('');
  const [busy,setBusy]=useState(true),[error,setError]=useState(''),[held,setHeld]=useState(false);
  const [conflict,setConflict]=useState<SavedNote|null>(null),[isConflict,setIsConflict]=useState(false);
  const latest=useRef('');
  const valid=draft.length<=limit&&!/[\uD800-\uDFFF]/u.test(draft)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(draft);
  const writeLocal=(text:string|null)=>{
    try{if(text===null)sessionStorage.removeItem(key);else sessionStorage.setItem(key,text);}
    catch{/* The current draft remains editable if local storage is unavailable. */}
  };
  function load(signal:AbortSignal){
    setBusy(true);setError('');
    void domainRequest<{note:SavedNote}>(path,signal).then(({note})=>{
      if(signal.aborted)return;
      let local:string|null=null;
      try{local=sessionStorage.getItem(key);}catch{/* Browser storage can be unavailable. */}
      setBase(note);const value=local??note.text;latest.current=value;setDraft(value);
      setHeld(value!==note.text);
      if(value===note.text)writeLocal(null);
    }).catch(cause=>{if(!signal.aborted)setError(errorText(cause));})
      .finally(()=>{if(!signal.aborted)setBusy(false);});
  }
  useEffect(()=>{
    const c=new AbortController();controller.current=c;load(c.signal);
    return ()=>c.abort();
  },[path]);

  useEffect(()=>{
    if(!base||busy||held||!valid||draft===base.text)return;
    const timeout=setTimeout(()=>{
      const {signal}=controller.current;
      setBusy(true);
      void domainRequest<{note:SavedNote}>(path,signal,'PATCH',{text:draft,expectedRevision:base.revision})
        .then(({note})=>{
          if(signal.aborted)return;
          setBase(note);setError('');
          if(latest.current===note.text)writeLocal(null);
          else writeLocal(latest.current);
        }).catch(async cause=>{
          if(signal.aborted)return;
          setError(errorText(cause));setHeld(true);
          if(cause instanceof DomainApiError&&cause.code==='LEARNING_NOTE_CHANGED'){
            setIsConflict(true);
            try{
              const {note}=await domainRequest<{note:SavedNote}>(path,signal);
              if(!signal.aborted)setConflict(note);
            }catch{/* Explicit refresh is available below. */}
          }
        }).finally(()=>{if(!signal.aborted)setBusy(false);});
    },450);
    return ()=>clearTimeout(timeout);
  },[path,base,busy,held,draft,valid]);

  async function refreshConflict(){
    setBusy(true);
    const {signal}=controller.current;
    try{
      const {note}=await domainRequest<{note:SavedNote}>(path,signal);
      if(!signal.aborted)setConflict(note);
    }catch(cause){if(!signal.aborted)setError(errorText(cause));}
    finally{if(!signal.aborted)setBusy(false);}
  }
  function choose(note:SavedNote,keepDraft:boolean){
    setBase(note);setError('');setConflict(null);setIsConflict(false);setHeld(false);
    if(!keepDraft){latest.current=note.text;setDraft(note.text);writeLocal(null);}
    else if(latest.current===note.text)writeLocal(null);
  }

  return <div className="learning-note-editor">
    <p>Cette note personnelle est rattachée à « {title} ». Elle ne modifie pas le contenu du cours.</p>
    {!base?<>{busy?<p role="status">Chargement de la note…</p>:
      <><p role="alert">{error}</p><button type="button" onClick={()=>load(controller.current.signal)}>Réessayer</button></>}</>:
      <>
        <label htmlFor={id}>Texte de la note</label>
        <textarea id={id} rows={5} value={draft} aria-describedby={id+'-status'} onChange={event=>{
          const value=event.currentTarget.value;latest.current=value;setDraft(value);
          writeLocal(!busy&&!held&&value===base.text?null:value);
        }}/>
        <p id={id+'-status'} role="status">{!valid?'Texte invalide ou trop long (20 000 caractères maximum). Rien n’a été tronqué.':
          busy?'Enregistrement…':held?'Brouillon non enregistré.':draft!==base.text?'En attente d’enregistrement…':
          base.updatedAt?'Note enregistrée.':'Aucune note enregistrée.'}</p>
        {error&&<p role="alert">{error}</p>}
        {isConflict?conflict?<div>
          <p>Version enregistrée ailleurs :</p><pre className="learning-note-comparison">{conflict.text||'Note vide'}</pre>
          <button type="button" disabled={busy} onClick={()=>choose(conflict,false)}>Reprendre la version enregistrée</button>{' '}
          <button type="button" disabled={busy||!valid} onClick={()=>choose(conflict,true)}>Enregistrer ma version</button>
        </div>:<button type="button" disabled={busy} onClick={()=>void refreshConflict()}>Afficher la version enregistrée</button>:
        held&&<div>
          <details><summary>Comparer avec la version enregistrée</summary><pre className="learning-note-comparison">{base.text||'Note vide'}</pre></details>
          <button type="button" disabled={busy||!valid} onClick={()=>{setHeld(false);setError('');}}>Enregistrer mon brouillon</button>{' '}
          <button type="button" disabled={busy} onClick={()=>choose(base,false)}>Abandonner mon brouillon</button>
        </div>}
      </>}
  </div>;
}

export function LearningNotePanel({scope,title,label,inline=false}:{scope:Scope;title:string;label:string;inline?:boolean}){
  const {domainId,courseId,sectionId,notionId}=scope;
  const path='/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+
    (sectionId?'/sections/'+encodeURIComponent(sectionId):'')+(notionId?'/notions/'+encodeURIComponent(notionId):'')+'/learning-note';
  return <NoteDisclosure key={path} path={path} title={title} label={label} inline={inline}/>;
}

function NoteDisclosure({path,title,label,inline}:{path:string;title:string;label:string;inline:boolean}){
  const [opened,setOpened]=useState(inline);
  return <Reveal inline={inline} className="learning-note" summary={label} onOpen={open=>{if(open)setOpened(true);}}>
    {opened&&<NoteEditor path={path} title={title}/>}
  </Reveal>;
}
