import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Link} from '@tanstack/react-router';
import {WorkspaceExport} from './WorkspaceExport';
import {DomainApiError,listDomains,type Domain} from '../domains/domain-model';
import {
  detailLabels,feedbackLabels,formatLabels,goalLabels,goalPrompts,languageLabels,levelLabels,maxInitialDomains,maxWorkspaceName,paceLabels,
  readWorkspace,saveWorkspace,workspaceChanges,workspaceFields,workspaceNameError,type Workspace,type WorkspaceFields,
} from './workspace-model';
import './workspace.css';

type Phase='idle'|'pending'|'saving'|'error'|'conflict';
const failure=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer ton espace local. Réessaie.';
const isCode=(error:unknown,code:string)=>error instanceof DomainApiError&&error.code===code;

export function WorkspacePage(){
  const [workspace,setWorkspace]=useState<Workspace|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setWorkspace(null);
    void readWorkspace(controller.signal).then(result=>{
      if(!controller.signal.aborted)setWorkspace(result);
    }).catch(cause=>{if(!controller.signal.aborted)setError(failure(cause));});
    return ()=>controller.abort();
  },[reload]);
  return <section className="workspace-settings" aria-labelledby="titre-espace">
    <header className="page-title"><p className="eyebrow"><span aria-hidden="true"/>Pilote local</p>
      <h1 id="titre-espace">Mon espace</h1>
      <p>Un espace personnel sur cet appareil, pour organiser tes domaines et tes sources, et choisir ta façon d’apprendre.</p>
      <Link className="secondary" to="/dashboard">Voir le tableau de bord personnel</Link>
      <Link className="secondary" to="/study-reviews" search={{}}>Ouvrir le planning de révision</Link>
    </header>
    {error?<div className="panel workspace-panel"><p role="alert">{error}</p><button className="secondary" type="button" onClick={()=>setReload(value=>value+1)}>Réessayer</button></div>
      :workspace?<WorkspaceSettings initial={workspace}/>
      :<p className="panel workspace-panel" role="status">Chargement de l’espace…</p>}
  </section>;
}

function WorkspaceSettings({initial}:{initial:Workspace}){
  const prefix=useId();
  const [saved,setSaved]=useState(initial),[draft,setDraft]=useState(()=>workspaceFields(initial));
  const [phase,setPhase]=useState<Phase>('idle'),[error,setError]=useState(''),[showGuide,setShowGuide]=useState(!initial.onboardingCompleted);
  const [domains,setDomains]=useState<Domain[]>([]),[domainStatus,setDomainStatus]=useState<'loading'|'ready'|'error'>('loading');
  const [domainReload,setDomainReload]=useState(0),[remote,setRemote]=useState<Workspace|null>(null),[checking,setChecking]=useState(false);
  const editRequest=useRef<AbortController|null>(null),lookup=useRef<AbortController|null>(null);
  const guideHeading=useRef<HTMLHeadingElement>(null);
  const newWorkspace=saved.createdAt===null&&saved.revision===0;
  const changes=workspaceChanges(saved,draft),dirty=Object.keys(changes).length>0;
  const issue=workspaceNameError(draft.name);
  const domainsSelected=domains.filter(domain=>draft.initialDomainIds.includes(domain.id));
  const status=phase==='saving'?'Enregistrement…':phase==='conflict'?'Conflit : modifications non enregistrées.'
    :phase==='error'?'Non enregistré.':issue?'Nom invalide : modification non enregistrée.'
    :dirty&&newWorkspace?'Choix prêts. Crée ton espace pour les conserver.':dirty?'Modifications à enregistrer…'
    :newWorkspace?'Espace non créé.':'Enregistré.';
  useEffect(()=>()=>{editRequest.current?.abort();lookup.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setDomainStatus('loading');
    void listDomains(controller.signal).then(result=>{
      if(!controller.signal.aborted){setDomains(result);setDomainStatus('ready');}
    }).catch(()=>{if(!controller.signal.aborted)setDomainStatus('error');});
    return ()=>controller.abort();
  },[domainReload]);
  useEffect(()=>{
    if(newWorkspace||!dirty||issue||phase==='saving'||phase==='error'||phase==='conflict')return;
    const timer=setTimeout(()=>void submit(changes),450);
    return ()=>clearTimeout(timer);
  },[saved,draft,newWorkspace,dirty,issue,phase]);

  function change<K extends keyof WorkspaceFields>(field:K,value:WorkspaceFields[K]){
    setDraft(current=>({...current,[field]:value}));
    if(phase!=='saving'&&phase!=='conflict'){setPhase('pending');setError('');}
  }
  async function submit(patch:Partial<WorkspaceFields>){
    if(editRequest.current||issue||phase==='conflict')return;
    const controller=new AbortController();
    editRequest.current=controller;setPhase('saving');setError('');
    try{
      const latest=await saveWorkspace(patch,saved.revision,controller.signal);
      if(!controller.signal.aborted){
        setSaved(latest);setPhase('idle');
        // Keep any text entered while a save was in flight. Comparing the edited field set
        // with that submitted also picks up changes made while an onboarding action ran.
        setDraft(current=>({...workspaceFields(latest),...workspaceChanges(draft,current)}));
      }
    }catch(cause){
      if(!controller.signal.aborted){
        setPhase(isCode(cause,'STALE_REVISION')?'conflict':'error');setError(failure(cause));setRemote(null);
      }
    }finally{if(editRequest.current===controller)editRequest.current=null;}
  }
  async function loadRemote(){
    if(lookup.current)return;
    const controller=new AbortController();
    lookup.current=controller;setChecking(true);setError('');
    try{
      const latest=await readWorkspace(controller.signal);
      if(!controller.signal.aborted)setRemote(latest);
    }catch(cause){if(!controller.signal.aborted)setError(failure(cause));}
    finally{if(lookup.current===controller){lookup.current=null;if(!controller.signal.aborted)setChecking(false);}}
  }
  function reconcile(useMine:boolean){
    if(!remote)return;
    setDraft(useMine?{...workspaceFields(remote),...workspaceChanges(saved,draft)}:workspaceFields(remote));
    setSaved(remote);setPhase('idle');setRemote(null);setError('');
  }
  function toggleGuide(){
    setShowGuide(value=>!value);
    if(!showGuide)requestAnimationFrame(()=>guideHeading.current?.focus());
  }
  const recommend= draft.goals.map(goal=><li key={goal}><strong>{goalLabels[goal]}</strong><p>{goalPrompts[goal]}</p></li>);
  return <div className="workspace-settings-grid">
    <div className="workspace-settings-column">
      <section className="panel workspace-panel" aria-labelledby={prefix+'identite'}>
        <div className="workspace-heading"><div><p className="section-kicker">Paramètres personnels</p><h2 id={prefix+'identite'}>Espace de travail</h2></div>
          <span className="workspace-badge">Sur cet appareil</span>
        </div>
        <p>Le pilote ne crée pas de compte en ligne. Ces réglages appartiennent à cette installation locale.</p>
        <div className="field"><label htmlFor={prefix+'name'}>Nom de l’espace</label>
          <input id={prefix+'name'} value={draft.name} maxLength={maxWorkspaceName} aria-invalid={Boolean(issue)}
            aria-describedby={issue?prefix+'name-error':undefined} onChange={event=>change('name',event.currentTarget.value)}/>
          {issue&&<p id={prefix+'name-error'} role="alert" className="workspace-error">{issue}</p>}
        </div>
        <p role="status" className="workspace-save-state">{status}</p>
        {newWorkspace&&<button className="primary" type="button" disabled={Boolean(issue)||phase==='saving'||phase==='conflict'}
          onClick={()=>void submit({...changes,name:draft.name.trim().normalize('NFC')})}>Créer mon espace personnel</button>}
        {!newWorkspace&&<p className="assist-note">Tes modifications valides sont enregistrées automatiquement.</p>}
        {phase==='error'&&<div className="workspace-problem" role="alert"><p>{error}</p>
          {!newWorkspace&&<button className="secondary" type="button" onClick={()=>void submit(changes)}>Réessayer l’enregistrement</button>}</div>}
        {phase==='conflict'&&<div className="workspace-problem">
          <p role="alert">Cet espace a été modifié ailleurs. Tes saisies sont conservées et n’écrasent pas la version enregistrée.</p>
          {error&&<p>{error}</p>}
          {remote?<><p>Version enregistrée : <strong>{remote.name}</strong>.</p><div className="workspace-actions">
            <button type="button" className="secondary" onClick={()=>reconcile(false)}>Garder la version enregistrée</button>
            <button type="button" className="secondary" disabled={Boolean(issue)} onClick={()=>reconcile(true)}>Réappliquer mes choix</button>
          </div></>:<button className="secondary" type="button" disabled={checking} onClick={()=>void loadRemote()}>
            {checking?'Chargement…':'Voir la version enregistrée'}
          </button>}
        </div>}
      </section>
      <section className="panel workspace-panel" aria-labelledby={prefix+'onboarding'}>
        <div className="workspace-heading"><div><p className="section-kicker">Premiers pas</p><h2 id={prefix+'onboarding'} ref={guideHeading} tabIndex={-1}>Configurer mon espace</h2></div>
          {saved.onboardingCompleted&&<span className="workspace-badge">Configuration terminée</span>}
        </div>
        <p>Choisis un niveau, tes objectifs et les premiers domaines à retrouver. Tu pourras revenir sur ces choix.</p>
        <button className="secondary" type="button" aria-expanded={showGuide} aria-controls={prefix+'guide'} onClick={toggleGuide}>
          {showGuide?'Masquer les réglages de départ':saved.onboardingCompleted?'Revoir mes choix de départ':'Configurer mes premiers pas'}
        </button>
        <div className="workspace-guide" id={prefix+'guide'} hidden={!showGuide}>
          <div className="field"><label htmlFor={prefix+'level'}>Niveau de départ</label>
            <select id={prefix+'level'} value={draft.startingLevel??''} onChange={event=>change('startingLevel',(event.currentTarget.value||null) as WorkspaceFields['startingLevel'])}>
              <option value="">Non renseigné</option>{options(levelLabels)}
            </select>
          </div>
          <Choices label="Objectifs d’apprentissage" hint="Sans objectif, les prochains pas proposés restent généraux."
            values={draft.goals} choices={goalLabels} change={value=>change('goals',value)}/>
          <fieldset className="workspace-fieldset"><legend>Premiers domaines (facultatif)</legend>
            {domainStatus==='loading'&&<p role="status">Chargement des domaines…</p>}
            {domainStatus==='error'&&<><p role="alert" className="workspace-error">Les domaines sont momentanément indisponibles.</p>
              <button className="secondary" type="button" onClick={()=>setDomainReload(value=>value+1)}>Recharger les domaines</button></>}
            {domainStatus==='ready'&&(domains.length
              ?<div className="workspace-checkboxes">{domains.map(domain=><label key={domain.id}>
                <input type="checkbox" checked={draft.initialDomainIds.includes(domain.id)} disabled={draft.initialDomainIds.length>=maxInitialDomains&&!draft.initialDomainIds.includes(domain.id)} onChange={()=>change('initialDomainIds',toggled(draft.initialDomainIds,domain.id))}/>
                <span>{domain.name}</span>
              </label>)}</div>
              :<p>Aucun domaine n’a encore été créé.</p>)}
            {draft.initialDomainIds.length>=maxInitialDomains&&<p className="assist-note">La sélection est limitée à {maxInitialDomains} domaines.</p>}
            <Link to="/domains" className="text-button">{domains.length?'Gérer les domaines':'Créer un premier domaine'}</Link>
          </fieldset>
          {!saved.onboardingCompleted&&<button className="primary" type="button" disabled={newWorkspace||Boolean(issue)||phase==='saving'||phase==='conflict'}
            onClick={()=>void submit({...changes,onboardingCompleted:true})}>Terminer la configuration</button>}
        </div>
      </section>
      <section className="panel workspace-panel" aria-labelledby={prefix+'preferences'}>
        <div><p className="section-kicker">À ton rythme</p><h2 id={prefix+'preferences'}>Préférences d’apprentissage</h2></div>
        <Choices label="Formats préférés" hint="Si tu n’en choisis aucun, aucun format n’est privilégié."
          values={draft.formats} choices={formatLabels} change={value=>change('formats',value)}/>
        <div className="workspace-preferences-grid">
          <Selector id={prefix+'pace'} label="Rythme" value={draft.pace} choices={paceLabels} change={value=>change('pace',value)}/>
          <Selector id={prefix+'language'} label="Langue d’apprentissage" value={draft.language} choices={languageLabels} change={value=>change('language',value)}/>
          <Selector id={prefix+'detail'} label="Niveau de détail" value={draft.detail} choices={detailLabels} change={value=>change('detail',value)}/>
          <Selector id={prefix+'feedback'} label="Préférence de retour" value={draft.feedback} choices={feedbackLabels} change={value=>change('feedback',value)}/>
        </div>
        <p className="assist-note">Ces préférences n’activent pas à elles seules des formats ou des activités indisponibles dans le pilote.</p>
      </section>
    </div>
    <aside className="workspace-settings-column" aria-label="Liens et suggestions de l’espace">
      <section className="panel workspace-panel" aria-labelledby={prefix+'next'}>
        <div><p className="section-kicker">Pour commencer</p><h2 id={prefix+'next'}>Prochains pas</h2></div>
        {draft.startingLevel&&<p>Niveau choisi : <strong>{levelLabels[draft.startingLevel]}</strong>.</p>}
        {recommend.length?<ul className="workspace-suggestions">{recommend}</ul>:<p>Crée un domaine pour ton sujet ou importe une première source. Tu peux aussi choisir un objectif pour préciser la suggestion.</p>}
        {domainsSelected.length>0&&<p>Premiers domaines sélectionnés : <strong>{domainsSelected.map(domain=>domain.name).join(', ')}</strong>.</p>}
        <p className="assist-note">{paceHint[draft.pace]}{draft.formats.includes('text')?' Commence par un PDF ou un texte si tu veux privilégier la lecture.':''}</p>
        <div className="workspace-actions">
          <Link className="secondary" to="/domains">{domains.length?'Ouvrir les domaines':'Créer un domaine'}</Link>
          <Link className="secondary" to="/sources" search={{context:undefined}}>Importer une source</Link>
        </div>
      </section>
      <section className="panel workspace-panel" aria-labelledby={prefix+'library'}>
        <div><p className="section-kicker">Bibliothèque personnelle</p><h2 id={prefix+'library'}>Ton espace d’apprentissage</h2></div>
        <p>Retrouve tes contenus et tes sources ci-dessous. Le pilote ne calcule pas encore de progression.</p>
        <div className="workspace-actions"><Link className="text-button" to="/domains">Domaines et cours</Link>
          <Link className="text-button" to="/sources" search={{context:undefined}}>Sources documentaires</Link><Link className="text-button" to="/learning-activity">Historique d’activité</Link></div>
      </section>
      <WorkspaceExport/>
    </aside>
  </div>;
}

const paceHint:Record<WorkspaceFields['pace'],string>={
  flexible:'Avance quand tu as le temps.',gentle:'Commence par une petite séance.',regular:'Prévois un créneau régulier pour revenir au sujet.',intensive:'Répartis les sujets sur plusieurs séances rapprochées.',
};
function options<T extends string>(choices:Record<T,string>){
  return (Object.entries(choices) as [T,string][]).map(([value,label])=><option key={value} value={value}>{label}</option>);
}
function toggled<T extends string>(all:T[],value:T){return all.includes(value)?all.filter(item=>item!==value):[...all,value];}
function Choices<T extends string>({label,hint,choices,values,change}:{label:string;hint?:ReactNode;choices:Record<T,string>;values:T[];change:(value:T[])=>void}){
  return <fieldset className="workspace-fieldset"><legend>{label}</legend>
    {hint&&<p className="assist-note">{hint}</p>}
    <div className="workspace-checkboxes">{(Object.entries(choices) as [T,string][]).map(([value,text])=><label key={value}>
      <input type="checkbox" checked={values.includes(value)} onChange={()=>change(toggled(values,value))}/>
      <span>{text}</span>
    </label>)}</div>
  </fieldset>;
}
function Selector<T extends string>({id,label,value,choices,change}:{
  id:string;label:string;value:T;choices:Record<T,string>;change:(value:T)=>void;
}){
  return <div className="field"><label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={event=>change(event.currentTarget.value as T)}>{options(choices)}</select>
  </div>;
}
