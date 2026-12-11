import {useEffect,useState} from 'react';
import {domainRequest} from '../domains/domain-model';
import type {ProgressMapData,MapSummary} from '../domains/progress-map-model';
import type {StarState} from './Sky';

export type Loadable<T>={state:'loading'}|{state:'ready';value:T}|{state:'error';message:string};
const explain=(error:unknown)=>error instanceof Error&&error.message?error.message:'Impossible de charger cette page. Vérifie que l’application locale est lancée, puis réessaie.';
/** Loads once per `deps` change, aborting a stale request; `reload` asks again. */
export function useLoad<T>(load:(signal:AbortSignal)=>Promise<T>,deps:unknown[]=[]){
  const [result,setResult]=useState<Loadable<T>>({state:'loading'}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const c=new AbortController();setResult({state:'loading'});
    load(c.signal).then(value=>{if(!c.signal.aborted)setResult({state:'ready',value});})
      .catch(error=>{if(!c.signal.aborted)setResult({state:'error',message:explain(error)});});
    return ()=>c.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[attempt,...deps]);
  return [result,()=>setAttempt(n=>n+1)] as const;
}
export const loadProgressMap=(signal:AbortSignal)=>domainRequest<ProgressMapData>('/api/progress/map',signal);

type MapCourse=ProgressMapData['domains'][number]['courses'][number];
export type CourseSummary={domainId:string;domainName:string;courseId:string;name:string;summary:MapSummary;
  chapters:MapCourse['chapters'];looseNotions?:MapCourse['looseNotions']};
export function coursesOf(map:ProgressMapData):CourseSummary[]{
  return map.domains.flatMap(domain=>domain.courses.map(course=>({domainId:domain.domainId,domainName:domain.name,courseId:course.courseId,
    name:course.name,summary:course.summary,chapters:course.chapters,looseNotions:course.looseNotions})));
}
const started=new Set(['discovery','fragile','in-progress','mastered','advanced']);
export function chapterState(chapter:CourseSummary['chapters'][number]):StarState{
  if(chapter.validated||(chapter.summary.notions>0&&chapter.summary.mastered>=chapter.summary.notions))return 'done';
  if(chapter.notions.some(notion=>started.has(notion.state)))return 'doing';
  // A large library sends later chapters without their notions: fall back on the chapter summary.
  const {mastered,fragile,score}=chapter.summary;
  return !chapter.notions.length&&(mastered>0||fragile>0||score!==null)?'doing':'todo';
}
/** The course to pick up: the unfinished one with the latest activity, else one already started, else the first unfinished. */
export function courseToResume(courses:CourseSummary[],recentNotionIds:readonly string[]=[]){
  const open=courses.filter(course=>course.summary.notions===0||course.summary.mastered<course.summary.notions);
  for(const notionId of recentNotionIds){
    const recent=open.find(course=>course.chapters.some(chapter=>chapter.notions.some(notion=>notion.notionId===notionId)));
    if(recent)return recent;
  }
  const begun=open.filter(course=>course.chapters.some(chapter=>chapterState(chapter)!=='todo'));
  return begun.sort((a,b)=>b.summary.mastered-a.summary.mastered)[0]??open[0]??courses[0];
}
export const plural=(n:number,one:string,many=one+'s')=>n+' '+(n===1?one:many);
/** Where "Continuer" lands: the section of the first notion not yet mastered in the chapter. */
export function resumeSection(chapter:CourseSummary['chapters'][number]|undefined){
  if(!chapter)return undefined;
  const todo=chapter.notions.find(notion=>notion.state!=='mastered'&&notion.state!=='advanced')??chapter.notions[0];
  return todo?.sectionId;
}
