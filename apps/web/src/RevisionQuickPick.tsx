import type {RevisionCatalogCourse} from './revision-api';
import {coursesOf,loadProgressMap,useLoad} from './ui/data';

const lengths=[{count:5,label:'Courte'},{count:10,label:'Moyenne'},{count:20,label:'Longue'}] as const;
/** Weakest first: what is fragile, then begun, then never seen, then already known. */
const order=['fragile','discovery','in-progress','not-started','mastered','advanced'];

/** Picks the notions for the learner: a length to choose instead of a long list to tick. */
export function RevisionQuickPick({course,selected,disabled,onPick}:{course:RevisionCatalogCourse;selected:ReadonlySet<string>;disabled:boolean;onPick:(ids:string[])=>void}){
  const [map]=useLoad(loadProgressMap,[course.id]);
  const states=new Map(map.state==='ready'?coursesOf(map.value).find(item=>item.courseId===course.id)?.chapters
    .flatMap(chapter=>chapter.notions.map(notion=>[notion.notionId,notion.state] as const)):[]);
  const rank=(id:string)=>{const position=order.indexOf(states.get(id)??'not-started');return position<0?order.length:position;};
  const weakest=[...course.notions].sort((a,b)=>rank(a.id)-rank(b.id)).map(notion=>notion.id);
  // A length longer than the course would pick the same notions as the previous one.
  const useful=lengths.filter((_,index)=>index===0||course.notions.length>lengths[index-1]!.count);
  return <div className="revision-quick-pick" role="group" aria-label="Choisir la durée de la séance">
    {useful.map(({count,label})=>{const size=Math.min(count,weakest.length);return <button key={count} type="button" className="secondary" disabled={disabled}
      onClick={()=>onPick(weakest.slice(0,count))}>{label} · {size} notion{size>1?'s':''}</button>;})}
    {selected.size>0&&<button type="button" className="ghost" disabled={disabled} onClick={()=>onPick([])}>Tout décocher</button>}
  </div>;
}
