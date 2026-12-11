import type {Addition} from '../domains/Enrichments';
import type {CriticalAnnotation} from '../domains/CriticalAnnotations';

/** E16-US11: one list for enrichments and annotations waiting for a decision. */
export type Proposal=
  |{kind:'enrichment';id:string;at:string;item:Addition}
  |{kind:'annotation';id:string;at:string;item:CriticalAnnotation};
export type Names={domains:Record<string,string>;courses:Record<string,string>;sources?:Record<string,string>};

export function mergeProposals(additions:readonly Addition[],annotations:readonly CriticalAnnotation[]):Proposal[]{
  return [
    ...additions.filter(item=>item.status==='proposed').map(item=>({kind:'enrichment' as const,id:item.id,at:item.createdAt,item})),
    ...annotations.filter(item=>item.status==='proposed').map(item=>({kind:'annotation' as const,id:item.id,at:item.createdAt,item})),
  ].sort((a,b)=>b.at.localeCompare(a.at)||a.id.localeCompare(b.id));
}

/** Only proposals whose course, domain or book still exists: a deleted target leaves nothing to decide on. */
export function liveProposals(list:readonly Proposal[],names:Names){
  return list.filter(proposal=>{
    const target=proposal.item.target;
    if(target.kind==='book')return Boolean(names.sources?.[target.sourceId]);
    if(target.kind==='domain')return Boolean(names.domains[target.domainId]);
    return Boolean(names.domains[target.domainId]&&names.courses[target.courseId]);
  });
}

/** Where the proposal applies, in the learner's words. */
export function proposalPlace(proposal:Proposal,names:Names){
  const target=proposal.item.target;
  if(target.kind==='book')return 'Livre « '+(names.sources?.[target.sourceId]??'document')+' »';
  const domain=names.domains[target.domainId]??'Domaine';
  if(target.kind==='domain')return domain;
  return domain+' › '+(names.courses[target.courseId]??'Cours');
}

/** The course a proposal belongs to, when it belongs to one. */
export function proposalCourse(proposal:Proposal){
  const target=proposal.item.target;
  return target.kind==='book'||target.kind==='domain'?null:{domainId:target.domainId,courseId:target.courseId};
}

/** The book a proposal belongs to, when it is about a book chapter. */
export function proposalBook(proposal:Proposal){
  const target=proposal.item.target;
  return target.kind==='book'?target.sourceId:null;
}

export const proposalSource=(proposal:Proposal)=>{
  const source=proposal.item.sources[0];
  return source?(source.title?.trim()||source.domain):null;
};
