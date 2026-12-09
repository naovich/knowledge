import {createHash} from 'node:crypto';
import type {LearningPlanSuggestedNotionTagV1} from '@knowledge/s3-learning-plan-contract';
import type {Tag} from './tags.ts';

const normalized=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
const maximumCandidates=5;

function visibleTagsByLabel(tags:readonly Tag[],domainId:string,courseId:string){
  const indexed=new Map<string,Tag[]>();
  for(const tag of tags){
    if(tag.scope.kind!=='global'&&(tag.scope.domainId!==domainId||
      (tag.scope.kind==='course'&&tag.scope.courseId!==courseId)))continue;
    const label=normalized(tag.label),group=indexed.get(label)??[];
    group.push(tag);
    indexed.set(label,group);
  }
  return indexed;
}

function compare(suggestion:{label:string;context:string},candidates:Tag[],domainId:string,courseId:string){
  const context=normalized(suggestion.context);
  const exact=candidates.filter(tag=>normalized(tag.description)===context);
  const version=createHash('sha256').update(JSON.stringify([domainId,courseId,normalized(suggestion.label),context,
    candidates.map(tag=>tag.id+':'+tag.revision).sort()])).digest('hex');
  return {exact,version};
}

export function comparePlanTag(suggestion:{label:string;context:string},tags:readonly Tag[],domainId:string,courseId:string){
  const candidates=visibleTagsByLabel(tags,domainId,courseId).get(normalized(suggestion.label))??[];
  return compare(suggestion,candidates,domainId,courseId);
}

export function describePlanTagSuggestions(suggestions:readonly LearningPlanSuggestedNotionTagV1[],tags:readonly Tag[],
  domainId:string,courseId:string){
  const indexed=visibleTagsByLabel(tags,domainId,courseId);
  return suggestions.map(suggestion=>{
    const candidates=indexed.get(normalized(suggestion.label))??[];
    const {exact,version}=compare(suggestion,candidates,domainId,courseId);
    const exactIds=new Set(exact.map(tag=>tag.id));
    const remaining=candidates.filter(tag=>!exactIds.has(tag.id));
    return {
      notionId:suggestion.notionId,label:suggestion.label,context:suggestion.context,scope:'course' as const,
      match:exact.length===1?'exact-context' as const:candidates.length?'compare' as const:'none' as const,
      count:candidates.length,comparisonVersion:version,confirmation:exact.length===1?'reuse' as const:exact.length===0?'create' as const:null,
      candidates:[...exact,...remaining].slice(0,maximumCandidates).map(tag=>({
        label:tag.label,description:tag.description,scope:tag.scope.kind,exactContext:exactIds.has(tag.id),
      })),
    };
  });
}
