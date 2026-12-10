import {targetLevels} from './course-model';
import {masteryStates,type CourseProgress,type ProgressSummary} from './learning-evidence-model';

export type StructureMasteryData={
  targetLevel:string;
  byNode:ReadonlyMap<string,{summary:ProgressSummary;validated?:boolean}>;
  byNotion:ReadonlyMap<string,CourseProgress['notions'][number]['mastery']>;
};

/** Indexes the E10 course progress by structure node and notion. E1 only displays it (E1-US20). */
export function structureMastery(progress:CourseProgress):StructureMasteryData{
  return {
    targetLevel:progress.targetLevel,
    byNode:new Map([
      ...progress.modules.map(m=>[m.moduleId,{summary:m.summary}] as const),
      ...progress.chapters.map(c=>[c.chapterId,{summary:c.summary,validated:c.validated}] as const),
      ...progress.sections.map(x=>[x.sectionId,{summary:x.summary}] as const),
    ]),
    byNotion:new Map(progress.notions.map(n=>[n.notionId,n.mastery])),
  };
}

export const levelName=(level:string)=>targetLevels[level as keyof typeof targetLevels]??level;

export function NodeMastery({entry}:{entry?:{summary:ProgressSummary;validated?:boolean}}){
  if(!entry||!entry.summary.notions)return null;
  const {summary,validated}=entry;
  return <p className="structure-mastery">
    Maîtrise {summary.score} % · {summary.mastered} maîtrisée{summary.mastered===1?'':'s'} sur {summary.notions}
    {summary.fragile>0&&<> · {summary.fragile} fragile{summary.fragile===1?'':'s'}</>}
    {validated!==undefined&&<> · {validated?'chapitre validé':'chapitre non validé'}</>}
  </p>;
}

export function NotionMastery({mastery}:{mastery?:CourseProgress['notions'][number]['mastery']}){
  if(!mastery)return null;
  return <p className="structure-mastery">Maîtrise : {masteryStates[mastery.state]}{mastery.score===null?'':' · '+mastery.score+' / 100'}</p>;
}
