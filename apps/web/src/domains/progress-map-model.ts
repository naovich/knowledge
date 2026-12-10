import type {MasteryState} from './learning-evidence-model';

/** E14-US10: what /api/progress/map returns (derived from mastery model v1, never stored). */
export type MapSummary={score:number|null;coverage:number|null;notions:number;mastered:number;fragile:number};
export type MapNotion={notionId:string;sectionId:string;title:string;state:MasteryState;score:number|null};
export type ProgressMapData={
  model:'progress-map-v1';notionLimit:number;truncated:boolean;
  domains:Array<{domainId:string;name:string;summary:MapSummary;courses:Array<{
    courseId:string;name:string;summary:MapSummary;looseNotions?:MapNotion[];
    chapters:Array<{chapterId:string;name:string;summary:MapSummary;validated:boolean;bossBeaten:boolean;notions:MapNotion[]}>;
  }>}>;
};
/** The legend's order: from untouched to deepest mastery. */
export const mapStateOrder:MasteryState[]=['not-started','discovery','fragile','in-progress','mastered','advanced'];
/** Share of mastered (or advanced) notions, as a whole percentage. */
export const progressShare=(summary:MapSummary)=>summary.notions?Math.round(100*summary.mastered/summary.notions):0;

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const id=(value:unknown)=>typeof value==='string'&&uuid.test(value)?value:undefined;
/** The map's place in the address: a course needs its domain, a chapter its course. */
export function readMapFocus(raw:Record<string,unknown>):{domainId?:string;courseId?:string;chapterId?:string}{
  const domainId=id(raw.domainId),courseId=domainId?id(raw.courseId):undefined,chapterId=courseId?id(raw.chapterId):undefined;
  return {domainId,courseId,chapterId};
}
