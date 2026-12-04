import {useCallback,useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {DomainApiError,domainRequest,listDomains} from '../domains/domain-model';
import {listCourses} from '../domains/course-model';
import {clean,notionCaps,notionNameError,type Notion,type NotionScope} from '../domains/notion-model';
import {listStructure} from '../domains/structure-model';
import {orderedTree} from '../course-reader/model';
import './book-notion.css';

export type BookNotionDraft=NotionScope&{name:string;definition:string;reviewVersion?:string};
const empty:BookNotionDraft={domainId:'',courseId:'',sectionId:'',name:'',definition:''};

function destinationOptions<T extends {id:string}>(rows:T[]|null,labelOf:(row:T)=>string){
  const count=new Map<string,number>(),prefixCount=new Map<string,number>();
  const entries=(rows??[]).map(row=>({id:row.id,label:labelOf(row),short:row.id.slice(0,8)}));
  for(const {label,short} of entries){
    count.set(label,(count.get(label)??0)+1);
    const prefix=JSON.stringify([label,short]);
    prefixCount.set(prefix,(prefixCount.get(prefix)??0)+1);
  }
  return entries.map(({id,label,short})=>({id,label:(count.get(label)??0)>1
    ?label+' · réf. '+((prefixCount.get(JSON.stringify([label,short]))??0)>1?id:short)
    :label}));
}


function useChoices<T>(key:string,fetcher:(signal:AbortSignal)=>Promise<T[]>){
  const [result,setResult]=useState<{key:string;rows:T[]}|{key:string;failed:true}|null>(null);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();
    void fetcher(controller.signal).then(rows=>{
      if(!controller.signal.aborted)setResult({key,rows});
    }).catch(()=>{if(!controller.signal.aborted)setResult({key,failed:true});});
    return ()=>controller.abort();
  },[key,fetcher,attempt]);
  return {state:result?.key===key?result:null,retry:()=>{setResult(null);retry(n=>n+1);}};
}

export function BookNotionForm({sourceId,segmentId,label,version,initial,onDraft,refreshBook}:{
  sourceId:string;segmentId:string;label:string;version:string;initial?:BookNotionDraft;
  onDraft:(draft:BookNotionDraft|null)=>void;refreshBook:()=>void;
}){
  const [draft,setDraft]=useState(initial??empty);
  const [opened,setOpened]=useState(Boolean(initial?.reviewVersion));
  return <details className="book-notion-form" open={initial?.reviewVersion?true:undefined} onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
    <summary>Ajouter une notion depuis ce passage</summary>
    {opened&&<CreateForm sourceId={sourceId} segmentId={segmentId} label={label} version={version}
      draft={draft} update={value=>{setDraft(value);onDraft(value);}} clearDraft={()=>onDraft(null)} refreshBook={refreshBook}/>}
  </details>;
}

function CreateForm({sourceId,segmentId,label,version,draft,update,clearDraft,refreshBook}:{
  sourceId:string;segmentId:string;label:string;version:string;draft:BookNotionDraft;
  update:(draft:BookNotionDraft)=>void;clearDraft:()=>void;refreshBook:()=>void;
}){
  const id=useId();
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[stale,setStale]=useState(false);
  const [created,setCreated]=useState<Notion|null>(null);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const {domainId,courseId,sectionId,name,definition}=draft;
  const fetchCourses=useCallback((signal:AbortSignal)=>listCourses(domainId,signal),[domainId]);
  const fetchSections=useCallback(async(signal:AbortSignal)=>{
    const nodes=await listStructure(domainId,courseId,signal);
    return orderedTree(nodes,courseId).flatMap(module=>module.children.flatMap(chapter=>chapter.children.map(
      section=>({id:section.node.id,label:[module.node.name,chapter.node.name,section.node.name].join(' → ')}))));
  },[domainId,courseId]);
  const domains=useChoices('domains',listDomains);
  const courses=useChoices(domainId,fetchCourses);
  const sections=useChoices(courseId?domainId+'/'+courseId:'',fetchSections);
  const domainRows=domains.state&&'rows' in domains.state?domains.state.rows:null;
  const courseRows=courses.state&&'rows' in courses.state?courses.state.rows:null;
  const sectionRows=sections.state&&'rows' in sections.state?sections.state.rows:null;
  const validTarget=domainRows?.some(row=>row.id===domainId)&&courseRows?.some(row=>row.id===courseId)
    &&sectionRows?.some(row=>row.id===sectionId);
  const valid=validTarget&&!notionNameError(name)&&clean(definition).length<=notionCaps.definition;
  function edit(next:BookNotionDraft){setConfirmed(false);if(!stale)setError('');update(next);}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!valid||!confirmed||stale||pending.current||created)return;
    const controller=new AbortController();pending.current=controller;setBusy(true);setError('');
    try{
      const payload=await domainRequest<{notion:Notion}>('/api/sources/'+encodeURIComponent(sourceId)+'/book/segments/'
        +encodeURIComponent(segmentId)+'/notions',controller.signal,'POST',{
        version,domainId,courseId,sectionId,name:clean(name),...(clean(definition)?{definition:clean(definition)}:{})});
      if(!controller.signal.aborted){setCreated(payload.notion);clearDraft();}
    }catch(cause){
      if(controller.signal.aborted)return;
      setConfirmed(false);
      const code=cause instanceof DomainApiError?cause.code:'';
      if(['STALE_BOOK_VERSION','BOOK_SEGMENT_NOT_FOUND','BOOK_SEGMENT_NOT_READY'].includes(code)){
        update({...draft,reviewVersion:version});setStale(true);
        setError('Ce passage a changé ou n’est plus prêt. Ta saisie est conservée. Recharge le livre et vérifie le passage avant de confirmer à nouveau.');
      }else if(code==='DUPLICATE_NOTION'){
        setError('Une notion de ce nom existe déjà dans cette section. Aucune notion n’a été créée.');
      }else if(['DOMAIN_NOT_FOUND','COURSE_NOT_FOUND','SECTION_NOT_FOUND'].includes(code)){
        setError('Cette destination n’est plus disponible. Choisis une autre section.');
        sections.retry();
      }else setError('Impossible de confirmer la création. Vérifie la section avant de réessayer.');
    }finally{
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <div>
    <p>Passage sélectionné : <strong>{label}</strong>. Tu rédiges la notion : aucun contenu n’est extrait, copié ni déduit automatiquement.</p>
    {created?<div>
      <p role="status">Notion créée dans la section choisie, avec sa provenance du livre.</p>
      <Link to="/domains/$domainId/courses/$courseId/read" params={{domainId,courseId}} search={{section:sectionId,notion:created.id,fiche:true}}>Ouvrir la notion créée</Link>
    </div>:<form className="book-notion-inputs" aria-label="Nouvelle notion depuis le passage" onSubmit={event=>void submit(event)}>
      {draft.reviewVersion&&!stale&&<p role="status">Brouillon conservé. Relis le passage affiché avant de confirmer la création.</p>}
      <label htmlFor={id+'domain'}>Domaine de destination</label>
      <select id={id+'domain'} value={domainRows?.some(row=>row.id===domainId)?domainId:''} disabled={busy||!domainRows?.length} required
        onChange={event=>edit({...draft,domainId:event.currentTarget.value,courseId:'',sectionId:''})}>
        <option value="">Choisir un domaine</option>
        {destinationOptions(domainRows,row=>row.name).map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
      </select>
      <ChoiceState rows={domainRows} failed={Boolean(domains.state&&'failed' in domains.state)} label="les domaines" empty="Aucun domaine disponible." retry={domains.retry}/>
      <label htmlFor={id+'course'}>Cours de destination</label>
      <select id={id+'course'} value={courseRows?.some(row=>row.id===courseId)?courseId:''} disabled={busy||!courseRows?.length} required
        onChange={event=>edit({...draft,courseId:event.currentTarget.value,sectionId:''})}>
        <option value="">Choisir un cours</option>
        {destinationOptions(courseRows,row=>row.name).map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
      </select>
      {domainId&&<ChoiceState rows={courseRows} failed={Boolean(courses.state&&'failed' in courses.state)} label="les cours" empty="Ce domaine n’a pas encore de cours." retry={courses.retry}/>}
      <label htmlFor={id+'section'}>Section de destination</label>
      <select id={id+'section'} value={sectionRows?.some(row=>row.id===sectionId)?sectionId:''} disabled={busy||!sectionRows?.length} required
        onChange={event=>edit({...draft,sectionId:event.currentTarget.value})}>
        <option value="">Choisir une section</option>
        {destinationOptions(sectionRows,row=>row.label).map(row=><option key={row.id} value={row.id}>{row.label}</option>)}
      </select>
      {courseId&&<ChoiceState rows={sectionRows} failed={Boolean(sections.state&&'failed' in sections.state)} label="les sections" empty="Ce cours n’a pas encore de section." retry={sections.retry}/>}
      <label htmlFor={id+'name'}>Nom de la notion</label>
      <input id={id+'name'} required maxLength={notionCaps.name} disabled={busy} value={name}
        onChange={event=>edit({...draft,name:event.currentTarget.value})}/>
      <label htmlFor={id+'definition'}>Définition (facultative)</label>
      <textarea id={id+'definition'} rows={3} maxLength={notionCaps.definition} disabled={busy} value={definition}
        onChange={event=>edit({...draft,definition:event.currentTarget.value})}/>
      <label><input type="checkbox" checked={confirmed} disabled={!valid||busy||stale} onChange={event=>setConfirmed(event.currentTarget.checked)}/> Confirmer la création dans cette section</label>
      {error&&<p role="alert" className="notice notice-error">{error}</p>}
      {stale?<button type="button" className="secondary" onClick={refreshBook}>Recharger le livre</button>
        :<button type="submit" className="secondary" disabled={!valid||!confirmed||busy}>{busy?'Création…':'Créer la notion'}</button>}
    </form>}
  </div>;
}

function ChoiceState({rows,failed,label,empty:emptyHint,retry}:{rows:unknown[]|null;failed:boolean;label:string;empty:string;retry:()=>void}){
  if(failed)return <div role="alert"><p>Impossible de charger {label}.</p>
    <button type="button" className="secondary" onClick={retry}>Réessayer</button></div>;
  if(!rows)return <p role="status">Chargement en cours…</p>;
  return rows.length===0?<p>{emptyHint}</p>:null;
}
