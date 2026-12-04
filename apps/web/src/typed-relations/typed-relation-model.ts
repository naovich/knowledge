import {domainRequest} from '../domains/domain-model';
import {identity,type NotionIdentity,type NotionTarget} from '../domains/notion-links-model';

export const relationLabels={prerequisite:'Prérequis',dependency:'Dépendance',contradiction:'Contradiction',deepening:'Approfondissement',source:'Source'} as const;
export type RelationType=keyof typeof relationLabels;
export type RelationDirection='outgoing'|'incoming'|'symmetric';
export type TypedRelation={
  id:string;type:RelationType;direction:RelationDirection;target:Omit<NotionTarget,'sources'>;
  rationale:string;revision:number;createdAt:string;updatedAt:string;
};

function path({domainId,courseId,sectionId,notionId}:NotionIdentity){
  return '/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/sections/'+encodeURIComponent(sectionId)+'/notions/'+encodeURIComponent(notionId)+'/typed-relations';
}
export function readTypedRelations(scope:NotionIdentity,filter:RelationType|'',signal:AbortSignal){
  return domainRequest<{relations:TypedRelation[];truncated:boolean}>(path(scope)+(filter?'?'+new URLSearchParams({type:filter}):''),signal);
}
export function createTypedRelation(scope:NotionIdentity,target:NotionIdentity,type:RelationType,rationale:string,signal:AbortSignal){
  return domainRequest<{relation:TypedRelation}>(path(scope),signal,'POST',{type,target:identity(target),...(rationale.trim()?{rationale}:{})});
}
const phrases:Record<Exclude<RelationType,'contradiction'>,string>={
  prerequisite:'est un prérequis de',dependency:'dépend de',deepening:'approfondit',source:'sert de source à',
};
export function relationSentence(type:RelationType,direction:RelationDirection,from:string,to:string){
  if(type==='contradiction')return '« '+from+' » et « '+to+' » se contredisent.';
  if(!Object.hasOwn(phrases,type)||!['incoming','outgoing'].includes(direction))return 'Sens de relation non pris en charge.';
  const [subject,object]=direction==='incoming'?[to,from]:[from,to];
  return '« '+subject+' » '+phrases[type]+' « '+object+' ».';
}
