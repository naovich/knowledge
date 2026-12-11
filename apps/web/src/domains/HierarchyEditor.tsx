import { useEffect,useId,useMemo,useRef,useState } from 'react';
import { DomainApiError,maxDomainName,maxDomainText } from './domain-model';
import { targetLevels,type TargetLevel } from './course-model';
import { changedElementFields,editableElementKind,editableNameError,elementFields,getEditableElement,hasLocalElementDraft,readElementDraft,rebaseElementFields,saveEditableElement,storeElementDraft,
 type EditableElement,type EditScope,type ElementFields,
} from './element-edit-model';

const labels={course:'cours',module:'module',chapter:'chapitre',section:'section'} as const;
const phases={pending:'Modifications à enregistrer…',saving:'Enregistrement…',saved:'Enregistré.',conflict:'Conflit : modifications non enregistrées.',error:'Non enregistré.',recovered:'Brouillon récupéré, non enregistré.'};
const debounceMs=450;
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible d’enregistrer cet élément. Réessaie.';

export function HierarchyEditor({element,domainId,courseId,nodeId,onUpdated,onBusy}:EditScope&{
  element:EditableElement;onUpdated:(value:EditableElement)=>void;
  /** E16-US13: tells the page when local changes are not saved yet, so moving or deleting can wait. */
  onBusy?:(busy:boolean)=>void;
}){
  const id=useId(),kind=editableElementKind(element);
  const scope=useMemo(()=>({domainId,courseId,nodeId}),[domainId,courseId,nodeId]);
  const [restored]=useState(()=>readElementDraft(scope,element));
  const [saved,setSaved]=useState(restored?.baseline??element),[draft,setDraft]=useState(()=>restored?.draft??elementFields(element));
  const [lastName,setLastName]=useState(restored?.lastName??element.name);
  const [phase,setPhase]=useState<keyof typeof phases>(()=>!restored?'saved':saved.revision===element.revision?'recovered':'conflict'),[error,setError]=useState('');
  const [recoverable,setRecoverable]=useState(true);
  const [remote,setRemote]=useState<EditableElement|null>(()=>phase==='conflict'?element:null),[checking,setChecking]=useState(false);
  const live=useRef({draft,lastName}),baseline=useRef(saved);
  const request=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const write={...draft,name:lastName};
  const dirty=Object.keys(changedElementFields(kind,elementFields(saved),write)).length>0;
  const nameError=editableNameError(draft.name);
  const localDirty=hasLocalElementDraft(kind,saved,draft,lastName);
  useEffect(()=>()=>{request.current?.abort();lookup.current?.abort();},[]);
  const busy=localDirty||phase!=='saved';
  useEffect(()=>{onBusy?.(busy);},[busy,onBusy]);
  useEffect(()=>()=>onBusy?.(false),[onBusy]);
  useEffect(()=>{
    if(recoverable||!localDirty)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[recoverable,localDirty]);
  useEffect(()=>{
    // Serialize writes so a slow response updates only the revision and never
    // overwrites raw text entered after it was sent.
    if(!dirty||(phase!=='pending'&&phase!=='saved'))return;
    const timer=setTimeout(()=>{
      if(request.current)return;
      const current=baseline.current,latest=live.current;
      const abort=new AbortController();
      request.current=abort;setPhase('saving');setError('');
      const patch=changedElementFields(kind,elementFields(current),{...latest.draft,name:latest.lastName});
      void saveEditableElement(scope,patch,current.revision,abort.signal)
        .then(updated=>{
          if(!abort.signal.aborted){
            baseline.current=updated;
            const latest=live.current,stillDirty=Boolean(editableNameError(latest.draft.name))||
              Object.keys(changedElementFields(kind,elementFields(updated),{...latest.draft,name:latest.lastName})).length>0;
            if(!stillDirty)live.current={draft:elementFields(updated),lastName:updated.name};
            setRecoverable(storeElementDraft(scope,{baseline:updated,...live.current}));
            setSaved(updated);onUpdated(updated);setPhase('saved');
          }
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
    const previous=live.current,nextDraft={...previous.draft,[key]:value};
    const nextLastName=key==='name'&&typeof value==='string'&&!editableNameError(value)?value.trim().normalize('NFC'):previous.lastName;
    live.current={draft:nextDraft,lastName:nextLastName};
    setRecoverable(storeElementDraft(scope,{baseline:baseline.current,...live.current}));
    setDraft(nextDraft);setLastName(nextLastName);
    if(phase!=='saving'&&phase!=='conflict'&&phase!=='recovered'){setPhase('pending');setError('');}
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
    baseline.current=remote;live.current={draft:result,lastName:result.name};
    setRecoverable(storeElementDraft(scope,{baseline:remote,...live.current}));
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
    {!recoverable&&localDirty&&<p role="alert">Ce navigateur n’a pas pu conserver le brouillon. Copie tes saisies avant de quitter cette page.</p>}
    {phase==='recovered'&&<div className="domains-conflict">
      <p>Les saisies de cet onglet ont été récupérées. Elles ne sont pas envoyées sans ton accord.</p>
      <div className="domains-actions">
        <button type="button" disabled={!dirty||Boolean(nameError)} onClick={()=>setPhase('pending')}>Reprendre l’enregistrement</button>
        <button type="button" onClick={()=>{
          live.current={draft:elementFields(saved),lastName:saved.name};
          setRecoverable(storeElementDraft(scope,{baseline:saved,...live.current}));
          setDraft(live.current.draft);setLastName(saved.name);setPhase('saved');
        }}>Abandonner le brouillon</button>
      </div>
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
