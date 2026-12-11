import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {targetLevels} from './course-model';
import {ChoiceChips} from '../ui/Workshop';
import {onPreferencesSaved,readLearningPreferences,saveLearningPreferences,goalLabels,studyLabels,type StudyField,type StudyChange,type LearningGoal,type LearningPreferences as Preferences,type LearningPreferencesChange,type StartingLevel} from './learning-preferences-model';

const levels=Object.keys(targetLevels) as StartingLevel[];
const goals=Object.keys(goalLabels) as LearningGoal[];
const studyFields:{field:StudyField;label:string;defaultLabel:string}[]=[
  {field:'format',label:'Format de révision préféré',defaultLabel:'Sans préférence (adaptatif proposé)'},
  {field:'pace',label:'Durée de séance préférée',defaultLabel:'Sans préférence (15 min comme repère)'},
  {field:'language',label:'Langue d’apprentissage préférée',defaultLabel:'Sans préférence (langue du contenu)'},
  {field:'detail',label:'Niveau de détail préféré',defaultLabel:'Sans préférence (standard)'},
  {field:'feedback',label:'Moment du retour préféré',defaultLabel:'Sans préférence (selon l’exercice)'},
];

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
  // A choice saved by another card on this page (the gamification theme) moves this card to the new revision.
  useEffect(()=>onPreferencesSaved(saved=>{
    if(saving.current)return;
    setPrefs(current=>{
      if(!current||saved.revision<=current.revision)return current;
      setChoice(saved.startingLevel);setChosenGoals(saved.goals);return saved;
    });
  }),[]);
  function change(value:LearningPreferencesChange){
    if(!prefs||saving.current||requiresRefresh)return;
    const c=new AbortController();saving.current=c;
    setBusy(true);setError('');setNotice('');
    if(value.startingLevel!==undefined)setChoice(value.startingLevel);
    if(value.goals)setChosenGoals(value.goals);
    void saveLearningPreferences(value,prefs.revision,c.signal).then(next=>{
      if(!c.signal.aborted){setPrefs(next);setChoice(next.startingLevel);setChosenGoals(next.goals);
        setNotice(value.study?'Préférences de séance enregistrées.':value.goals?'Objectifs d’apprentissage enregistrés.':'Niveau de départ enregistré.');}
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
        {/* E16-US18: goals as chips (the checkbox list was squeezed letter by letter in narrow layouts). */}
        <ChoiceChips legend="Objectifs d’apprentissage" disabled={busy||requiresRefresh} value={chosenGoals}
          options={goals.map(goal=>({value:goal,label:goalLabels[goal]}))}
          onChange={goal=>change({goals:chosenGoals.includes(goal)?chosenGoals.filter(value=>value!==goal):[...chosenGoals,goal]})}>
          <p className="muted">Choisis un ou plusieurs objectifs. Tu peux aussi n’en définir aucun.</p>
          {!chosenGoals.length&&<p>Aucun objectif renseigné.</p>}
        </ChoiceChips>
        <fieldset disabled={busy||requiresRefresh}>
          <legend>Préférences de séance</legend>
          <p>Le format préféré est une suggestion. La langue, le détail et le moment du retour sont des repères : ils ne traduisent pas les cours et ne modifient pas les exercices existants.</p>
          {studyFields.map(setting=><div key={setting.field}>
            <label htmlFor={field+'-'+setting.field}>{setting.label}</label>
            <select id={field+'-'+setting.field} value={prefs.study?.[setting.field]??''} onChange={event=>{
              const candidate=event.currentTarget.value;
              if(!candidate||Object.hasOwn(studyLabels[setting.field],candidate))
                change({study:{[setting.field]:candidate||null} as StudyChange});
            }}>
              <option value="">{setting.defaultLabel}</option>
              {Object.entries(studyLabels[setting.field]).map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select>
          </div>)}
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
