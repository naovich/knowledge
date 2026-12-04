import {domainRequest} from '../domains/domain-model';
import {type NotionIdentity} from '../domains/notion-links-model';
import {type TreeNode} from '../library-tree/tree-model';

export const reviewsRoute='/study-reviews' as const;
export type ReviewScope=Partial<NotionIdentity>;
export const reasons={objectif:'Objectif personnel',echeance:'Échéance',entretien:'Entretien'} as const;
export const assessments={again:'À revoir',recalled:'Je m’en souviens'} as const;
export type ReviewReason=keyof typeof reasons;
export type Assessment=keyof typeof assessments;
export const maxReviewResponseLength=1500;
export type ReviewSession={id:string;occurredAt:string;assessment:Assessment;nextDueDate:string;responseNote?:string};
export type ReviewAdjustment={id:string;occurredAt:string;previousDueDate:string;dueDate:string;atRevision:number};
export type ReviewPlan={id:string;target:NotionIdentity;notionName:string;domainName:string;courseName:string;sectionName:string;dueDate:string;
  reason:ReviewReason;revision:number;createdAt:string;sessions:ReviewSession[];adjustments?:ReviewAdjustment[];available:boolean};
export type Candidate={target:NotionIdentity;name:string;trail:string};
const keys=['domainId','courseId','sectionId','notionId'] as const;
export const scopeSearch=(input:Record<string,unknown>):ReviewScope=>
  Object.fromEntries(keys.flatMap(key=>input[key]===undefined?[]:[[key,typeof input[key]==='string'?input[key]:'invalide']]));
export const targetKey=(target:NotionIdentity)=>keys.map(key=>target[key]).join('/');
export const scopedTarget=(raw:ReviewScope):NotionIdentity|null=>keys.every(key=>typeof raw[key]==='string'&&raw[key])?raw as NotionIdentity:null;
export const libraryCandidates=(nodes:TreeNode[])=>{
  const result:Candidate[]=[];
  function walk(items:TreeNode[],trail:string[]){
    for(const node of items){
      if(node.kind==='notion'&&node.courseId&&node.sectionId)result.push({
        target:{domainId:node.domainId,courseId:node.courseId,sectionId:node.sectionId,notionId:node.id},
        name:node.name,trail:trail.join(' › '),
      });
      else walk(node.children,[...trail,node.name]);
    }
  }
  walk(nodes,[]);return result;
};
export function calendarDate(date:Date){
  return [String(date.getFullYear()).padStart(4,'0'),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function localAfter(days:number,now=new Date()){
  return calendarDate(new Date(now.getFullYear(),now.getMonth(),now.getDate()+days,12));
}
export function formatDay(date:string){
  const [year,month,day]=date.split('-');
  return year&&month&&day?[day,month,year].join('/'):date;
}
export function phase(date:string,today=localAfter(0)){
  return date<today?'En retard':date===today?'Aujourd’hui':'À venir';
}
export const readPlans=(signal:AbortSignal)=>domainRequest<{plans:ReviewPlan[]}>('/api/study-reviews',signal);
export const planReview=(body:{target:NotionIdentity;reason:ReviewReason;dueDate:string},signal:AbortSignal)=>
  domainRequest<{plan:ReviewPlan}>('/api/study-reviews',signal,'POST',body);
export const recordSession=(id:string,body:{expectedRevision:number;assessment:Assessment;nextDueDate:string;responseNote?:string},signal:AbortSignal)=>
  domainRequest<{plan:ReviewPlan}>('/api/study-reviews/'+encodeURIComponent(id)+'/session',signal,'POST',body);
export const postponeReview=(id:string,body:{expectedRevision:number;dueDate:string},signal:AbortSignal)=>
  domainRequest<{plan:ReviewPlan}>('/api/study-reviews/'+encodeURIComponent(id),signal,'PATCH',body);
