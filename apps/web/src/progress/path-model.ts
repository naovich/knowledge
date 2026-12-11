import type {ProgressMapData} from '../domains/progress-map-model';

type MapCourse=ProgressMapData['domains'][number]['courses'][number];
export type StationState='todo'|'doing'|'done';
const started=new Set(['discovery','fragile','in-progress','mastered','advanced']);
/** One rule for a chapter's state, shared by the home page, the map and the path. */
export function chapterState(chapter:MapCourse['chapters'][number]):StationState{
  if(chapter.validated||(chapter.summary.notions>0&&chapter.summary.mastered>=chapter.summary.notions))return 'done';
  if(chapter.notions.some(notion=>started.has(notion.state)))return 'doing';
  // A large library sends later chapters without their notions: fall back on the chapter summary.
  const {mastered,fragile,score}=chapter.summary;
  return !chapter.notions.length&&(mastered>0||fragile>0||score!==null)?'doing':'todo';
}
export type Station={id:string;name:string;state:StationState;bossBeaten:boolean;sectionId?:string;mastered:number;notions:number;current:boolean};

/**
 * E16-US09: a course as an illustrated path. Each chapter is a station: to do, in progress or validated, with its boss.
 * The first station not yet validated is the current one. The state is always given in words too, never by colour alone.
 */
export function pathStations(course:Pick<MapCourse,'chapters'>):Station[]{
  let current=false;
  return course.chapters.map(chapter=>{
    const {mastered,notions}=chapter.summary;
    const state:StationState=chapterState(chapter);
    const isCurrent=!current&&state!=='done';
    if(isCurrent)current=true;
    const next=chapter.notions.find(notion=>notion.state!=='mastered'&&notion.state!=='advanced')??chapter.notions[0];
    return {id:chapter.chapterId,name:chapter.name,state,bossBeaten:chapter.bossBeaten,mastered,notions,current:isCurrent,
      ...(next?{sectionId:next.sectionId}:{})};
  });
}

export const stationLabel:Record<StationState,string>={todo:'À faire',doing:'En cours',done:'Validé'};
