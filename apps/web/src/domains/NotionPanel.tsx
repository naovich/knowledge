import {ContentTags} from './TagPanels';
import {TargetSourceAttachments} from '../SourceAttachments';
import { useCallback,useEffect,useId,useMemo,useRef,useState,type FormEvent } from 'react';
import { DomainApiError } from './domain-model';
import { NotionEditor } from './NotionEditor';
import { MoveNotion,notionMovedEvent,type NotionMovedDetail } from './MoveNotion';
import { DeleteNotion } from './DeleteNotion';
import { createNotion,listNotions,notionCreatedEvent,notionDeletedEvent,notionNameError,type Notion,type NotionScope } from './notion-model';
import {NotionMastery,type StructureMasteryData} from './StructureMastery';

const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les notions. Réessaie.';

export function NotionPanel({domainId,courseId,sectionId,sectionName,courseName,mastery}:NotionScope&{sectionName:string;courseName:string;mastery?:StructureMasteryData['byNotion']}){
  const prefix=useId(),scope=useMemo(()=>({domainId,courseId,sectionId}),[domainId,courseId,sectionId]);
  const [notions,setNotions]=useState<Notion[]>([]),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [forming,setForming]=useState(false),[name,setName]=useState(''),[attempted,setAttempted]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState(''),[notice,setNotice]=useState('');
  const [opened,setOpened]=useState<string|null>(null),[visited,setVisited]=useState<ReadonlySet<string>>(()=>new Set());
  const request=useRef<AbortController|null>(null),nameInput=useRef<HTMLInputElement|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void listNotions(scope,abort.signal)
      .then(result=>{if(!abort.signal.aborted){setNotions(result);setLoadError('');setLoading(false);}})
      .catch(cause=>{if(!abort.signal.aborted){setLoadError(failure(cause));setLoading(false);}});
    return ()=>abort.abort();
  },[scope,reload]);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{
    // A notion moved into this section from another panel: refresh so it appears at its new place. If the move is
    // unfinished, the source section is refreshed too, since the notion may be at either place.
    const refresh=(event:Event)=>{
      const detail=(event as CustomEvent<NotionMovedDetail>).detail;
      if(!detail||(detail.to!==sectionId&&!(detail.uncertain&&detail.from===sectionId)))return;
      // Kept here, not only in the move form: the form disappears once the list no longer holds the notion.
      if(detail.uncertain)setNotice('Déplacement de « '+detail.name+' » non confirmé : la notion peut être dans cette section ou dans l’autre. '+
        'Un brouillon de l’éditeur reste proposé aux deux emplacements. Si le chargement échoue, recharge les notions dans un instant.');
      setReload(n=>n+1);
    };
    window.addEventListener(notionMovedEvent,refresh);
    return ()=>window.removeEventListener(notionMovedEvent,refresh);
  },[sectionId]);
  useEffect(()=>{
    const refresh=(event:Event)=>{
      const detail=(event as CustomEvent<NotionScope>).detail;
      if(detail?.sectionId===sectionId&&detail.courseId===courseId&&detail.domainId===domainId)setReload(n=>n+1);
    };
    window.addEventListener(notionCreatedEvent,refresh);
    return ()=>window.removeEventListener(notionCreatedEvent,refresh);
  },[sectionId,courseId,domainId]);
  useEffect(()=>{
    // E1-US08: a notion of this section deleted from another panel disappears here too.
    const removed=(event:Event)=>{
      const detail=(event as CustomEvent<{id?:string}&Partial<NotionScope>>).detail;
      if(detail?.id&&detail.sectionId===sectionId&&detail.courseId===courseId&&detail.domainId===domainId)
        setNotions(current=>current.filter(item=>item.id!==detail.id));
    };
    window.addEventListener(notionDeletedEvent,removed);
    return ()=>window.removeEventListener(notionDeletedEvent,removed);
  },[sectionId,courseId,domainId]);
  useEffect(()=>{if(forming)nameInput.current?.focus();},[forming]);
  const updated=useCallback((notion:Notion)=>setNotions(current=>current.map(item=>item.id===notion.id&&item.revision<=notion.revision?notion:item)),[]);
  const nameError=attempted?notionNameError(name):'';

  function cancel(){
    setForming(false);setName('');setAttempted(false);setError('');
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(request.current)return;
    setAttempted(true);setError('');
    if(notionNameError(name)){nameInput.current?.focus();return;}
    const abort=new AbortController();
    request.current=abort;setBusy(true);
    try{
      const notion=await createNotion(scope,name,abort.signal);
      if(!abort.signal.aborted){
        setNotions(current=>[...current.filter(item=>item.id!==notion.id),notion]);
        setNotice('Notion « '+notion.name+' » créée.');cancel();
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='DUPLICATE_NOTION'){
        setError('Une notion porte déjà ce nom dans cette section. Choisis un autre nom.');nameInput.current?.focus();
      }else setError(failure(cause));
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }

  return <section className="notions-panel" aria-labelledby={prefix+'heading'}>
    <h6 id={prefix+'heading'}>Notions de la section « {sectionName} »</h6>
    {loading&&<p role="status">Chargement des notions…</p>}
    {loadError&&<><p className="domains-error" role="alert">{loadError}</p><button type="button" onClick={()=>{setLoading(true);setLoadError('');setReload(n=>n+1);}}>Recharger les notions</button></>}
    {!loading&&!loadError&&<>
      {notions.length===0&&<p>Aucune notion dans cette section.</p>}
      {notions.length>0&&<ul className="domains-list" aria-label="Liste des notions">
        {notions.map(notion=><li key={notion.id} className="domains-card">
          <p><strong>{notion.name}</strong></p>
          <NotionMastery mastery={mastery?.get(notion.id)}/>
          <ContentTags target={{kind:'notion',id:notion.id,domainId,courseId,sectionId,label:notion.name}}/>
          <TargetSourceAttachments target={{kind:'notion',id:notion.id,domainId,courseId,sectionId}} label={notion.name}/>
          <MoveNotion scope={scope} courseName={courseName} notion={notion} disabled={opened===notion.id} onRefreshed={updated} onMoved={(result,destination)=>{
            setNotions(current=>current.filter(item=>item.id!==result.notion.id));
            setVisited(current=>{const next=new Set(current);next.delete(result.notion.id);return next;});
            setNotice('Notion « '+result.notion.name+' » déplacée vers '+destination+'.');
          }}/>
          <DeleteNotion scope={scope} notion={notion} disabled={opened===notion.id} onDeleted={name=>{
            setNotions(current=>current.filter(item=>item.id!==notion.id));
            setVisited(current=>{const next=new Set(current);next.delete(notion.id);return next;});
            setNotice('Notion « '+name+' » supprimée de ta bibliothèque active.');
          }} onMissing={()=>setReload(n=>n+1)}/>
          {opened===notion.id&&<p>Ferme l’éditeur pour déplacer ou supprimer cette notion.</p>}

          <button type="button" aria-expanded={opened===notion.id} aria-controls={prefix+notion.id}
            onClick={()=>{setVisited(current=>new Set([...current,notion.id]));setOpened(current=>current===notion.id?null:notion.id);}}>
            {opened===notion.id?'Masquer l’éditeur':'Ouvrir l’éditeur de '+notion.name}
          </button>
          <div id={prefix+notion.id} hidden={opened!==notion.id}>
            {visited.has(notion.id)&&<NotionEditor notion={notion} scope={scope} onUpdated={updated} active={opened===notion.id}/>}
          </div>
        </li>)}
      </ul>}
      {!forming&&<button type="button" onClick={()=>{setNotice('');setForming(true);}}>Nouvelle notion</button>}
      {forming&&<form className="domains-form" onSubmit={submit} aria-label="Créer une notion" noValidate>
        <label htmlFor={prefix+'name'}>Nom de la notion</label>
        <input id={prefix+'name'} ref={nameInput} value={name} onChange={event=>{setName(event.currentTarget.value);setError('');}}
          maxLength={160} disabled={busy} aria-required="true" aria-invalid={Boolean(nameError||error)}
          aria-describedby={nameError?prefix+'required':error?prefix+'error':undefined}/>
        {nameError&&<p id={prefix+'required'} role="alert" className="domains-error">{nameError}</p>}
        <p>Le nom suffit. Tu pourras rédiger le contenu et ajouter des sources plus tard.</p>
        {error&&<p id={prefix+'error'} className="domains-error" role="alert">{error}</p>}
        <div className="domains-actions">
          <button type="submit" disabled={busy}>{busy?'Création…':'Créer la notion'}</button>
          <button type="button" disabled={busy} onClick={cancel}>Annuler la création</button>
        </div>
      </form>}
      {notice&&<p role="status">{notice}</p>}
    </>}
  </section>;
}
