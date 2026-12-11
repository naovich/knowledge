import {Link} from '@tanstack/react-router';
import {useEffect,useId,useRef,useState} from 'react';
import {domainRequest} from './domain-model';
import {softStreak,streakPause} from './streak-model';
import {badges,dailyQuests,type LastAction,type RuleCounts} from './gamification-model';
import {badgeName,gradeFor,gradeStart,themeIds,themeOf,themes,type GamificationTheme} from './gamification-theme';
import {onPreferencesSaved,readLearningPreferences,saveLearningPreferences,type LearningPreferences} from './learning-preferences-model';

/** E14-US01: what /api/progress/xp returns (derived from real activity, never stored). */
export type ExperiencePointsData={
  model:'xp-v1';total:number;level:number;intoLevel:number;perLevel:number;
  rules:{id:'exercise'|'success'|'read'|'mastered'|'boss';label:string;points:number;count:number;xp:number}[];
  recent:{at:string;notionId:string;title:string;xp:number}[];
  /** E14-US05: dates of the actions that count, for the soft streak. */
  activity:string[];
  /** E14-US03: the actions of the last 48 hours, for today's quests. */
  lastActions:LastAction[];
  /** E14-US04: chapter bosses beaten, newest first. */
  bosses?:{chapterId:string;chapter:string;courseId:string;domainId:string;at:string;score:number;total:number}[];
};
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const stamp=(value:string)=>{const parsed=new Date(value);return Number.isFinite(parsed.getTime())?date.format(parsed):'Date indisponible';};

/**
 * E14-US01: experience points earned by useful learning actions, with the rules that grant them shown beside the
 * total. Loads on its own: unavailable, it never blocks the rest of the space.
 */
/** E16-US18: in Progrès › Historique, the streak, quests and badges are already shown above: « history » leaves them out. */
export function ExperiencePoints({variant='full'}:{variant?:'full'|'history'}={}){
  const id=useId();
  const [data,setData]=useState<ExperiencePointsData|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setData(null);setError('');
    void domainRequest<ExperiencePointsData>('/api/progress/xp',c.signal).then(value=>{if(!c.signal.aborted)setData(value);})
      .catch(cause=>{if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'Points d’expérience indisponibles.');});
    return ()=>c.abort();
  },[attempt]);
  // E14-US07: the chosen theme lives in the learning preferences, so it follows the learner across tabs and reloads.
  const [prefs,setPrefs]=useState<LearningPreferences|null>(null),[prefsError,setPrefsError]=useState('');
  const [themeBusy,setThemeBusy]=useState(false),[themeMessage,setThemeMessage]=useState('');
  const reading=useRef<AbortController|null>(null),saving=useRef<AbortController|null>(null);
  // Never step back to an older revision, whichever request answers last.
  const keepNewer=(value:LearningPreferences)=>setPrefs(current=>!current||value.revision>=current.revision?value:current);
  function readPrefs(){
    reading.current?.abort();
    const c=new AbortController();reading.current=c;
    void readLearningPreferences(c.signal).then(value=>{if(!c.signal.aborted){setPrefsError('');keepNewer(value);}})
      .catch(cause=>{if(!c.signal.aborted)setPrefsError(cause instanceof Error?cause.message:'Préférences indisponibles.');});
  }
  useEffect(()=>{if(!saving.current)readPrefs();},[attempt]);
  useEffect(()=>{
    const stop=onPreferencesSaved(keepNewer);
    return ()=>{stop();reading.current?.abort();saving.current?.abort();};
  },[]);
  const theme:GamificationTheme=themeOf(prefs?.theme);
  const words=themes[theme];
  async function chooseTheme(next:GamificationTheme){
    if(!prefs||saving.current||next===theme)return;
    reading.current?.abort();
    const c=new AbortController();saving.current=c;
    setThemeBusy(true);setThemeMessage('');
    try{
      const saved=await saveLearningPreferences({theme:next},prefs.revision,c.signal);
      if(!c.signal.aborted){keepNewer(saved);setThemeMessage('Thème « '+themes[themeOf(saved.theme)].name+' » enregistré.');}
    }catch(cause){
      if(c.signal.aborted)return;
      setThemeMessage(cause instanceof Error?cause.message:'Le thème n’a pas pu être enregistré.');
      // A choice made in another tab wins: reread it so the next change starts from the current revision.
      saving.current=null;readPrefs();
    }finally{if(saving.current===c)saving.current=null;if(!c.signal.aborted)setThemeBusy(false);}
  }
  // Activity done in another tab shows up when the learner comes back to this space.
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')setAttempt(n=>n+1);};
    document.addEventListener('visibilitychange',refresh);
    return ()=>document.removeEventListener('visibilitychange',refresh);
  },[]);
  // The streak depends on the local day: recompute it when the day changes while the page stays open.
  const [,setDay]=useState(0);
  useEffect(()=>{
    const now=new Date(),next=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,0,0,5);
    const timer=setTimeout(()=>setDay(n=>n+1),next.getTime()-now.getTime());
    return ()=>clearTimeout(timer);
  });
  const remaining=data?data.perLevel-data.intoLevel:0;
  const streak=data?softStreak(data.activity??[]):null;
  const counts:RuleCounts|null=data?{exercise:0,success:0,read:0,mastered:0,boss:0,...Object.fromEntries(data.rules.map(rule=>[rule.id,rule.count]))}:null;
  const earned=counts&&streak?badges(counts,streak):[];
  const quests=data?dailyQuests(data.lastActions??[]):[];
  const grade=data?gradeFor(theme,data.level):null;
  const earnedCount=earned.filter(badge=>badge.earned).length;
  return <section className="domains-card card experience-points" aria-labelledby={id+'title'}><h2 id={id+'title'}>Points d’expérience</h2>
    {!data&&!error&&<p role="status">Calcul des points d’expérience…</p>}
    {error&&<><p role="alert">{error}</p><button type="button" onClick={()=>setAttempt(n=>n+1)}>Réessayer</button></>}
    {data&&<>
      <p className="learning-theme-story">{words.story}</p>
      <p><strong>{data.total} XP</strong> · niveau {data.level}</p>
      <p>Grade : <strong>{grade!.name}</strong> (thème « {words.name} »)</p>
      <progress max={data.perLevel} value={data.intoLevel} aria-label={'Progression vers le niveau '+(data.level+1)}>{data.intoLevel} / {data.perLevel}</progress>
      <p>Encore {remaining} XP pour atteindre le niveau {data.level+1} (un niveau tous les {data.perLevel} XP).
        {' '}{grade!.next?'Prochain grade : '+grade!.next.name+' au niveau '+grade!.next.level+'.':'Tu as atteint le plus haut grade du thème.'}</p>
      <p><Link to="/carte" search={{}}>{words.openMap}</Link></p>
      {variant==='full'&&<div className="learning-theme">
        <label>Thème de gamification{' '}
          <select value={theme} disabled={!prefs||themeBusy} onChange={event=>void chooseTheme(themeOf(event.target.value))}>
            {themeIds.map(themeId=><option key={themeId} value={themeId}>{themes[themeId].name}</option>)}
          </select>
        </label>
        {themeMessage&&<p role="status">{themeMessage}</p>}
        {prefsError&&!prefs&&<p role="alert">Le thème choisi n’a pas pu être lu ({prefsError}) : le thème classique est affiché.
          {' '}<button type="button" onClick={readPrefs}>Réessayer</button></p>}
        <details><summary>Grades du thème « {words.name} »</summary>
          <ol>{words.grades.map((name,index)=><li key={name}>{name} · dès le niveau {gradeStart(index,words.gradeEvery)}{index===grade!.index?' (ton grade)':''}</li>)}</ol>
          <p>Un nouveau grade tous les {words.gradeEvery} niveaux. Le thème change les noms des grades, des badges, des quêtes et des boss,
            jamais les règles : les mêmes actions rapportent les mêmes points dans tous les thèmes.</p>
        </details>
      </div>}
      <details><summary>Comment gagner des XP</summary>
        <table><caption>Règles d’obtention et points gagnés</caption>
          <thead><tr><th scope="col">Action</th><th scope="col">Points</th><th scope="col">Nombre</th><th scope="col">Gagné</th></tr></thead>
          <tbody>{data.rules.map(rule=><tr key={rule.id}><th scope="row">{rule.label}</th><td>+{rule.points}</td><td>{rule.count}</td><td>{rule.xp} XP</td></tr>)}</tbody>
        </table>
        <p>Les points viennent seulement de ton activité réelle sur les notions de ta bibliothèque : ouvrir une page n’en rapporte pas,
          et une notion supprimée retire ses points. Un exercice simulé ne rapporte pas de points.</p>
      </details>
      {variant==='full'&&streak&&<div className="learning-streak">
        <h3>Série souple</h3>
        <p><strong>{streak.current} jour{streak.current>1?'s':''} actif{streak.current>1?'s':''}</strong> dans ta série · record : {streak.best} jour{streak.best>1?'s':''}</p>
        <p>{streak.activeToday?'Tu as déjà appris aujourd’hui : ta série est à jour.'
          :streak.keepBy==='today'?'Fais une révision ou marque une notion comme lue aujourd’hui pour garder ta série.'
          :streak.keepBy==='tomorrow'?'Ta série tient : apprends aujourd’hui pour l’allonger, ou au plus tard demain pour la garder.'
          :streak.best>0?'Ta série s’est arrêtée : une activité aujourd’hui en commence une nouvelle.':'Fais une première révision pour commencer une série.'}</p>
        <details><summary>Règle de la série</summary>
          <p>Un jour compte quand tu termines au moins un exercice de révision ou marques une notion comme lue (heure locale).
            {' '}{streakPause} jour de pause est toléré entre deux jours actifs ; deux jours sans activité de suite arrêtent la série.
            Les jours de pause ne s’ajoutent pas au compteur. Supprimer une notion n’efface pas tes jours de révision.</p>
        </details>
      </div>}
      {variant==='full'&&<div className="learning-quests">
        <h3>{words.quests}</h3>
        <ul>{quests.map(quest=><li key={quest.id}>{quest.done?'Accomplie · ':''}{quest.label} : {quest.value} / {quest.target}</li>)}</ul>
        <p>{quests.every(quest=>quest.done)?'Toutes les quêtes du jour sont accomplies. Reviens demain pour de nouvelles quêtes.'
          :'Les quêtes comptent tes actions d’aujourd’hui (heure locale) et repartent de zéro à minuit.'}</p>
      </div>}
      {variant==='full'&&<div className="learning-badges">
        <h3>{words.badges}</h3>
        <p>{earnedCount} badge{earnedCount>1?'s':''} obtenu{earnedCount>1?'s':''} sur {earned.length}.</p>
        <ul>{earned.map(badge=><li key={badge.id}><strong>{badgeName(theme,badge.id,badge.name)}</strong> · {badge.earned?'obtenu':'à obtenir ('+badge.value+' / '+badge.target+')'} · {badge.rule}</li>)}</ul>
      </div>}
      {!!data.bosses?.length&&<details className="learning-bosses"><summary>{words.bossesBeaten} ({data.rules.find(rule=>rule.id==='boss')?.count??data.bosses.length})</summary>
        <ul>{data.bosses.map(boss=><li key={boss.chapterId}>{boss.chapter} · {boss.score} sur {boss.total} · {stamp(boss.at)}</li>)}</ul>
      </details>}
      {data.recent.length>0?<details><summary>Derniers gains ({data.recent.length})</summary>
        <ul>{data.recent.map((gain,index)=><li key={gain.notionId+gain.at+index}>+{gain.xp} XP · {gain.title} · {stamp(gain.at)}</li>)}</ul>
      </details>:<p>Termine un premier exercice de révision pour gagner tes premiers XP.</p>}
    </>}
  </section>;
}
