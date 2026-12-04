import {useReportStructureDraft} from './structure-draft-safety';
import {TargetAttachmentsPanel} from '../source-attachments/Panels';
import {TagTargetTitle,useTagNavigation} from './TagNavigation';
import {ContentTags} from './TagPanels';
import { useCallback,useEffect,useId,useMemo,useRef,useState,type FormEvent } from 'react';
import { DomainApiError } from './domain-model';
import { NotionEditor } from './NotionEditor';
import { createNotion,listNotions,notionNameError,reorderNotions,shift,type Notion,type NotionScope } from './notion-model';

type OrderDraft={base:string[]; proposed:string[]};
const maxOrderNotions=500;
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les notions. Réessaie.';

export function NotionPanel({domainId,courseId,sectionId,sectionName}:NotionScope&{sectionName:string}){
  const prefix=useId(),scope=useMemo(()=>({domainId,courseId,sectionId}),[domainId,courseId,sectionId]);
  const [notions,setNotions]=useState<Notion[]>([]),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
  const [forming,setForming]=useState(false),[name,setName]=useState(''),[attempted,setAttempted]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState(''),[notice,setNotice]=useState('');
  const [order,setOrder]=useState<OrderDraft|null>(null),[orderBusy,setOrderBusy]=useState(false),[orderNotice,setOrderNotice]=useState('');
  const [opened,setOpened]=useState<string|null>(null),[visited,setVisited]=useState<ReadonlySet<string>>(()=>new Set());
  const request=useRef<AbortController|null>(null),nameInput=useRef<HTMLInputElement|null>(null);
  const orderStart=useRef<HTMLButtonElement|null>(null),orderFieldset=useRef<HTMLFieldSetElement|null>(null);
  const orderStatus=useRef<HTMLParagraphElement|null>(null),orderLimit=useRef<HTMLParagraphElement|null>(null);
  const retryNotions=useRef<HTMLButtonElement|null>(null);
  const focusIntent=useRef<'draft'|'opener'|null>(null);
  const orderOpen=order!==null;
  useReportStructureDraft(forming||busy||orderOpen||orderBusy);
  const tagged=useTagNavigation()?.target;
  useEffect(()=>{
    if(tagged?.kind==='notion'&&tagged.context.section?.id===sectionId){
      setOpened(tagged.id);setVisited(current=>new Set([...current,tagged.id]));
    }
  },[tagged,sectionId]);
  useEffect(()=>{
    const abort=new AbortController();
    void listNotions(scope,abort.signal)
      .then(result=>{if(!abort.signal.aborted){setNotions(result);setLoading(false);}})
      .catch(cause=>{if(!abort.signal.aborted){setLoadError(failure(cause));setLoading(false);}});
    return ()=>abort.abort();
  },[scope,reload]);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{if(forming)nameInput.current?.focus();},[forming]);
  useEffect(()=>{
    if(focusIntent.current==='draft'&&orderFieldset.current){
      orderFieldset.current.focus();focusIntent.current=null;
    }else if(focusIntent.current==='opener'){
      if(loading){orderStatus.current?.focus();return;}
      const target=orderStart.current??retryNotions.current??orderLimit.current??orderStatus.current;
      if(target){target.focus();focusIntent.current=null;}
    }
  },[orderOpen,loading,loadError,notions.length]);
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
        setNotions(current=>[notion,...current.filter(item=>item.id!==notion.id)]);
        setNotice('Notion « '+notion.name+' » créée.');cancel();
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='DUPLICATE_NOTION'){
        setError('Une notion porte déjà ce nom dans cette section. Choisis un autre nom.');nameInput.current?.focus();
      }else setError(failure(cause));
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setBusy(false);}}
  }

  function startOrder(){
    if(notions.length<2||notions.length>maxOrderNotions)return;
    const base=notions.map(notion=>notion.id);
    focusIntent.current='draft';
    setOrderNotice('');setOrder({base,proposed:base});
  }
  function finishOrder(message=''){
    focusIntent.current='opener';
    setOrder(null);setOrderNotice(message);
  }
  function changeOrder(index:number,direction:-1|1){
    if(!orderBusy)setOrder(current=>current?{...current,proposed:shift(current.proposed,index,direction)}:null);
  }
  const namesById=useMemo(()=>new Map(notions.map(notion=>[notion.id,notion.name])),[notions]);
  const changedOrder=order?.proposed.some((id,i)=>id!==order.base[i])??false;
  async function saveOrder(){
    if(!order||order.proposed.length>maxOrderNotions||!changedOrder||request.current)return;
    const abort=new AbortController();
    request.current=abort;setOrderBusy(true);setOrderNotice('');
    try{
      const saved=await reorderNotions(scope,order.base,order.proposed,abort.signal);
      if(!abort.signal.aborted){
        setNotions(current=>{
          const byId=new Map(current.map(item=>[item.id,item]));
          return saved.map(item=>{
            const latest=byId.get(item.id);
            return latest&&latest.revision>item.revision?latest:item;
          });
        });
        finishOrder('Ordre des notions enregistré.');
      }
    }catch(cause){
      if(abort.signal.aborted)return;
      if(cause instanceof DomainApiError&&cause.code==='STALE_NOTION_ORDER'){
        finishOrder('L’ordre a changé ailleurs. Reprends le réordonnancement à partir de la liste rechargée.');
        setLoadError('');setLoading(true);setReload(n=>n+1);
      }else setOrderNotice(failure(cause));
    }finally{if(request.current===abort){request.current=null;if(!abort.signal.aborted)setOrderBusy(false);}}
  }

  return <section className="notions-panel" aria-labelledby={prefix+'heading'}>
    <h6 id={prefix+'heading'}>Notions de la section « {sectionName} »</h6>
    {orderNotice&&<p ref={orderStatus} tabIndex={-1} role="status">{orderNotice}</p>}
    {loading&&<p role="status">Chargement des notions…</p>}
    {loadError&&<><p className="domains-error" role="alert">{loadError}</p><button ref={retryNotions} type="button" onClick={()=>{setLoading(true);setLoadError('');setReload(n=>n+1);}}>Recharger les notions</button></>}
    {!loading&&!loadError&&<>
      {notions.length===0&&<p>Aucune notion dans cette section.</p>}
      {notions.length>0&&<ul className="domains-list" aria-label="Liste des notions">
        {notions.map(notion=><li key={notion.id} className="domains-card">
          <p><TagTargetTitle as="strong" kind="notion" id={notion.id}>{notion.name}</TagTargetTitle></p>
          <TargetAttachmentsPanel target={{kind:'notion',domainId,courseId,sectionId,id:notion.id}}/>
          <ContentTags target={{kind:'notion',id:notion.id,domainId,courseId,sectionId,label:notion.name}}/>

          <button type="button" aria-expanded={opened===notion.id} aria-controls={prefix+notion.id}
            onClick={()=>{setVisited(current=>new Set([...current,notion.id]));setOpened(current=>current===notion.id?null:notion.id);}}>
            {opened===notion.id?'Masquer l’éditeur':'Ouvrir l’éditeur de '+notion.name}
          </button>
          <div id={prefix+notion.id} hidden={opened!==notion.id}>
            {visited.has(notion.id)&&<NotionEditor notion={notion} scope={scope} onUpdated={updated} active={opened===notion.id}/>}
          </div>
        </li>)}
      </ul>}
      {!forming&&!order&&notions.length>1&&notions.length<=maxOrderNotions&&
        <button ref={orderStart} type="button" onClick={startOrder}>Réorganiser les notions</button>}
      {!order&&notions.length>maxOrderNotions&&<p ref={orderLimit} tabIndex={-1}>Le réordonnancement est limité aux sections de 500 notions au maximum.</p>}
      {order&&<fieldset ref={orderFieldset} tabIndex={-1}>
        <legend>Réorganiser les notions de cette section</legend>
        <p>Les déplacements restent en brouillon jusqu’à la confirmation.</p>
        <ol aria-label="Ordre proposé des notions">
          {order.proposed.map((id,i)=>{
            const label=namesById.get(id)??'Notion';
            return <li key={id}><span>{label}</span>{' '}
              <button type="button" aria-disabled={orderBusy||i===0} onClick={()=>changeOrder(i,-1)}>Monter {label}</button>{' '}
              <button type="button" aria-disabled={orderBusy||i===order.proposed.length-1} onClick={()=>changeOrder(i,1)}>Descendre {label}</button>
            </li>;
          })}
        </ol>
        <div className="domains-actions">
          <button type="button" disabled={orderBusy||!changedOrder} onClick={()=>{void saveOrder();}}>
            {orderBusy?'Enregistrement de l’ordre…':'Confirmer et enregistrer l’ordre'}
          </button>
          <button type="button" disabled={orderBusy} onClick={()=>finishOrder()}>Annuler le réordonnancement</button>
        </div>
      </fieldset>}
      {!forming&&!order&&<button type="button" onClick={()=>{setNotice('');setForming(true);}}>Nouvelle notion</button>}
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
