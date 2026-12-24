import type {RevisionCatalogCourse,RevisionHistoryEntry} from './revision-api.ts';
import type {RevisionPlanningDashboard} from './revision-planning-api.ts';

/** A one-click session stays short; the rest waits for the next one. */
export const quickSessionLimit=20;
export type QuickSession={courseId:string;courseName:string;notionIds:string[];newCount:number;ai?:true;totalDue:number;courses:number};

/** « 2 notions à revoir », « 3 notions à découvrir », « 2 notions à revoir et 3 à découvrir »: a notion never practised is not one to see again. */
export function duePhrase(total:number,fresh:number):string{
  const seen=total-fresh,noun=(count:number)=>count+' notion'+(count>1?'s':'');
  if(!fresh)return noun(seen)+' à revoir';
  return seen?noun(seen)+' à revoir et '+fresh+' à découvrir':noun(fresh)+' à découvrir';
}

/**
 * E16-US08: today's session in one click. The course with the most due notions that can still be revised;
 * its due notions in the planning's order (oldest due first), at most `quickSessionLimit`, in the adaptive format.
 * Adaptive gives one exercise per notion. Null when nothing is due.
 */
export function pickQuickSession(planning:Pick<RevisionPlanningDashboard,'courses'>,catalog:readonly Pick<RevisionCatalogCourse,'id'|'name'|'notions'|'adaptiveGeneration'>[]):QuickSession|null{
  const candidates=planning.courses.flatMap(course=>{
    const revisable=catalog.find(item=>item.id===course.id);
    if(!revisable)return [];
    const known=new Set(revisable.notions.map(notion=>notion.id));
    const ids=[...new Set(course.dueSuggestions.filter(item=>known.has(item.notion.id)).map(item=>item.notion.id))];
    return ids.length?[{courseId:course.id,courseName:revisable.name,notionIds:ids}]:[];
  });
  if(!candidates.length)return null;
  const best=[...candidates].sort((a,b)=>b.notionIds.length-a.notionIds.length)[0]!;
  const notionIds=best.notionIds.slice(0,quickSessionLimit);
  const fresh=new Set(planning.courses.find(course=>course.id===best.courseId)!.dueSuggestions
    .filter(item=>item.reason.kind==='new-notion').map(item=>item.notion.id));
  const ai=catalog.find(item=>item.id===best.courseId)?.adaptiveGeneration==='model';
  return {...best,notionIds,...(ai?{ai:true as const}:{}),newCount:notionIds.filter(id=>fresh.has(id)).length,
    totalDue:candidates.reduce((sum,item)=>sum+item.notionIds.length,0),courses:candidates.length};
}

export type SessionSummary={succeeded:Array<{id:string;name:string}>;toReview:Array<{id:string;name:string}>;written:number;total:number};

/** E16-US08: what went well, what to review. A notion missed once in the session is to review, even if also answered right. */
export function summarizeSession(entries:readonly Pick<RevisionHistoryEntry,'notionId'|'notionName'|'outcome'|'aiVerdict'>[]):SessionSummary{
  const review=new Map<string,string>(),success=new Map<string,string>();let written=0;
  for(const entry of entries){
    if(entry.aiVerdict==='partial'||entry.aiVerdict==='incorrect'||entry.outcome==='missed'||entry.outcome==='hesitated'||entry.outcome==='incorrect')review.set(entry.notionId,entry.notionName);
    else if(entry.aiVerdict==='complete'||entry.outcome==='remembered'||entry.outcome==='correct')success.set(entry.notionId,entry.notionName);
    else written+=1;
  }
  for(const id of review.keys())success.delete(id);
  const list=(map:Map<string,string>)=>[...map].map(([id,name])=>({id,name}));
  return {succeeded:list(success),toReview:list(review),written,total:entries.length};
}
