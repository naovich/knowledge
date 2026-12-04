import type { ConceptCandidateStore } from './concept-candidates.ts';
import { ApiError } from './model.ts';
import type { SourceStore } from './storage.ts';
import { makeScopedSummaryFeedbackStore } from './summary-feedback.ts';

/** An explicit local receipt about the complete candidate list, never a guessed candidate identity. */
export async function makeConceptAnalysisFeedbackStore(root:string,concepts:Pick<ConceptCandidateStore,'read'>,
  sources:Pick<SourceStore,'metadata'>){
  const store=await makeScopedSummaryFeedbackStore<{sourceId:string}>(root,{
    directory:'concept-analysis-feedback',scopeFields:[],validScope:()=>true,keyOf:({sourceId})=>sourceId,
    readVersion:async({sourceId})=>(await concepts.read(sourceId)).analysis?.feedbackVersion,
    requireScope:({sourceId})=>sources.metadata(sourceId),
    missingVersion:()=>new ApiError(404,'CONCEPT_ANALYSIS_NOT_FOUND','La liste de notions candidates à signaler n’est plus disponible.'),
    staleVersion:()=>new ApiError(409,'STALE_CONCEPT_FEEDBACK_VERSION','La liste de notions candidates a changé. Recharge-la avant de la signaler.'),
  });
  return {create:(sourceId:string,input:unknown)=>store.create({sourceId},input)};
}
