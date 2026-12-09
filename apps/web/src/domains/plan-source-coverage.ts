import type {S3ModelCoursePlanProposal} from './s3-course-plan-api';

type SourceChoice={id:string;name:string};

export function describePlanSourceCoverage(sources:readonly SourceChoice[],plan:S3ModelCoursePlanProposal){
  const sections=new Map<string,{first:string;count:number}>();
  for(const [moduleIndex,module] of plan.modules.entries()){
    for(const [itemIndex,item] of module.items.entries()){
      if(item.provenance!=='source')continue;
      for(const sourceId of new Set(item.refs.map(ref=>ref.sourceId))){
        const previous=sections.get(sourceId);
        sections.set(sourceId,previous?{first:previous.first,count:previous.count+1}:
          {first:moduleIndex+'-'+itemIndex,count:1});
      }
    }
  }
  const rejected=new Set(plan.unusableSources.map(item=>item.sourceId)),prepared=new Set(plan.sourceIds);
  return sources.map(source=>{
    const citation=sections.get(source.id);
    // Suggestions about notions are not counted as part of the course structure.
    if(citation)return {...source,status:'cited' as const,citation};
    if(rejected.has(source.id)||!prepared.has(source.id))return {...source,status:'unusable' as const};
    return {...source,status:'not_cited' as const};
  });
}
