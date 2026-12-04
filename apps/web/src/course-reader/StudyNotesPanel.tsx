import {useEffect,useId,useMemo,useRef,useState,type FormEvent} from 'react';
import {DomainApiError} from '../domains/domain-model';
import {createStudyNote,listStudyNotes,noteMaxLength,saveStudyNote,studyNotesPath,targetLabels,type NoteMode,type StudyNote,type StudyTarget} from './study-notes-model';
import './study-notes.css';

const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les notes. Réessaie.';
const format=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const drafts=new Map<string,{text:string;revision:number}>();
function cacheDraft(key:string,value:{text:string;revision:number}|null){
  drafts.delete(key);
  if(value!==null)drafts.set(key,value);
  if(drafts.size>100){
    const first=drafts.keys().next().value;
    if(first!==undefined)drafts.delete(first);
  }
}
function NoteTime({value}:{value:string}){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?null:<time dateTime={value}>{format.format(date)}</time>;
}

function NoteEditor({initial,target,index}:{initial:StudyNote;target:StudyTarget;index:number}){
  const id=useId(),path=studyNotesPath(target,initial.id);
  const cached=drafts.get(path);
  const staleDraft=!!cached&&cached.revision!==initial.revision&&cached.text!==initial.text;
  const [saved,setSaved]=useState(initial),[draft,setDraft]=useState(()=>cached?.text??initial.text);
  const [phase,setPhase]=useState<'ready'|'saving'|'failure'|'conflict'>(()=>staleDraft?'conflict':'ready');
  const [error,setError]=useState(()=>staleDraft?'Cette note a été modifiée ailleurs depuis le brouillon. Rien n’a été écrasé.':'');
  const [remote,setRemote]=useState<StudyNote|null>(()=>staleDraft?initial:null),[checking,setChecking]=useState(false);
  const draftRef=useRef(draft),active=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const invalid=draft.length>noteMaxLength,dirty=draft!==saved.text;
  const trigger=useRef<()=>void>(()=>{});
  useEffect(()=>()=>{active.current?.abort();lookup.current?.abort();},[]);
  trigger.current=()=>{
    if(active.current||invalid||!dirty||phase==='conflict')return;
    const c=new AbortController();active.current=c;setError('');setPhase('saving');
    const sent=draft;
    void saveStudyNote(target,saved,sent,c.signal)
      .then(updated=>{
        if(c.signal.aborted)return;
        setSaved(updated);setPhase('ready');
        if(draftRef.current===sent){draftRef.current=updated.text;setDraft(updated.text);cacheDraft(path,null);}
        else cacheDraft(path,{text:draftRef.current,revision:updated.revision});
      }).catch(cause=>{
        if(c.signal.aborted)return;
        const stale=cause instanceof DomainApiError&&cause.code==='STALE_REVISION';
        setPhase(stale?'conflict':'failure');
        setError(stale?'Cette note a été modifiée ailleurs. Ta saisie est conservée et n’a rien écrasé.':failure(cause));
      }).finally(()=>{if(active.current===c)active.current=null;});
  };
  useEffect(()=>{
    if(phase!=='ready'||!dirty||invalid)return;
    const clock=setTimeout(()=>trigger.current(),500);
    return ()=>clearTimeout(clock);
  },[phase,dirty,invalid,draft,saved.revision]);
  function change(text:string){
    draftRef.current=text;setDraft(text);cacheDraft(path,text===saved.text?null:{text,revision:saved.revision});
    if(phase==='failure'){setError('');setPhase('ready');}
  }
  async function loadRemote(){
    if(lookup.current)return;
    const c=new AbortController();lookup.current=c;setChecking(true);
    try{
      const latest=(await listStudyNotes(target,c.signal)).find(n=>n.id===initial.id);
      if(!c.signal.aborted){if(latest)setRemote(latest);else setError('Cette note n’est plus disponible. Ta saisie n’est pas écrasée.');}
    }catch(cause){if(!c.signal.aborted)setError(failure(cause));}
    finally{if(lookup.current===c){lookup.current=null;if(!c.signal.aborted)setChecking(false);}}
  }
  function reconcile(useDraft:boolean){
    if(!remote)return;
    setSaved(remote);setRemote(null);setError('');setPhase('ready');
    if(!useDraft){draftRef.current=remote.text;setDraft(remote.text);cacheDraft(path,null);}
    else cacheDraft(path,{text:draftRef.current,revision:remote.revision});
  }
  return <article className="study-note" id={noteAnchor(initial.id)} tabIndex={-1}>
    <label htmlFor={id+'text'}>Texte de la note {index}</label>
    <textarea id={id+'text'} value={draft} maxLength={noteMaxLength} rows={4} aria-invalid={invalid}
      onChange={event=>change(event.currentTarget.value)}/>
    <div className="study-note-status">
      <span>{saved.mode==='reading'?'Pendant la lecture':'Mode note'}</span><NoteTime value={saved.updatedAt}/>
      <span role="status">{phase==='saving'?'Enregistrement…':phase==='failure'?'Note non enregistrée.':
        phase==='conflict'?'Conflit de révision.':invalid?'Le texte dépasse la longueur maximale.':dirty?'Modifications à enregistrer…':'Note enregistrée.'}</span>
    </div>
    {phase==='ready'&&dirty&&!invalid&&<button type="button" className="secondary" onClick={()=>trigger.current()}>Enregistrer maintenant</button>}
    {error&&<p role="alert" className="notice notice-error">{error}</p>}
    {phase==='failure'&&!invalid&&<button type="button" className="secondary" onClick={()=>trigger.current()}>Réessayer l’enregistrement</button>}
    {phase==='conflict'&&!remote&&<button type="button" className="secondary" disabled={checking} onClick={()=>void loadRemote()}>
      {checking?'Chargement…':'Voir la version enregistrée'}
    </button>}
    {phase==='conflict'&&remote&&<>
      <blockquote>{remote.text}</blockquote>
      <div className="course-reader-actions">
        <button type="button" className="secondary" onClick={()=>reconcile(false)}>Garder la version enregistrée</button>
        <button type="button" className="secondary" disabled={invalid} onClick={()=>reconcile(true)}>Réappliquer mon texte</button>
      </div>
    </>}
  </article>;
}

const noteAnchor=(id:string)=>'study-note-'+encodeURIComponent(id);

export function StudyNotesPanel({target,title,noteId}:{target:StudyTarget;title:string;noteId?:string}){
  const id=useId(),path=studyNotesPath(target);
  const [open,setOpen]=useState(Boolean(noteId)),[reload,retry]=useState(0),[notes,setNotes]=useState<StudyNote[]|null>(null);
  const [text,setText]=useState(''),[mode,setMode]=useState<NoteMode>('reading'),[creating,begin]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const pending=useRef<AbortController|null>(null);
  const scoped=useMemo(()=>({...target}),[path]);
  useEffect(()=>()=>pending.current?.abort(),[]);
  useEffect(()=>{if(noteId)setOpen(true);},[noteId]);
  useEffect(()=>{
    if(!noteId||!open||!notes?.some(note=>note.id===noteId))return;
    const element=document.getElementById(noteAnchor(noteId));
    element?.focus({preventScroll:true});element?.scrollIntoView({block:'start'});
  },[noteId,open,notes]);

  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();setError('');
    void listStudyNotes(scoped,c.signal)
      .then(rows=>{if(!c.signal.aborted)setNotes(rows);})
      .catch(cause=>{if(!c.signal.aborted)setError(failure(cause));});
    return ()=>c.abort();
  },[open,reload,scoped]);

  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(pending.current||!text.trim()||text.length>noteMaxLength)return;
    const c=new AbortController();pending.current=c;setBusy(true);setError('');setMessage('');
    try{
      const note=await createStudyNote(scoped,text,mode,c.signal);
      if(c.signal.aborted)return;
      setNotes(rows=>[note,...(rows??[]).filter(n=>n.id!==note.id)]);setText('');begin(false);
      setMessage('Note créée.');
    }catch(cause){if(!c.signal.aborted)setError(failure(cause));}
    finally{if(pending.current===c){pending.current=null;if(!c.signal.aborted)setBusy(false);}}
  }
  return <section className="study-notes" aria-labelledby={id+'title'}>
    <h3 id={id+'title'}>Notes personnelles</h3>
    <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
      <summary>Prendre des notes</summary>
      {open&&<>
        <p><strong>{targetLabels[target.kind]} :</strong> {title}. Les notes restent liées à ce contenu, séparées du cours.</p>
        {!notes&&!error&&<p role="status">Chargement des notes…</p>}
        {noteId&&notes&&!notes.some(note=>note.id===noteId)&&<p role="status">Cette note n’est plus disponible dans ce contenu.</p>}
        {notes?.length===0&&<p>Aucune note personnelle pour ce contenu.</p>}
        {!!notes?.length&&<ol aria-label="Notes sur ce contenu" className="study-notes-list">
          {notes.map((note,index)=><li key={note.id}><NoteEditor initial={note} target={scoped} index={index+1}/></li>)}
        </ol>}
        {notes&&!creating&&<button type="button" className="secondary" onClick={()=>{setMode('reading');setError('');setMessage('');begin(true);}}>Nouvelle note</button>}
        {creating&&<form onSubmit={create} className="study-notes-form" aria-label="Créer une note personnelle">
          <label htmlFor={id+'new'}>Texte de la nouvelle note</label>
          <textarea id={id+'new'} rows={4} value={text} maxLength={noteMaxLength} disabled={busy}
            onChange={event=>setText(event.currentTarget.value)} />
          <label htmlFor={id+'mode'}>Mode de prise de note</label>
          <select id={id+'mode'} value={mode} disabled={busy} onChange={event=>setMode(event.currentTarget.value as NoteMode)}>
            <option value="reading">Pendant la lecture</option><option value="note">Mode note</option>
          </select>
          <div className="course-reader-actions">
            <button type="submit" className="primary" disabled={busy||!text.trim()}>{busy?'Création…':'Créer la note'}</button>
            <button type="button" className="secondary" disabled={busy} onClick={()=>{begin(false);setText('');setError('');}}>Annuler</button>
          </div>
        </form>}
        {error&&<p role="alert" className="notice notice-error">{error}
          {!notes&&<button type="button" className="secondary" onClick={()=>retry(n=>n+1)}>Recharger les notes</button>}
        </p>}
        {message&&<p role="status">{message}</p>}
      </>}
    </details>
  </section>;
}
