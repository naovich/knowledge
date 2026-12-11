import {Link} from '@tanstack/react-router';
import {Crown,Flame,History,Map as MapIcon,Medal,ShoppingBag,Sparkles,Swords} from 'lucide-react';
import {useEffect,useState} from 'react';
import {domainRequest} from '../domains/domain-model';
import type {ExperiencePointsData} from '../domains/ExperiencePoints';
import {badges,dailyQuests,type RuleCounts} from '../domains/gamification-model';
import {badgeName,gradeFor,themeOf,themes,type GamificationTheme} from '../domains/gamification-theme';
import {onPreferencesSaved,readLearningPreferences} from '../domains/learning-preferences-model';
import {Decorations,Shop} from '../domains/Shop';
import {softStreak} from '../domains/streak-model';
import {useFeatureEnabled} from '../domains/feature-flags';
import {EmptyState,ErrorState,LoadingState} from '../ui/States';
import {SkyArt,StarDot} from '../ui/Sky';
import {courseToResume,coursesOf,loadProgressMap,plural,useLoad,type CourseSummary} from '../ui/data';
import {pathStations,stationLabel} from './path-model';
import {ProgressHistory} from './ProgressHistory';
import './progress.css';

export type ProgressTab='chemin'|'badges'|'boutique'|'historique';
export const readProgressSearch=(raw:Record<string,unknown>):{tab?:ProgressTab;courseId?:string}=>({
  ...(raw.tab==='badges'||raw.tab==='boutique'||raw.tab==='historique'?{tab:raw.tab}:{}),
  ...(typeof raw.courseId==='string'&&/^[a-f0-9-]{36}$/.test(raw.courseId)?{courseId:raw.courseId}:{}),
});

function useTheme(){
  const [theme,setTheme]=useState<GamificationTheme>('classic');
  useEffect(()=>{
    const c=new AbortController();
    void readLearningPreferences(c.signal).then(value=>{if(!c.signal.aborted)setTheme(themeOf(value.theme));}).catch(()=>{});
    const stop=onPreferencesSaved(value=>setTheme(themeOf(value.theme)));
    return ()=>{c.abort();stop();};
  },[]);
  return theme;
}

/** E16-US09: progress that makes you want to go on. Level, XP, streak and quests on top; the path, badges and shop below. */
export function ProgressPage({tab='chemin',courseId}:{tab?:ProgressTab;courseId?:string}){
  const theme=useTheme(),words=themes[theme];
  const [xp,reloadXp]=useLoad(signal=>domainRequest<ExperiencePointsData>('/api/progress/xp',signal));
  const tabs:Array<{id:ProgressTab;label:string;icon:typeof MapIcon}>=[
    {id:'chemin',label:'Chemin',icon:MapIcon},{id:'badges',label:words.badges,icon:Medal},{id:'boutique',label:'Boutique',icon:ShoppingBag},
    {id:'historique',label:'Historique',icon:History}];
  return <div className="page progress-page" data-theme={theme}>
    <header className="progress-head"><h1>Progrès</h1><Decorations where="Progrès"/></header>
    {xp.state==='ready'?<ProgressSummary data={xp.value} theme={theme}/>:xp.state==='loading'?<LoadingState>Calcul de tes progrès…</LoadingState>:<ErrorState retry={reloadXp}>{xp.message}</ErrorState>}
    <nav className="progress-tabs" aria-label="Sections des progrès">
      {tabs.map(item=><Link key={item.id} to="/progres" search={{tab:item.id==='chemin'?undefined:item.id,courseId}}
        activeOptions={{explicitUndefined:true}} className={tab===item.id?'is-selected':undefined}><item.icon aria-hidden="true"/>{item.label}</Link>)}
    </nav>
    {tab==='chemin'&&<ProgressPath theme={theme} courseId={courseId}/>}
    {tab==='badges'&&<BadgeGrid data={xp.state==='ready'?xp.value:null} theme={theme}/>}
    {tab==='boutique'&&<Shop/>}
    {tab==='historique'&&<ProgressHistory/>}
  </div>;
}

function ProgressSummary({data,theme}:{data:ExperiencePointsData;theme:GamificationTheme}){
  const words=themes[theme],grade=gradeFor(theme,data.level),streak=softStreak(data.activity??[]);
  const quests=dailyQuests(data.lastActions??[]),done=quests.filter(quest=>quest.done).length;
  const percent=data.perLevel?Math.round(data.intoLevel/data.perLevel*100):0;
  return <section className="sky progress-summary" aria-label="Résumé de tes progrès">
    <SkyArt seed={'progress-'+theme} stars={8} lit={Math.min(8,data.level)} width={1000} height={240} compact/>
    <div className="progress-summary-grid">
      <div><span className="eyebrow">{grade.name}</span><strong className="progress-big">Niveau {data.level}</strong>
        <span className="progress-xp" role="img" aria-label={data.intoLevel+' XP sur '+data.perLevel+' vers le niveau '+(data.level+1)}><i style={{width:percent+'%'}}/></span>
        <small>{data.intoLevel} / {data.perLevel} XP · {data.total} XP en tout</small></div>
      <div><span className="eyebrow">Série</span><strong className="progress-big"><Flame aria-hidden="true"/>{plural(streak.current,'jour')}</strong>
        <small>{streak.activeToday?'À jour aujourd’hui':'Apprends aujourd’hui pour la garder'} · record {streak.best}</small></div>
      <div><span className="eyebrow">{words.quests}</span><strong className="progress-big"><Sparkles aria-hidden="true"/>{done} / {quests.length}</strong>
        <ul className="progress-quests">{quests.map(quest=><li key={quest.id} className={quest.done?'is-done':undefined}>
          {quest.done?'✓ ':''}{quest.label} ({quest.value}/{quest.target})</li>)}</ul></div>
    </div>
  </section>;
}

function ProgressPath({theme,courseId}:{theme:GamificationTheme;courseId?:string}){
  const words=themes[theme];
  const [map,reload]=useLoad(loadProgressMap);
  const bossEnabled=useFeatureEnabled('/api/chapter-boss');
  if(map.state==='loading')return <LoadingState>Préparation du chemin…</LoadingState>;
  if(map.state==='error')return <ErrorState retry={reload}>{map.message}</ErrorState>;
  const courses=coursesOf(map.value);
  if(!courses.length)return <EmptyState illustration="sky" title="Ton chemin commence avec un premier cours"
    action={<Link to="/creer" className="primary">Créer un cours</Link>}>Chaque chapitre deviendra une étape à franchir.</EmptyState>;
  const course=courses.find(item=>item.courseId===courseId)??courseToResume(courses)!;
  return <section className="progress-path-wrap" aria-labelledby="progress-path-title">
    <div className="progress-courses" role="group" aria-label="Choisir un cours">
      {courses.map(item=><Link key={item.courseId} to="/progres" search={{courseId:item.courseId}}
        className={'progress-course-chip'+(item.courseId===course.courseId?' is-selected':'')}>{item.name}</Link>)}
    </div>
    <h2 id="progress-path-title">{course.name}</h2>
    <p className="muted">{plural(course.summary.mastered,'notion acquise','notions acquises')} sur {course.summary.notions} · <Link to="/carte" search={{domainId:course.domainId,courseId:course.courseId}}>{words.openMap}</Link></p>
    <CoursePath course={course} theme={theme} bossEnabled={bossEnabled}/>
  </section>;
}

function CoursePath({course,theme,bossEnabled}:{course:CourseSummary;theme:GamificationTheme;bossEnabled:boolean}){
  const words=themes[theme],stations=pathStations(course);
  if(!stations.length)return <p>Ce cours n’a pas encore de chapitre.</p>;
  const reader='/domains/$domainId/courses/$courseId' as const,params={domainId:course.domainId,courseId:course.courseId};
  return <ol className="progress-path">{stations.map((station,index)=><li key={station.id}
    className={'progress-station is-'+station.state+(station.current?' is-current':'')+(station.bossBeaten?' is-beaten':'')}>
    <span className="progress-station-marker"><StarDot state={station.state} size={44} label={false}/></span>
    <div className="progress-station-body">
      <span className="eyebrow">Étape {index+1} · {station.state==='done'?words.validated:stationLabel[station.state]}{station.current?' · tu es ici':''}</span>
      <strong>{station.name}</strong>
      <small>{station.notions?plural(station.mastered,'notion acquise','notions acquises')+' sur '+station.notions:'Aucune notion'}</small>
      <div className="row wrap">
        <Link to={reader} params={params} search={station.sectionId?{sectionId:station.sectionId}:{}} className={station.current?'primary':'secondary'}>
          {station.sectionId?station.state==='todo'?'Commencer':station.state==='doing'?'Continuer':'Relire':'Ouvrir le cours'}</Link>
        {station.bossBeaten?<span className="progress-boss-flag"><Crown aria-hidden="true"/>{words.bossFlag}</span>
          :bossEnabled&&station.sectionId&&station.state!=='todo'&&<Link to={reader} params={params} search={{sectionId:station.sectionId}} hash="chapter-boss" className="secondary">
            <Swords aria-hidden="true"/>Affronter : {words.boss}</Link>}
      </div>
    </div>
  </li>)}</ol>;
}

function BadgeGrid({data,theme}:{data:ExperiencePointsData|null;theme:GamificationTheme}){
  if(!data)return null;
  const counts:RuleCounts={exercise:0,success:0,read:0,mastered:0,boss:0,...Object.fromEntries(data.rules.map(rule=>[rule.id,rule.count]))};
  const list=badges(counts,softStreak(data.activity??[]));
  return <ul className="progress-badges" aria-label={themes[theme].badges}>{list.map(badge=><li key={badge.id} className={badge.earned?'is-earned':undefined}>
    <Medal aria-hidden="true"/><strong>{badgeName(theme,badge.id,badge.name)}</strong>
    <small>{badge.earned?'Obtenu':'À obtenir · '+badge.value+' / '+badge.target}</small><small className="muted">{badge.rule}</small>
  </li>)}</ul>;
}
