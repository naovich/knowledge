import type { CourseStructureStore } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import type { makeLearningNoteStore, LearningNoteScope } from './learning-notes.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';
import type { makeReadingMarkStore } from './reading-marks.ts';
import type { makeRevisionApi } from './revision-api.ts';
import type { SourceStore } from './storage.ts';

type Stores={
  domains:Pick<DomainStore,'list'>; courses:Pick<CourseStore,'list'>; structure:Pick<CourseStructureStore,'list'>; notions:Pick<NotionStore,'list'>;
  notes:Pick<Awaited<ReturnType<typeof makeLearningNoteStore>>,'read'>;
  reading:Pick<Awaited<ReturnType<typeof makeReadingMarkStore>>,'read'>;
  revisions:Pick<Awaited<ReturnType<typeof makeRevisionApi>>['sessions'],'courseActivityHistory'>;
  sources:Pick<SourceStore,'list'>;
};
type CourseScope={domainId:string;courseId:string};
type Place=LearningNoteScope & {label:string};
type Activity={
  id:string;at:string;kind:'reading'|'note'|'import'|'exercise'|'revision';label:string;detail:string;
  place?:LearningNoteScope;sourceId?:string;
};
const maximum=50, maxSections=40, maxNotions=160;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const modes={flashcard:'Flashcard, rappel déclaré',ordered_steps:'Mise en ordre',quiz_single_choice:'QCM simulé',open_question:'Question ouverte simulée',practical_case:'Cas pratique sans score',true_false:'Vrai/faux simulé'} as const;

export function makeLocalActivity(stores:Stores){
  async function catalog(){
    const result=[];
    for(const domain of await stores.domains.list()){
      for(const course of await stores.courses.list(domain.id)){
        result.push({domainId:domain.id,courseId:course.id,domainName:domain.name,courseName:course.name});
      }
    }
    return result;
  }
  async function read(scope:CourseScope|null){
    const rows:Activity[]=[];
    let partial=false,unavailable=false;
    const isolate=async<T>(operation:()=>Promise<T>)=>{
      try{return await operation();}catch{unavailable=true;return null;}
    };
    if(!scope){
      const imported=await isolate(()=>stores.sources.list());
      unavailable ||= Boolean(imported?.unavailableCount);
      for(const source of imported?.sources??[])rows.push({id:'source:'+source.id,at:source.createdAt,kind:'import',label:source.title||source.filename,
        detail:'Source déposée',sourceId:source.id});
    }else{
      const {domainId,courseId}=scope;
      if(!uuid.test(domainId)||!uuid.test(courseId))throw new ApiError(400,'INVALID_ACTIVITY_SCOPE','Choisis un cours de ta bibliothèque.');
      const course=(await stores.courses.list(domainId)).find(course=>course.id===courseId);
      if(!course)throw new ApiError(404,'COURSE_NOT_FOUND','Ce cours n’existe plus dans ce domaine.');
      const sections=(await stores.structure.list(domainId,courseId)).filter(node=>node.kind==='section');
      const places:Place[]=[{...scope,label:course.name}];
      let notionCount=0;
      partial=sections.length>maxSections;
      for(const section of sections.slice(0,maxSections)){
        const place={...scope,sectionId:section.id};
        places.push({...place,label:section.name});
        const list=await isolate(()=>stores.notions.list(domainId,courseId,section.id));
        if(!list)continue;
        partial ||= list.length>maxNotions-notionCount;
        for(const notion of list.slice(0,maxNotions-notionCount)){
          places.push({...place,notionId:notion.id,label:notion.title||notion.name});
          notionCount++;
        }
      }
      for(const {label,...place} of places){
        const note=await isolate(()=>stores.notes.read(place));
        const key=place.notionId??place.sectionId??place.courseId;
        if(note?.updatedAt)rows.push({id:'note:'+key,at:note.updatedAt,kind:'note',label,detail:'Dernier enregistrement de la note',place});
        if(!place.notionId)continue;
        const reading=await isolate(()=>stores.reading.read({courseId,notionId:place.notionId!}));
        partial ||= Boolean(reading&&reading.history.total>reading.history.recent.length);
        for(const [index,event] of (reading?.history.recent??[]).entries())rows.push({
          id:'read:'+key+':'+index,at:event.at,kind:'reading',label,
          detail:event.kind==='marked-read'?'Marquage lu déclaré':'Marquage lu annulé',place,
        });
      }
      const history=await isolate(()=>stores.revisions.courseActivityHistory(courseId));
      const notionPlaces=new Map(places.flatMap(place=>place.notionId?[[place.notionId,place] as const]:[]));
      for(const entry of history?.exercises??[]){
        const place=notionPlaces.get(entry.notionId);
        if(place){const {label,...target}=place;rows.push({id:'attempt:'+entry.attemptId,at:entry.submittedAt,kind:'exercise',
          label,detail:modes[entry.format],place:target});}
      }
      for(const revision of history?.completed??[])rows.push({id:'revision:'+revision.id,at:revision.completedAt,
        kind:'revision',label:course.name,detail:'Séance terminée',place:scope});
    }
    const sorted=rows.filter(row=>Number.isFinite(Date.parse(row.at))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id));
    return {scope,entries:sorted.slice(0,maximum),partial:partial||sorted.length>maximum,unavailable};
  }
  return {catalog,read};
}
