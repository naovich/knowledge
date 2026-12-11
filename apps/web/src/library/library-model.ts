import type {CourseSummary} from '../ui/data';

const fold=(text:string)=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr');
/** E16-US06: search matches the course, its domain, its chapters and its notions. */
export function matchesSearch(course:Pick<CourseSummary,'name'|'domainName'|'chapters'|'looseNotions'>,query:string){
  const words=fold(query).split(/\s+/u).filter(Boolean);
  if(!words.length)return true;
  const haystack=fold([course.name,course.domainName,...course.chapters.flatMap(chapter=>[chapter.name,...chapter.notions.map(notion=>notion.title)]),...(course.looseNotions??[]).map(notion=>notion.title)].join(' '));
  return words.every(word=>haystack.includes(word));
}
export type TagContents={tag:{id:string};complete?:boolean;items:Array<{target:{kind:string;id:string;domainId?:string;courseId?:string}}>};
/** Courses reached by a tag: tagged themselves, or holding a tagged module, chapter, section or notion. */
export function coursesWithTag(contents:TagContents,courses:readonly Pick<CourseSummary,'courseId'|'domainId'>[]){
  const ids=new Set<string>();
  for(const {target} of contents.items){
    if(target.kind==='course')ids.add(target.id);
    else if(target.courseId)ids.add(target.courseId);
    else if(target.kind==='domain')for(const course of courses)if(course.domainId===target.id)ids.add(course.courseId);
  }
  return ids;
}

/** A one-shot message carried across a navigation (e.g. after moving a course). */
let flash='';
export const setFlash=(message:string)=>{flash=message;};
export const takeFlash=()=>{const message=flash;flash='';return message;};
