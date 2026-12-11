import {useEffect,useId,useRef,useState} from 'react';
import {Link} from '@tanstack/react-router';
import {targetLevels} from './course-model';
import {ChoiceChips,ChoiceTiles,type Tile} from '../ui/Workshop';
import {BookOpenCheck,Brain,Clock3,Clock,Hourglass,Layers,ListOrdered,MessageSquareText,Shuffle,Sparkles,Timer,Zap} from 'lucide-react';
import {onPreferencesSaved,readLearningPreferences,saveLearningPreferences,goalLabels,studyLabels,type StudyField,type StudyChange,type LearningGoal,type LearningPreferences as Preferences,type LearningPreferencesChange,type StartingLevel} from './learning-preferences-model';

const levels=Object.keys(targetLevels) as StartingLevel[];
const goals=Object.keys(goalLabels) as LearningGoal[];
type Part='all'|'learning'|'revision';
const studyFields:{field:StudyField;label:string;part:Exclude<Part,'all'>;none:string}[]=[
  {field:'format',label:'Format de révision préféré',part:'revision',none:'Adaptatif proposé par défaut.'},
  {field:'pace',label:'Durée de séance préférée',part:'revision',none:'15 minutes comme repère.'},
  {field:'feedback',label:'Moment du retour préféré',part:'revision',none:'Selon l’exercice.'},
  {field:'language',label:'Langue d’apprentissage préférée',part:'learning',none:'La langue du contenu.'},
  {field:'detail',label:'Niveau de détail préféré',part:'learning',none:'Le niveau standard.'},
];
// E16-US17: every choice says what it changes, and the session choices are illustrated.
const studyHints:{[K in StudyField]:Record<string,{hint:string;icon?:typeof Clock}>}={
  format:{adaptive:{hint:'Les formats alternent selon tes réponses.',icon:Shuffle},flashcard:{hint:'Une question, puis tu retournes la carte.',icon:Layers},
    ordered_steps:{hint:'Tu remets des étapes dans l’ordre.',icon:ListOrdered},open_question:{hint:'Tu rédiges ta réponse.',icon:MessageSquareText},
    quiz_single_choice:{hint:'Une seule bonne réponse parmi plusieurs.',icon:BookOpenCheck}},
  pace:{short:{hint:'Quelques notions, pour une pause.',icon:Zap},regular:{hint:'Une séance type.',icon:Clock3},extended:{hint:'Pour reprendre un chapitre.',icon:Hourglass}},
  language:{fr:{hint:'L’assistant répond de préférence en français.'},en:{hint:'L’assistant répond de préférence en anglais.'},es:{hint:'L’assistant répond de préférence en espagnol.'}},
  detail:{concise:{hint:'L’essentiel, en peu de mots.'},standard:{hint:'L’équilibre par défaut.'},detailed:{hint:'Plus d’exemples et de nuances.'}},
  feedback:{step:{hint:'Tu vois la correction tout de suite.',icon:Timer},end:{hint:'Tu enchaînes, le bilan vient à la fin.',icon:Brain}},
};
const levelHints:Record<StartingLevel,string>={beginner:'Les nouveaux cours partent des bases.',intermediate:'Les nouveaux cours supposent les bases acquises.',
  advanced:'Les nouveaux cours passent vite sur les fondamentaux.',expert:'Les nouveaux cours visent les cas pointus.'};

const message=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer les préférences d’apprentissage.';
export function LearningPreferences({defaultOpen=false,part='all',bare=false}:{defaultOpen?:boolean;part?:Part;bare?:boolean}={}){
  const [open,setOpen]=useState(defaultOpen||bare),[reload,retry]=useState(0),[prefs,setPrefs]=useState<Preferences|null>(null);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [choice,setChoice]=useState<StartingLevel|null>(null),[chosenGoals,setChosenGoals]=useState<LearningGoal[]>([]);
  const [requiresRefresh,setRequiresRefresh]=useState(false);
  const saving=useRef<AbortController|null>(null);
  const title=useId();
  // A session choice shows at once; it falls back to the saved value when the save settles, whether it worked or not.
  const [pendingStudy,setPendingStudy]=useState<Partial<Record<StudyField,string>>>({});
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
    }).finally(()=>{if(saving.current===c){saving.current=null;setPendingStudy({});if(!c.signal.aborted)setBusy(false);}});
  }
  const shows=(which:Exclude<Part,'all'>)=>part==='all'||part===which;
  const heading=part==='revision'?'Mes préférences de séance':'Mes préférences';
  const content=open&&<section aria-labelledby={title}>
      <h2 id={title}>{heading}</h2>
      {shows('learning')&&<p>Ton niveau de départ est une préférence locale. Tu peux t’en servir comme suggestion pour un nouveau cours, sans changer les cours existants.</p>}
      {shows('revision')&&!shows('learning')&&<p>Le format préféré est une suggestion. Il ne modifie ni les exercices existants ni une séance en cours.</p>}
      {prefs?<div className="domains-form" aria-busy={busy}>
        {shows('learning')&&<>
          <ChoiceTiles legend="Niveau de départ" compact disabled={busy||requiresRefresh} value={(choice??'') as StartingLevel|''}
            options={[{value:'' as const,label:'Non renseigné',hint:'Chaque nouveau cours te demande son niveau.'},
              ...levels.map(value=>({value,label:targetLevels[value],hint:levelHints[value]}))]}
            onChange={value=>change({startingLevel:value&&levels.includes(value)?value:null})}/>
          {/* E16-US18: goals as chips (the checkbox list was squeezed letter by letter in narrow layouts). */}
          <ChoiceChips legend="Objectifs d’apprentissage" disabled={busy||requiresRefresh} value={chosenGoals}
            options={goals.map(goal=>({value:goal,label:goalLabels[goal]}))}
            onChange={goal=>change({goals:chosenGoals.includes(goal)?chosenGoals.filter(value=>value!==goal):[...chosenGoals,goal]})}>
            <p className="muted">Choisis un ou plusieurs objectifs. Tu peux aussi n’en définir aucun.</p>
            {!chosenGoals.length&&<p>Aucun objectif renseigné.</p>}
          </ChoiceChips>
        </>}
        <div className="settings-choices" role="group" aria-label={part==='learning'?'Préférences d’apprentissage':'Préférences de séance'}>
          {part==='all'&&<p>Le format préféré est une suggestion. La langue, le détail et le moment du retour sont des repères : ils ne traduisent pas les cours et ne modifient pas les exercices existants.</p>}
          {part==='learning'&&<p>La langue et le niveau de détail sont des repères : ils ne traduisent pas les cours et ne modifient pas les exercices existants.</p>}
          {studyFields.filter(setting=>shows(setting.part)).map(setting=><StudyChoice key={setting.field} setting={setting}
            value={pendingStudy[setting.field]??(prefs.study?.[setting.field]??'') as string} disabled={busy||requiresRefresh}
            onChange={candidate=>{
              if((!candidate||Object.hasOwn(studyLabels[setting.field],candidate))&&!saving.current&&!requiresRefresh){
                setPendingStudy({[setting.field]:candidate});
                change({study:{[setting.field]:candidate||null} as StudyChange});
              }
            }}/>)}
        </div>
        {shows('learning')&&prefs.goals.length>0&&<section aria-labelledby={title+'-next'}>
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
    </section>;
  if(bare)return <div className="learning-preferences">{content}</div>;
  return <details className="domains-card learning-preferences" open={defaultOpen?open:undefined} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Préférences d’apprentissage</summary>
    {content}
  </details>;
}

function StudyChoice({setting,value,disabled,onChange}:{setting:(typeof studyFields)[number];value:string;disabled:boolean;onChange:(value:string)=>void}){
  const labels=studyLabels[setting.field] as Record<string,string>;
  const options:Tile<string>[]=[{value:'',label:'Sans préférence',hint:setting.none,icon:Sparkles},
    ...Object.entries(labels).map(([option,label])=>({value:option,label,hint:studyHints[setting.field][option]?.hint,icon:studyHints[setting.field][option]?.icon}))];
  return <ChoiceTiles legend={setting.label} compact={setting.field!=='format'} disabled={disabled} value={value} options={options} onChange={onChange}/>;
}
