import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {targetLevels} from './course-model';
import {readLearningPreferences,saveLearningPreferences,goalLabels,type LearningGoal,type LearningPreferences as Preferences,type StartingLevel} from './learning-preferences-model';

const levels=Object.keys(targetLevels) as StartingLevel[];
const goals=Object.keys(goalLabels) as LearningGoal[];
const message=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les préférences d’apprentissage.';
export function LearningPreferences({defaultOpen=false}:{defaultOpen?:boolean}={}){
  const [open,setOpen]=useState(defaultOpen),[reload,retry]=useState(0),[prefs,setPrefs]=useState<Preferences|null>(null);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [choice,setChoice]=useState<StartingLevel|null>(null),[chosenGoals,setChosenGoals]=useState<LearningGoal[]>([]);
  const [requiresRefresh,setRequiresRefresh]=useState(false);
  const saving=useRef<AbortController|null>(null);
  const title=useId(),field=useId();
  useEffect(()=>{
    if(!open||saving.current)return;
    const c=new AbortController();setError('');setNotice('');setPrefs(null);
    void readLearningPreferences(c.signal).then(p=>{
      if(!c.signal.aborted){setPrefs(p);setChoice(p.startingLevel);setChosenGoals(p.goals);setRequiresRefresh(false);}
    }).catch(cause=>{if(!c.signal.aborted){setError(message(cause));setRequiresRefresh(true);}});
    return ()=>c.abort();
  },[open,reload]);
  useEffect(()=>()=>saving.current?.abort(),[]);
  function change(value:{startingLevel?:StartingLevel|null;goals?:LearningGoal[]}){
    if(!prefs||saving.current||requiresRefresh)return;
    const c=new AbortController();saving.current=c;
    setBusy(true);setError('');setNotice('');
    if(value.startingLevel!==undefined)setChoice(value.startingLevel);
    if(value.goals)setChosenGoals(value.goals);
    void saveLearningPreferences(value,prefs.revision,c.signal).then(next=>{
      if(!c.signal.aborted){setPrefs(next);setChoice(next.startingLevel);setChosenGoals(next.goals);
        setNotice(value.goals?'Objectifs d’apprentissage enregistrés.':'Niveau de départ enregistré.');}
    }).catch(cause=>{
      if(!c.signal.aborted){setChoice(prefs.startingLevel);setChosenGoals(prefs.goals);setRequiresRefresh(true);setError(message(cause));}
    }).finally(()=>{if(saving.current===c){saving.current=null;if(!c.signal.aborted)setBusy(false);}});
  }
  return <details className="domains-card learning-preferences" open={defaultOpen?open:undefined} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Préférences d’apprentissage</summary>
    {open&&<section aria-labelledby={title}>
      <h2 id={title}>Mes préférences</h2>
      <p>Ton niveau de départ est une préférence locale. Tu peux t’en servir comme suggestion pour un nouveau cours, sans changer les cours existants.</p>
      {prefs?<div className="domains-form" aria-busy={busy}>
        <label htmlFor={field}>Niveau de départ</label>
        <select id={field} disabled={busy||requiresRefresh} value={choice??''} onChange={event=>{
          const value=event.currentTarget.value as StartingLevel;
          change({startingLevel:levels.includes(value)?value:null});
        }}>
          <option value="">Non renseigné</option>
          {levels.map(value=><option key={value} value={value}>{targetLevels[value]}</option>)}
        </select>
        <fieldset disabled={busy||requiresRefresh}>
          <legend>Objectifs d’apprentissage</legend>
          <p>Choisis un ou plusieurs objectifs. Tu peux aussi n’en définir aucun.</p>
          {goals.map(goal=><label key={goal}><input type="checkbox" checked={chosenGoals.includes(goal)} onChange={event=>{
            change({goals:event.currentTarget.checked?[...chosenGoals,goal]:chosenGoals.filter(value=>value!==goal)});
          }}/> {goalLabels[goal]}</label>)}
          {!chosenGoals.length&&<p>Aucun objectif renseigné.</p>}
        </fieldset>
        {prefs.goals.length>0&&<section aria-labelledby={title+'-next'}>
          <h3 id={title+'-next'}>Pistes pour commencer</h3>
          <ul>{prefs.goals.map(goal=><li key={goal}>
            {goal==='exam'?<Link to="/revision" hash="plan-examen" search={{courseId:undefined}}>Préparer une révision avant examen</Link>:
              goal==='maintenance'?<Link to="/revision" search={{courseId:undefined}}>Consulter les prochaines révisions</Link>:
              goal==='work'?<Link to="/domains" hash="knowledge-domains-title" search={{domainId:undefined,courseId:undefined}}>Choisir un domaine lié à mon travail</Link>:
              goal==='project'?<Link to="/domains" hash="knowledge-domains-title" search={{domainId:undefined,courseId:undefined}}>Choisir ou créer un domaine pour mon projet</Link>:
              <Link to="/domains" hash="knowledge-domains-title" search={{domainId:undefined,courseId:undefined}}>Explorer les domaines de la bibliothèque</Link>}
          </li>)}</ul>
        </section>}
        {(busy||notice)&&<p role="status">{busy?'Enregistrement…':notice}</p>}
      </div>:!error?<p role="status">Chargement des préférences…</p>:null}
      {error&&<div role="alert"><p>{error}</p><button type="button" onClick={()=>retry(value=>value+1)}>Relire les préférences</button></div>}
    </section>}
  </details>;
}
