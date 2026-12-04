import {domainRequest} from '../domains/domain-model';

export type Citation={blockId:string;page?:number;timestampStartSec?:number;timestampEndSec?:number};
export type Candidate={label:string;definition?:string;aliases:string[];citations:Citation[];isInference:boolean};
export type Analysis={status:'ready'|'partial'|'empty';feedbackVersion?:string;candidates:Candidate[];flags:string[];mode:'mock'|'llm';createdAt:string};
export type ConceptState={
  enabled:boolean;canAnalyze:boolean;mode:'mock'|'llm'|null;
  reason:'disabled'|'not_prepared'|'too_large'|null;analysis:Analysis|null;
};
function path(sourceId:string){return '/api/sources/'+encodeURIComponent(sourceId)+'/concept-candidates';}
export const conceptFeedbackPath=(sourceId:string)=>path(sourceId)+'/feedback';
export function readCandidates(sourceId:string,signal:AbortSignal){
  return domainRequest<ConceptState>(path(sourceId),signal);
}
export function analyzeCandidates(sourceId:string,signal:AbortSignal){
  return domainRequest<ConceptState>(path(sourceId),signal,'POST',{});
}
