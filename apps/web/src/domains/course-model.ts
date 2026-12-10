import { domainRequest,maxDomainName } from './domain-model.ts';

export const targetLevels={
  beginner:'Débutant',
  intermediate:'Intermédiaire',
  advanced:'Avancé',
  expert:'Expert',
} as const;
export type TargetLevel=keyof typeof targetLevels;
export type CourseFields={name:string;level:TargetLevel|'';description:string;goal:string};
export type Course=CourseFields&{id:string;domainId:string;level:TargetLevel;revision:number;createdAt:string;updatedAt:string};

export function courseErrors(draft:CourseFields){
  const name=draft.name.trim().normalize('NFC');
  return {
    name:!name?'Renseigne un nom pour le cours.':name.length>maxDomainName?'Le nom ne doit pas dépasser '+maxDomainName+' caractères.':'',
    level:!Object.hasOwn(targetLevels,draft.level)?'Choisis un niveau cible.':'',
  };
}

function coursesPath(domainId:string){return '/api/domains/'+encodeURIComponent(domainId)+'/courses';}
export async function listCourses(domainId:string,signal:AbortSignal){
  return (await domainRequest<{courses:Course[]}>(coursesPath(domainId),signal)).courses;
}
export async function createCourse(domainId:string,fields:CourseFields,signal:AbortSignal){
  const name=fields.name.trim().normalize('NFC'),description=fields.description.trim().normalize('NFC'),goal=fields.goal.trim().normalize('NFC');
  return (await domainRequest<{course:Course}>(coursesPath(domainId),signal,'POST',{
    name,level:fields.level,...(description?{description}:{}),...(goal?{goal}:{}),
  })).course;
}

export async function getCourse(domainId:string,courseId:string,signal:AbortSignal){
  return (await domainRequest<{course:Course}>(coursesPath(domainId)+'/'+encodeURIComponent(courseId),signal)).course;
}
/** E1-US07: moves a course, with everything it holds, to another domain (same course ID). */
export async function moveCourseToDomain(domainId:string,courseId:string,command:{destinationDomainId:string;expectedRevision:number;name?:string},signal:AbortSignal){
  return (await domainRequest<{course:Course}>(coursesPath(domainId)+'/'+encodeURIComponent(courseId)+'/move-to-domain',signal,'POST',{...command,confirm:true})).course;
}
export const courseMovedEvent='knowledge:course-moved';
export type CourseMovedDetail={courseId:string;from:string;to:string};
