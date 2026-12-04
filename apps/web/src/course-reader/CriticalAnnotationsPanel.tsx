import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {DomainApiError,domainRequest} from '../domains/domain-model';
import './critical-annotations.css';

const types={old_practice:'Pratique ancienne',potentially_outdated:'Potentiellement obsolète',
  contradiction:'Contradiction',nuance:'Nuance',modern_alternative:'Alternative moderne'} as const;
const statuses={proposed:'Proposée',validated:'Validée',ignored:'Ignorée',archived:'Archivée'} as const;
type AnnotationType=keyof typeof types;
type Status=keyof typeof statuses;
type Annotation={id:string;type:AnnotationType;justification:string;status:Status;revision:number;createdAt:string;updatedAt:string};
type Scope={domainId:string;courseId:string;sectionId:string;notionId:string};
const justificationLimit=4000;

export function CriticalAnnotationsPanel({scope,notionName}:{scope:Scope;notionName:string}){
  const search=new URLSearchParams({domainId:scope.domainId,courseId:scope.courseId,
    sectionId:scope.sectionId,notionId:scope.notionId}).toString();
  return <ScopedAnnotations key={search} search={search} notionName={notionName}/>;
}

function ScopedAnnotations({search,notionName}:{search:string;notionName:string}){
  const id=useId(),path='/api/critical-annotations';
  const [rows,setRows]=useState<Annotation[]|null>(null),[loadError,setLoadError]=useState(false);
  const [reload,setReload]=useState(0),[saving,setSaving]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const [type,setType]=useState<AnnotationType|''>(''),[justification,setJustification]=useState('');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setRows(null);setLoadError(false);
    void domainRequest<{annotations:Annotation[]}>(path+'?'+search,controller.signal).then(result=>{
      if(!controller.signal.aborted)setRows(result.annotations);
    }).catch(()=>{if(!controller.signal.aborted)setLoadError(true);});
    return ()=>controller.abort();
  },[search,reload]);

  async function save(change:{type:AnnotationType;justification:string}|{annotation:Annotation;status:Status}){
    if(!rows||pending.current)return;
    const controller=new AbortController();pending.current=controller;
    setSaving(true);setError('');setNotice('');
    const editing='annotation' in change;
    try{
      const payload=await domainRequest<{annotation:Annotation}>(
        path+(editing?'/'+encodeURIComponent(change.annotation.id):'')+'?'+search,controller.signal,
        editing?'PATCH':'POST',editing?{status:change.status,revision:change.annotation.revision}:change);
      if(controller.signal.aborted)return;
      setRows(current=>current&&(editing?current.map(row=>row.id===payload.annotation.id?payload.annotation:row):[...current,payload.annotation]));
      if(!editing){setType('');setJustification('');}
      setNotice(editing?'Statut enregistré.':'Annotation ajoutée.');
    }catch(cause){
      if(controller.signal.aborted)return;
      const conflict=editing&&cause instanceof DomainApiError&&cause.code==='STALE_REVISION';
      if(conflict){
        setError('Cette annotation a changé ailleurs. Aucun statut n’a été écrasé. Vérifie le statut actualisé avant de réessayer.');
        setRows(null);setReload(value=>value+1);
      }else setError(editing?'Impossible d’enregistrer le statut. Tu peux réessayer.':'Impossible d’ajouter l’annotation. Ta saisie est conservée.');
    }finally{
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setSaving(false);
    }
  }

  return <section className="critical-annotations" aria-labelledby={id+'title'} aria-busy={saving||(!rows&&!loadError)}>
    <h3 id={id+'title'}>Annotations critiques</h3>
    <p>Pour la notion « {notionName} ». Ces annotations sont des remarques manuelles à vérifier, pas une détection automatique ni une modification du cours.</p>
    {!rows&&!loadError&&<p role="status">Chargement des annotations…</p>}
    {loadError&&<><p role="alert">Impossible de charger les annotations.</p>
      <button type="button" className="secondary" onClick={()=>setReload(value=>value+1)}>Recharger les annotations</button></>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {rows&&<>
      {rows.length===0?<p>Aucune annotation critique pour cette notion.</p>:<ul aria-label="Annotations de cette notion">
        {rows.map(annotation=><AnnotationRow key={annotation.id} annotation={annotation} saving={saving}
          onSave={status=>void save({annotation,status})}/>)}
      </ul>}
      <form aria-label="Nouvelle annotation critique" onSubmit={(event:FormEvent<HTMLFormElement>)=>{
        event.preventDefault();
        if(type&&justification.trim()&&justification.trim().length<=justificationLimit)void save({type,justification:justification.trim()});
      }}>
        <label htmlFor={id+'type'}>Type d’annotation</label>
        <select id={id+'type'} required disabled={saving} value={type} onChange={event=>setType(event.currentTarget.value as AnnotationType|'')}>
          <option value="">Choisir un type</option>
          {Object.entries(types).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        <label htmlFor={id+'why'}>Justification</label>
        <textarea id={id+'why'} aria-describedby={id+'help'} rows={3} required maxLength={justificationLimit}
          disabled={saving} value={justification} onChange={event=>setJustification(event.currentTarget.value)}/>
        <p id={id+'help'}>Explique ce qui mérite une vérification. Tu peux indiquer la référence d’une source dans le texte.</p>
        <button type="submit" className="secondary" disabled={saving||!type||!justification.trim()}>Ajouter une annotation</button>
      </form>
    </>}
  </section>;
}

function AnnotationRow({annotation,saving,onSave}:{annotation:Annotation;saving:boolean;onSave:(status:Status)=>void}){
  const id=useId();
  const [status,setStatus]=useState(annotation.status);
  return <li className="critical-annotation">
    <p><strong>{types[annotation.type]}</strong> <span className="critical-annotation-status">{statuses[annotation.status]}</span></p>
    <p className="critical-annotation-reason">{annotation.justification}</p>
    <form onSubmit={event=>{event.preventDefault();if(!saving&&status!==annotation.status)onSave(status);}}>
      <label htmlFor={id}>Statut</label>
      <select id={id} disabled={saving} value={status} onChange={event=>setStatus(event.currentTarget.value as Status)}>
        {Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <button type="submit" className="secondary" disabled={saving||status===annotation.status}>Enregistrer le statut</button>
    </form>
  </li>;
}
