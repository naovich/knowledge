import {useCallback,useEffect,useRef,useState} from 'react';
import {domainRequest} from '../domains/domain-model';

type Status={enabled:boolean;chapters:Array<{chapterId:string;missing:number}>};
type Written={sections:number;notions:number;completed:number;remaining:number};
const firstChapterKey='knowledge.write-first-chapter';
/** The creation flow asks the course page to write the first chapter it added (`before`: what the course already had). */
export function askFirstChapter(courseId:string,before:readonly string[]){try{sessionStorage.setItem(firstChapterKey,JSON.stringify({courseId,before}));}catch{/* the button stays available */}}
export function takeFirstChapter(courseId:string):string[]|null{
  try{
    const asked=JSON.parse(sessionStorage.getItem(firstChapterKey)??'null') as {courseId?:unknown;before?:unknown}|null;
    if(asked?.courseId!==courseId||!Array.isArray(asked.before))return null;
    sessionStorage.removeItem(firstChapterKey);return asked.before.filter(id=>typeof id==='string');
  }catch{return null;}
}

/**
 * Writes chapters one after the other: a large chapter takes several requests, and each one saves what it wrote, so
 * stopping or leaving loses only the request in progress.
 */
export function useCourseWriting(domainId:string,courseId:string,onWritten:()=>Promise<void>){
  const base='/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId);
  const [status,setStatus]=useState<Status|null>(null),[current,setCurrent]=useState<string|null>(null),[queue,setQueue]=useState<string[]>([]);
  const [error,setError]=useState(''),[done,setDone]=useState(0);
  const run=useRef<AbortController|null>(null),written=useRef(onWritten);
  written.current=onWritten;
  const refresh=useCallback(async(signal:AbortSignal)=>{const next=await domainRequest<Status>(base+'/writing',signal);if(!signal.aborted)setStatus(next);},[base]);
  useEffect(()=>{
    const c=new AbortController();setStatus(null);
    refresh(c.signal).catch(()=>{/* the course stays readable without the writing tools */});
    return ()=>{c.abort();run.current?.abort();run.current=null;};
  },[refresh]);
  const write=useCallback(async(chapterIds:string[])=>{
    if(run.current||!chapterIds.length)return;
    const c=new AbortController();run.current=c;setError('');setDone(0);setQueue(chapterIds);
    try{
      for(const chapterId of chapterIds){
        setCurrent(chapterId);
        for(let remaining=Infinity;remaining>0;){
          const result=await domainRequest<Written>(base+'/chapters/'+encodeURIComponent(chapterId)+'/write',c.signal,'POST',{});
          // Nothing more could be written (changed or deleted meanwhile): never ask forever.
          remaining=result.remaining<remaining&&result.sections+result.notions+result.completed>0?result.remaining:0;
          await refresh(c.signal);await written.current();
        }
        setDone(count=>count+1);
      }
    }catch(cause){if(!c.signal.aborted)setError(cause instanceof Error?cause.message:'L’IA n’a pas pu écrire ce chapitre.');}
    finally{if(run.current===c){run.current=null;setCurrent(null);setQueue([]);}}
  },[base,refresh]);
  const stop=useCallback(()=>{const c=run.current;run.current=null;c?.abort();setCurrent(null);setQueue([]);},[]);
  const missing=new Map(status?.enabled?status.chapters.map(chapter=>[chapter.chapterId,chapter.missing]):[]);
  return {enabled:status?.enabled===true,missing,current,total:queue.length,done,error,write,stop};
}
