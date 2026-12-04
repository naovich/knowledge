import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import './manual-study.css';

type Plan={version:string;revision:number;state:'empty'|'active'|'stale';selected:string[];completed:string[]};
type Draft=Omit<Plan,'state'>;
type Segment={id:string;label:string;page?:number};
const limit=40;

export function ManualStudyPanel({sourceId,version,segments,context,refreshBook}:{
  sourceId:string;version?:string;segments:Segment[];context?:string;refreshBook:()=>void;
}){
  const heading=useId();
  const path='/api/sources/'+encodeURIComponent(sourceId)+'/book/manual-study';
  const [open,setOpen]=useState(false),[reload,reloadPlan]=useState(0);
  const [plan,setPlan]=useState<Plan|null>(null),[draft,setDraft]=useState<Draft|null>(null);
  const [mismatch,setMismatch]=useState(false),[conflict,setConflict]=useState<'version'|'revision'|null>(null);
  const [notice,setNotice]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
  const [search,setSearch]=useState('');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const current=plan&&plan.version===version?plan:null;

  useEffect(()=>{
    if(!open||!version)return;
    const controller=new AbortController();
    setLoading(true);setError('');setMismatch(false);
    void domainRequest<Plan>(path,controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      if(result.version===version)setPlan(result);
      else{setPlan(null);setMismatch(true);}
    }).catch(()=>{
      if(!controller.signal.aborted){setPlan(null);setError('Impossible de charger la sélection d’étude.');}
    }).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[open,path,version,reload]);

  const obsolete=Boolean(draft&&(!current||draft.version!==current.version||draft.revision!==current.revision||conflict));
  const editable=Boolean(current&&!loading&&!busy&&!obsolete&&!conflict);
  const values=(obsolete?current:draft??current)??{selected:[],completed:[]};
  const selected=new Set(values.selected),completed=new Set(values.completed);
  const chosen=segments.filter(segment=>selected.has(segment.id));
  const normalize=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr-FR').trim();
  const query=normalize(search);
  const visible=segments.filter(segment=>!query||normalize(segment.label+(segment.page?' page '+segment.page:'')).includes(query));

  function change(segmentId:string,kind:'selection'|'completion',checked:boolean){
    if(!current||!editable)return;
    if(kind==='selection'&&checked&&!selected.has(segmentId)&&selected.size>=limit)return;
    const nextSelected=new Set(selected),nextCompleted=new Set(completed);
    if(kind==='selection'){
      if(checked)nextSelected.add(segmentId);
      else{nextSelected.delete(segmentId);nextCompleted.delete(segmentId);}
    }else if(selected.has(segmentId)){
      if(checked)nextCompleted.add(segmentId);
      else nextCompleted.delete(segmentId);
    }
    const selectedIds=segments.filter(segment=>nextSelected.has(segment.id)).map(segment=>segment.id);
    const completedIds=selectedIds.filter(id=>nextCompleted.has(id));
    const same=(left:string[],right:string[])=>left.length===right.length&&left.every((id,index)=>id===right[index]);
    setDraft(current.state!=='stale'&&same(selectedIds,current.selected)&&same(completedIds,current.completed)?null:
      {version:current.version,revision:current.revision,selected:selectedIds,completed:completedIds});
    setError('');setNotice('');
  }

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!draft||!editable||pending.current)return;
    const controller=new AbortController();pending.current=controller;setBusy(true);setError('');setNotice('');
    try{
      const payload=await domainRequest<Plan>(path,controller.signal,'PUT',draft);
      if(!controller.signal.aborted){setPlan(payload);setDraft(null);setNotice('Sélection d’étude enregistrée.');}
    }catch(cause){
      if(controller.signal.aborted)return;
      const code=cause instanceof DomainApiError?cause.code:'';
      if(code==='STALE_BOOK_VERSION'||code==='STALE_MANUAL_STUDY_REVISION'){
        setPlan(null);setConflict(code==='STALE_BOOK_VERSION'?'version':'revision');
      }else setError('Impossible de confirmer l’enregistrement. Aucun nouvel envoi ne sera tenté automatiquement.');
    }finally{
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  if(!version&&!open)return null;
  return <details className="manual-study" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Ouvrir la sélection d’étude manuelle</summary>
    {open&&<section aria-labelledby={heading}>
      <h2 id={heading}>Sélection d’étude manuelle</h2>
      <p>Choisis toi-même les passages à étudier, puis indique explicitement lesquels tu as étudiés. Aucun conseil automatique ni évaluation de maîtrise. Ce suivi est séparé de la lecture complète.</p>
      {(!version||loading)&&<p role="status">Chargement de la sélection d’étude…</p>}
      {error&&<p role="alert">{error}</p>}
      {!current&&!loading&&error&&<button type="button" className="secondary" onClick={()=>reloadPlan(n=>n+1)}>Réessayer</button>}
      {mismatch&&<p role="alert">La préparation du livre a changé. Recharge le livre pour voir ses passages actuels.</p>}
      {(conflict||obsolete)&&<p role="alert">{conflict==='revision'?'La sélection a été modifiée ailleurs.':'Le livre ou la sélection a changé.'} Ce brouillon ne sera pas reporté automatiquement. Vérifie la sélection enregistrée avant de réessayer.</p>}
      {(mismatch||conflict==='version')&&!current&&<button type="button" className="secondary" disabled={loading}
        onClick={()=>{refreshBook();reloadPlan(n=>n+1);}}>Recharger le livre</button>}
      {conflict==='revision'&&!current&&<button type="button" className="secondary" disabled={loading}
        onClick={()=>reloadPlan(n=>n+1)}>Actualiser la sélection</button>}
      {obsolete&&current&&!loading&&<button type="button" className="secondary" disabled={busy}
        onClick={()=>{setDraft(null);setConflict(null);setNotice('Brouillon abandonné.');}}>Abandonner le brouillon</button>}
      {notice&&<p role="status">{notice}</p>}
      {current&&<>
        {current.state==='stale'&&<p className="notice notice-warning">La sélection précédente correspond à une autre préparation. Aucun passage n’a été repris automatiquement.</p>}
        <p><strong>{current.completed.length} / {current.selected.length}</strong> passages étudiés dans la sélection enregistrée</p>
        {current.selected.length>0&&<progress aria-label="Progression de l’étude manuelle" value={current.completed.length} max={current.selected.length}/>}
        {segments.length===0&&<p>Aucun passage préparé à sélectionner pour ce livre.</p>}
        {segments.length>0&&<>
          <label htmlFor={heading+'filter'}>Filtrer les passages</label>
          <input id={heading+'filter'} type="search" value={search} onChange={event=>setSearch(event.currentTarget.value)}/>
        </>}
        <form aria-label="Modifier la sélection d’étude" onSubmit={event=>void save(event)}>
          {segments.length>0&&<fieldset disabled={!editable}>
            <legend>Passages à étudier</legend>
            {selected.size>=limit&&<p role="status">40 passages sélectionnés. Retire un passage avant d’en ajouter un autre.</p>}
            {visible.length===0?<p>Aucun passage ne correspond au filtre.</p>:<ul>
              {visible.map(segment=><li key={segment.id}><label>
                <input type="checkbox" checked={selected.has(segment.id)} disabled={!selected.has(segment.id)&&selected.size>=limit}
                  onChange={event=>change(segment.id,'selection',event.currentTarget.checked)}/>
                <span>{segment.label}{segment.page?' · p. '+segment.page:''}</span>
              </label></li>)}
            </ul>}
          </fieldset>}
          {chosen.length>0&&<fieldset disabled={!editable}>
            <legend>Passages étudiés</legend>
            <ul>{chosen.map(segment=><li key={segment.id}>
              <label><input type="checkbox" checked={completed.has(segment.id)} onChange={event=>change(segment.id,'completion',event.currentTarget.checked)}/>
                <span>{segment.label}{segment.page?' · p. '+segment.page:''}</span>
              </label>
              <Link to="/sources/$sourceId/book" params={{sourceId}} search={{context,segment:segment.id}}>Ouvrir ce passage</Link>
            </li>)}</ul>
          </fieldset>}
          {current.state==='stale'&&!draft&&editable&&<button type="button" className="secondary"
            onClick={()=>setDraft({version:current.version,revision:current.revision,selected:[],completed:[]})}>Réinitialiser la sélection précédente</button>}
          <button type="submit" className="secondary" disabled={!draft||!editable}>{busy?'Enregistrement…':'Enregistrer la sélection'}</button>
        </form>
      </>}
    </section>}
  </details>;
}
