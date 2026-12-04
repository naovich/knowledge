import type { BookStore } from './book.ts';
import type { BookSummaryStore } from './book-summaries.ts';
import { ApiError } from './model.ts';
import { attachFeedbackVersion, makeScopedSummaryFeedbackStore } from './summary-feedback.ts';

type Scope={sourceId:string;segmentId:string;preparationVersion:string};
const segmentPattern=/^(?:p[1-9]\d{0,15}|s\d{1,8})$/;
const preparationPattern=/^[a-f0-9]{64}$/;
export function readPassageSummaryVersion(query:string|undefined){
  const params=new URLSearchParams(query);
  const versions=params.getAll('version');
  if([...params.keys()].some(field=>field!=='version')||versions.length!==1||!preparationPattern.test(versions[0]!))
    throw new ApiError(400,'INVALID_BOOK_SUMMARY_VERSION','Indique une seule version du passage affiché.');
  return versions[0]!;
}
const keyOf=({sourceId,segmentId,preparationVersion}:Scope)=>[sourceId,preparationVersion,segmentId] as const;
export function decorateBookSummary<T extends Awaited<ReturnType<BookSummaryStore['read']>>>(
  sourceId:string,segmentId:string,result:T,
){
  return attachFeedbackVersion(keyOf({sourceId,segmentId,preparationVersion:result.version}),result);
}

export async function makeBookSummaryFeedbackStore(dataDir:string,summaries:Pick<BookSummaryStore,'read'>,books:Pick<BookStore,'segmentPreparation'>){
  const store=await makeScopedSummaryFeedbackStore<Scope>(dataDir,{
    directory:'book-summary-feedback',
    scopeFields:['segmentId','preparationVersion'],
    validScope:(value)=>typeof value.segmentId==='string'&&segmentPattern.test(value.segmentId)&&
      typeof value.preparationVersion==='string'&&preparationPattern.test(value.preparationVersion),
    keyOf,
    readSummary:({sourceId,segmentId,preparationVersion})=>summaries.read(sourceId,segmentId,preparationVersion),
    requireScope:({sourceId,segmentId,preparationVersion})=>books.segmentPreparation(sourceId,segmentId,preparationVersion),
  });
  return {create(sourceId:string,segmentId:string,preparationVersion:string,input:unknown){
    if(!segmentPattern.test(segmentId))
      throw new ApiError(404,'BOOK_SEGMENT_NOT_FOUND','Ce passage n’existe pas dans la préparation du livre.');
    return store.create({sourceId,segmentId,preparationVersion},input);
  }};
}
