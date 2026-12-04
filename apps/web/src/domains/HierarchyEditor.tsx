import {useReportStructureDraft} from './structure-draft-safety';
import { useEffect,useId,useMemo,useRef,useState } from 'react';
import { DomainApiError,maxDomainName,maxDomainText } from './domain-model';
import { targetLevels,type TargetLevel } from './course-model';
import { changedElementFields,editableElementKind,editableNameError,elementFields,getEditableElement,rebaseElementFields,saveEditableElement,
 type EditableElement,type EditScope,type ElementFields,
} from './element-edit-model';

const labels={course:'cours',module:'module',chapter:'chapitre',section:'section'} as const;
const phases={pending:'Modifications à enregistrer…',saving:'Enregistrement…',saved:'Enregistré.',conflict:'Conflit : modifications non enregistrées.',error:'Non enregistré.'};
const debounceMs=450;
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible d’enregistrer cet élément. Réessaie.';

export function HierarchyEditor({element,domainId,courseId,nodeId,onUpdated}:EditScope&{
  element:EditableElement;onUpdated:(value:EditableElement)=>void;
}){
  const id=useId(),kind=editableElementKind(element);
  const scope=useMemo(()=>({domainId,courseId,nodeId}),[domainId,courseId,nodeId]);
  const [saved,setSaved]=useState(element),[draft,setDraft]=useState(()=>elementFields(element));
  const [lastName,setLastName]=useState(element.name);
  const [phase,setPhase]=useState<keyof typeof phases>('saved'),[error,setError]=useState('');
  const [remote,setRemote]=useState<EditableElement|null>(null),[checking,setChecking]=useState(false);
  const request=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const write={...draft,name:lastName};
  const dirty=Object.keys(changedElementFields(kind,elementFields(saved),write)).length>0;
  const nameError=editableNameError(draft.name);
  useReportStructureDraft(dirty||Boolean(nameError)||phase==='saving'||phase==='error'||phase==='conflict'||checking);
  useEffect(()=>()=>{request.current?.abort();lookup.current?.abort();},[]);
  useEffect(()=>{
    // Serialize writes so a slow response updates only the revision and never
    // overwrites raw text entered after it was sent.
    if(!dirty||phase==='saving'||phase==='error'||phase==='conflict')return;
    const timer=setTimeout(()=>{
      if(request.current)return;
      const abort=new AbortController();
      request.current=abort;setPhase('saving');setError('');
      const patch=changedElementFields(kind,elementFields(saved),{...draft,name:lastName});
      void saveEditableElement(scope,patch,saved.revision,abort.signal)
        .then(updated=>{
          if(!abort.signal.aborted){setSaved(updated);onUpdated(updated);setPhase('saved');}
        })
        .catch(cause=>{
          if(abort.signal.aborted)return;
          setPhase(cause instanceof DomainApiError&&cause.code==='STALE_REVISION'?'conflict':'error');
          setError(failure(cause));setRemote(null);
        })
        .finally(()=>{if(request.current===abort)request.current=null;});
    },debounceMs);
    return ()=>clearTimeout(timer);
  },[dirty,draft,kind,lastName,onUpdated,phase,saved,scope]);

  function change<K extends keyof ElementFields>(key:K,value:ElementFields[K]){
    setDraft(current=>({...current,[key]:value}));
    if(key==='name'&&typeof value==='string'&&!editableNameError(value))setLastName(value.trim().normalize('NFC'));
    if(phase!=='saving'&&phase!=='conflict'){setPhase('pending');setError('');}
  }
  async function loadRemote(){
    if(lookup.current)return;
    const abort=new AbortController();
    lookup.current=abort;setChecking(true);setError('');
    try{
      const latest=await getEditableElement(scope,abort.signal);
      if(!abort.signal.aborted)setRemote(latest);
    }catch(cause){if(!abort.signal.aborted)setError(failure(cause));}
    finally{if(lookup.current===abort){lookup.current=null;if(!abort.signal.aborted)setChecking(false);}}
  }
  function reconcile(useMine:boolean){
    if(!remote)return;
    const latest=elementFields(remote);
    const result=useMine?rebaseElementFields(kind,elementFields(saved),write,latest):latest;
    setSaved(remote);onUpdated(remote);setDraft(result);setLastName(result.name);setPhase('saved');setRemote(null);setError('');
  }
  const nameLabel=kind==='section'?'Nom de la section':'Nom du '+labels[kind];
  return <section className="domains-form" aria-label={'Édition '+(kind==='section'?'de la section':'du '+labels[kind])}>
    <p role="status">{phase==='saved'||phase==='pending'?(dirty?phases.pending:phases.saved):phases[phase]}</p>
    <p>Les modifications valides sont enregistrées automatiquement.</p>
    <label htmlFor={id+'name'}>{nameLabel}</label>
    <input id={id+'name'} value={draft.name} maxLength={maxDomainName} aria-required="true"
      aria-invalid={Boolean(nameError)} aria-describedby={nameError?id+'error':undefined}
      onChange={event=>change('name',event.currentTarget.value)}/>
    {nameError&&<p id={id+'error'} role="alert" className="domains-error">{nameError} Dernier nom valide : {lastName}.</p>}
    <label htmlFor={id+'desc'}>Description</label>
    <textarea id={id+'desc'} value={draft.description} rows={3} maxLength={maxDomainText} onChange={event=>change('description',event.currentTarget.value)}/>
    {kind!=='section'&&<>
      <label htmlFor={id+'goal'}>{kind==='course'?'Objectif d’apprentissage':'Objectif'}</label>
      <textarea id={id+'goal'} value={draft.goal} rows={3} maxLength={maxDomainText} onChange={event=>change('goal',event.currentTarget.value)}/>
    </>}
    {kind==='course'&&<>
      <label htmlFor={id+'level'}>Niveau cible</label>
      <select id={id+'level'} value={draft.level} aria-describedby={id+'hint'} onChange={event=>change('level',event.currentTarget.value as TargetLevel)}>
        {Object.entries(targetLevels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <p id={id+'hint'}>La profondeur que tu vises dans le cours, pas ton niveau actuel.</p>
    </>}
    {phase==='error'&&<div className="domains-conflict">
      <p className="domains-error" role="alert">{error}</p>
      <button type="button" disabled={!dirty} onClick={()=>{setPhase('pending');setError('');}}>Réessayer l’enregistrement</button>
    </div>}
    {phase==='conflict'&&<div className="domains-conflict">
      <p role="alert">Cet élément a été modifié ailleurs. Tes saisies sont conservées sans écraser la version enregistrée.</p>
      {error&&<p>{error}</p>}
      {!remote?<button type="button" disabled={checking} onClick={()=>void loadRemote()}>
        {checking?'Chargement…':'Voir la version enregistrée'}
      </button>:<>
        <p>Version enregistrée : <strong>{remote.name}</strong></p>
        <dl><dt>Description</dt><dd>{remote.description||'Non renseignée'}</dd>
          {kind!=='section'&&<><dt>Objectif</dt><dd>{remote.goal||'Non renseigné'}</dd></>}
          {'level' in remote&&<><dt>Niveau cible</dt><dd>{targetLevels[remote.level]}</dd></>}
        </dl>
        <div className="domains-actions">
          <button type="button" onClick={()=>reconcile(false)}>Garder la version enregistrée</button>
          <button type="button" onClick={()=>reconcile(true)}>Réappliquer mes modifications</button>
        </div>
      </>}
    </div>}
  </section>;
}
