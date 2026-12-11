import {useEffect,useState} from 'react';
import {listSources} from '../api';
import {domainRequest} from '../domains/domain-model';
import type {Addition} from '../domains/Enrichments';
import type {CriticalAnnotation} from '../domains/CriticalAnnotations';
import type {ProgressMapData} from '../domains/progress-map-model';
import {liveProposals,mergeProposals,type Names,type Proposal} from './proposals-model';

/** Fired after a decision on a proposal or a new search, so the counters follow without a reload. */
export const proposalsChangedEvent='knowledge:proposals-changed';
export function announceProposalsChanged(){cached=null;window.dispatchEvent(new Event(proposalsChangedEvent));}

export type ProposalList={items:Proposal[];names:Names};
export async function loadProposals(signal:AbortSignal):Promise<ProposalList>{
  const [additions,annotations,map,sources]=await Promise.all([
    domainRequest<{additions:Addition[]}>('/api/enrichments?status=proposed',signal),
    domainRequest<{annotations:CriticalAnnotation[]}>('/api/critical-annotations?status=proposed',signal),
    domainRequest<ProgressMapData>('/api/progress/map',signal),
    listSources('',signal).catch(()=>({sources:[]})),
  ]);
  const names:Names={
    domains:Object.fromEntries(map.domains.map(domain=>[domain.domainId,domain.name])),
    courses:Object.fromEntries(map.domains.flatMap(domain=>domain.courses.map(course=>[course.courseId,course.name]))),
    sources:Object.fromEntries(sources.sources.map(source=>[source.id,source.title?.trim()||source.filename])),
  };
  return {items:liveProposals(mergeProposals(additions.additions,annotations.annotations),names),names};
}

// One shared count for the menu and the home page, kept for a short while across page changes.
let cached:{at:number;count:Promise<number>}|null=null;
const maxAge=30_000;
function pendingCount(){
  if(!cached||Date.now()-cached.at>maxAge){
    const count=loadProposals(new AbortController().signal).then(list=>list.items.length);
    cached={at:Date.now(),count};
    count.catch(()=>{if(cached?.count===count)cached=null;});
  }
  return cached.count;
}

/** E16-US11: how many proposals wait for the learner; null while unknown. */
export function usePendingProposals(){
  const [count,setCount]=useState<number|null>(null),[tick,setTick]=useState(0);
  useEffect(()=>{
    const bump=()=>setTick(value=>value+1);
    window.addEventListener(proposalsChangedEvent,bump);
    return ()=>window.removeEventListener(proposalsChangedEvent,bump);
  },[]);
  useEffect(()=>{
    let live=true;
    void pendingCount().then(value=>{if(live)setCount(value);},()=>{if(live)setCount(null);});
    return ()=>{live=false;};
  },[tick]);
  return count;
}
