import {useEffect,useId,useRef,useState} from 'react';
import {targetLevels} from './course-model';
import {readLearningPreferences,saveStartingLevel,type LearningPreferences as Preferences,type StartingLevel} from './learning-preferences-model';

const levels=Object.keys(targetLevels) as StartingLevel[];
const message=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer le niveau de départ.';
export function LearningPreferences(){
  const [open,setOpen]=useState(false),[reload,retry]=useState(0),[prefs,setPrefs]=useState<Preferences|null>(null);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [choice,setChoice]=useState<StartingLevel|null>(null);
  const [requiresRefresh,setRequiresRefresh]=useState(false);
  const saving=useRef<AbortController|null>(null);
  const title=useId(),field=useId();
  useEffect(()=>{
    if(!open||saving.current)return;
    const c=new AbortController();setError('');setNotice('');setPrefs(null);
    void readLearningPreferences(c.signal).then(p=>{
      if(!c.signal.aborted){setPrefs(p);setChoice(p.startingLevel);setRequiresRefresh(false);}
    }).catch(cause=>{if(!c.signal.aborted){setError(message(cause));setRequiresRefresh(true);}});
    return ()=>c.abort();
  },[open,reload]);
  useEffect(()=>()=>saving.current?.abort(),[]);
  function change(level:StartingLevel|null){
    if(!prefs||saving.current||requiresRefresh||level===prefs.startingLevel)return;
    const c=new AbortController();saving.current=c;
    setBusy(true);setError('');setNotice('');setChoice(level);
    void saveStartingLevel(level,prefs.revision,c.signal).then(next=>{
      if(!c.signal.aborted){setPrefs(next);setChoice(next.startingLevel);setNotice('Niveau de départ enregistré.');}
    }).catch(cause=>{
      if(!c.signal.aborted){setChoice(prefs.startingLevel);setRequiresRefresh(true);setError(message(cause));}
    }).finally(()=>{if(saving.current===c){saving.current=null;if(!c.signal.aborted)setBusy(false);}});
  }
  return <details className="domains-card learning-preferences" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Préférences d’apprentissage</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>Mes préférences</h2>
      <p>Ton niveau de départ est une préférence locale. Tu peux t’en servir comme suggestion pour un nouveau cours, sans changer les cours existants.</p>
      {prefs?<div className="domains-form" aria-busy={busy}>
        <label htmlFor={field}>Niveau de départ</label>
        <select id={field} disabled={busy||requiresRefresh} value={choice??''} onChange={event=>{
          const value=event.currentTarget.value as StartingLevel;
          change(levels.includes(value)?value:null);
        }}>
          <option value="">Non renseigné</option>
          {levels.map(value=><option key={value} value={value}>{targetLevels[value]}</option>)}
        </select>
        {(busy||notice)&&<p role="status">{busy?'Enregistrement…':notice}</p>}
      </div>:!error?<p role="status">Chargement des préférences…</p>:null}
      {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>retry(value=>value+1)}>Relire les préférences</button></div>}
    </section>}
  </details>;
}
