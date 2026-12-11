import {useEffect,useRef,useState} from 'react';
import {ChoiceTiles} from '../ui/Workshop';
import {Compass,Rocket,Sprout,Trophy} from 'lucide-react';
import {themeIds,themeOf,themes,type GamificationTheme} from './gamification-theme';
import {onPreferencesSaved,readLearningPreferences,saveLearningPreferences,type LearningPreferences} from './learning-preferences-model';

const themeIcons:Record<GamificationTheme,typeof Trophy>={classic:Trophy,adventure:Compass,space:Rocket,garden:Sprout};

/** E16-US18: the game theme (grades, badges and quests names) is a setting: chips in Réglages instead of a list in « Mon espace ». */
export function GamificationThemePicker(){
  const [prefs,setPrefs]=useState<LearningPreferences|null>(null),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
  const saving=useRef<AbortController|null>(null);
  const keepNewer=(value:LearningPreferences)=>setPrefs(current=>!current||value.revision>=current.revision?value:current);
  useEffect(()=>{
    const c=new AbortController();
    void readLearningPreferences(c.signal).then(value=>{if(!c.signal.aborted){setError('');keepNewer(value);}})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Préférences indisponibles.');});
    const stop=onPreferencesSaved(keepNewer);
    return ()=>{c.abort();stop();};
  },[attempt]);
  useEffect(()=>()=>saving.current?.abort(),[]);
  const theme=themeOf(prefs?.theme);
  async function choose(next:GamificationTheme){
    if(!prefs||saving.current||next===theme)return;
    const c=new AbortController();saving.current=c;setBusy(true);setMessage('');
    try{
      const saved=await saveLearningPreferences({theme:next},prefs.revision,c.signal);
      if(!c.signal.aborted){keepNewer(saved);setMessage('Thème « '+themes[themeOf(saved.theme)].name+' » enregistré.');}
    }catch(cause){
      if(!c.signal.aborted){setMessage(cause instanceof Error?cause.message:'Le thème n’a pas pu être enregistré.');setAttempt(n=>n+1);}
    }finally{if(saving.current===c){saving.current=null;setBusy(false);}}
  }
  return <section aria-labelledby="settings-game">
    <h2 id="settings-game">Univers du jeu</h2>
    <p className="muted">Il change les noms des grades, des badges, des quêtes et des boss, jamais les règles.</p>
    {error&&!prefs?<p role="alert">{error} <button type="button" className="secondary" onClick={()=>setAttempt(n=>n+1)}>Réessayer</button></p>
      :<ChoiceTiles legend="Thème de gamification" disabled={!prefs||busy} value={theme}
        options={themeIds.map(id=>({value:id,label:themes[id].name,hint:themes[id].story,icon:themeIcons[id],
          preview:<span className={'game-preview is-'+id}><span>{themes[id].grades[1]??themes[id].grades[0]}</span><small>{themes[id].boss}</small></span>}))}
        onChange={value=>void choose(value)}/>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
