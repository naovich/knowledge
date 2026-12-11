import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Link} from '@tanstack/react-router';
import {LearningPreferences} from './LearningPreferences';
import {createDomain,domainNameError,listDomains,maxDomainName,DomainApiError,type Domain} from './domain-model';

const stateKey='knowledge:onboarding:v1';
type State='new'|'preferences'|'domains'|'later-preferences'|'later-domains'|'done';

function readState():State{
  try{
    const value=localStorage.getItem(stateKey);
    if(value==='preferences'||value==='domains'||value==='later-preferences'||value==='later-domains'||value==='done')return value;
  }catch{/* Storage might be disabled in this browser. */}
  return 'new';
}

/** E16-US18: in Réglages the preferences have their own block, so the guide can leave them out (preferences=false). */
export function LocalOnboarding({preferences=true}:{preferences?:boolean}={}){
  const [step,setStep]=useState<State>(readState),[name,setName]=useState('');
  const [domains,setDomains]=useState<Domain[]|null>(null),[reload,retry]=useState(0),[busy,setBusy]=useState(false);
  const [loadError,setLoadError]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [remembered,setRemembered]=useState(true);
  const heading=useRef<HTMLHeadingElement>(null),focusOnChange=useRef(false),request=useRef<AbortController|null>(null);
  const id=useId();
  useEffect(()=>{
    if(focusOnChange.current){focusOnChange.current=false;heading.current?.focus();}
  },[step]);
  useEffect(()=>{
    if(step!=='domains')return;
    const c=new AbortController();
    setDomains(null);setLoadError('');
    void listDomains(c.signal).then(result=>{if(!c.signal.aborted)setDomains(result);})
      .catch(()=>{if(!c.signal.aborted)setLoadError('Impossible de lire les domaines existants.');});
    return ()=>c.abort();
  },[step,reload]);
  useEffect(()=>()=>request.current?.abort(),[]);

  function go(next:State){
    if(request.current)return;
    try{localStorage.setItem(stateKey,next);setRemembered(true);}
    catch{setRemembered(false);}
    focusOnChange.current=true;setStep(next);setError('');setNotice('');
    if(next!=='domains')setName('');
  }

  async function addDomain(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(step!=='domains'||request.current||!domains||loadError)return;
    const problem=domainNameError(name);
    if(problem){setError(problem);return;}
    const c=new AbortController();request.current=c;
    setBusy(true);setError('');setNotice('');
    try{
      const domain=await createDomain({name,description:'',goal:''},false,c.signal);
      if(!c.signal.aborted){
        setDomains(current=>[...(current??[]).filter(item=>item.id!==domain.id),domain]);
        setName('');setNotice('Domaine « '+domain.name+' » créé.');
      }
    }catch(cause){
      if(!c.signal.aborted){
        if(cause instanceof DomainApiError&&cause.code==='DUPLICATE_DOMAIN')
          setError('Un domaine porte déjà ce nom. Réutilise-le ou choisis un autre nom.');
        else setError('La création n’a pas été confirmée. Vérifie la liste avant de réessayer.');
        retry(value=>value+1);
      }
    }finally{
      if(request.current===c){request.current=null;if(!c.signal.aborted)setBusy(false);}
    }
  }

  const title=step==='preferences'?'1 sur 2 · Préférences et objectifs':step==='domains'?'2 sur 2 · Premiers domaines':'Configurer mes débuts';
  const deferred=step==='later-preferences'||step==='later-domains';
  return <section id="knowledge-onboarding" className="domains-card" aria-labelledby={id+'title'}>
    <h2 id={id+'title'} tabIndex={-1} ref={heading}>{title}</h2>
    {!remembered&&<p role="status">Ce navigateur ne conserve pas l’étape du guide. Les préférences sont enregistrées séparément.</p>}
    {(step==='new'||step==='done'||deferred)&&<>
      <p>{step==='done'?'Ce guide est terminé. Tu peux toujours revoir tes choix.':
        deferred?'Le guide est en pause. Les choix déjà enregistrés restent disponibles.':
        'Deux étapes facultatives : choisir tes objectifs et préférences, puis préparer tes premiers domaines.'}</p>
      <button type="button" onClick={()=>go(step==='later-domains'?'domains':'preferences')}>
        {deferred?'Reprendre le guide':step==='done'?'Revoir le guide':'Démarrer le guide'}
      </button>
    </>}
    {step==='preferences'&&<p>Tu peux choisir ton niveau, un ou plusieurs objectifs et tes préférences {preferences?'ci-dessous':'dans « Préférences d’apprentissage », plus haut'}. Les choix valides sont enregistrés au fur et à mesure.</p>}
    {preferences&&<div hidden={step==='domains'}><LearningPreferences defaultOpen/></div>}
    {step==='preferences'&&<div className="domains-actions">
      <button type="button" onClick={()=>go('domains')}>Continuer vers les domaines</button>
      <button type="button" onClick={()=>go('later-preferences')}>Reprendre plus tard</button>
    </div>}
    {step==='domains'&&<>
      <p>Un domaine regroupe tes cours autour d’un sujet. Tu peux réutiliser un domaine existant, créer le tien, ou terminer sans en ajouter.</p>
      {!domains&&!loadError&&<p role="status">Chargement des domaines…</p>}
      {loadError&&<p role="alert">{loadError} <button type="button" onClick={()=>retry(value=>value+1)}>Relire les domaines</button></p>}
      {domains&&(domains.length?<ul aria-label="Domaines existants">{domains.map(domain=><li key={domain.id}>
        <Link to="/domains" search={{domainId:domain.id,courseId:undefined}}>{domain.name}</Link>
      </li>)}</ul>:<p>Aucun domaine n’est encore enregistré.</p>)}
      <form className="domains-form" aria-label="Créer un premier domaine" onSubmit={event=>void addDomain(event)}>
        <label htmlFor={id+'name'}>Nom du premier domaine</label>
        <input id={id+'name'} maxLength={maxDomainName} value={name} disabled={busy}
          onChange={event=>{setName(event.currentTarget.value);setError('');}}/>
        <button type="submit" disabled={busy||!domains||!!loadError||!name.trim()}>{busy?'Création…':'Créer ce domaine'}</button>
      </form>
      {error&&<p role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      <div className="domains-actions">
        <button type="button" disabled={busy} onClick={()=>go('done')}>Terminer le guide</button>
        <button type="button" disabled={busy} onClick={()=>go('preferences')}>Revenir aux préférences</button>
        <button type="button" disabled={busy} onClick={()=>go('later-domains')}>Reprendre plus tard</button>
      </div>
    </>}
  </section>;
}
