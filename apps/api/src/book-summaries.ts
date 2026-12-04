import { createHash } from 'node:crypto';

import type { BookStore } from './book.ts';
import { ApiError } from './model.ts';
import { projectS2Input } from './s2-transport.ts';
import { sourceIdPattern } from './storage.ts';
import { makeSummaryEngine,type SummaryOptions } from './summaries.ts';

const validVersion=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const segmentPattern=/^(?:p[1-9]\d{0,15}|s\d{1,8})$/;
const invalid=()=>new ApiError(400,'INVALID_BOOK_SUMMARY_VERSION','Choisis la version du passage affichée.');
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
function key(sourceId:string,segmentId:string){
  if(!sourceIdPattern.test(sourceId))throw new ApiError(404,'SOURCE_NOT_FOUND','Cette source n’existe pas.');
  if(!segmentPattern.test(segmentId))throw new ApiError(404,'BOOK_SEGMENT_NOT_FOUND','Ce passage n’existe pas dans la préparation du livre.');
  return sourceId+'_'+segmentId;
}

export async function makeBookSummaryStore(root:string,books:Pick<BookStore,'segmentPreparation'>,options:SummaryOptions){
  const engine=await makeSummaryEngine(root,'book-summaries',async (id,version)=>{
    if(!validVersion(version))throw invalid();
    const [sourceId,segmentId]=id.split('_');
    const {prepared,omitted}=await books.segmentPreparation(sourceId!,segmentId!,version);
    const input=projectS2Input(prepared);
    if(!input)return null;
    // The slot stores only the latest result for a segment; version + segment must verify
    // both before reading and before committing. A previous version can never serve its contents.
    const fingerprint=createHash('sha256').update('book-summary/v1\0').update(id).update('\0')
      .update(version).update('\0').update(input.fingerprint).digest('hex');
    return {...input,fingerprint,document:{...input.document,documentId:fingerprint.slice(0,16)},
      inputPartial:input.inputPartial||omitted};
  },options);
  return {
    async read(sourceId:string,segmentId:string,version:unknown){
      if(!validVersion(version))throw invalid();
      return {version,...await engine.read(key(sourceId,segmentId),version)};
    },
    async generate(sourceId:string,segmentId:string,request:unknown){
      if(!record(request)||!validVersion(request.version))throw invalid();
      const {version,...length}=request;
      return {version,...await engine.generate(key(sourceId,segmentId),length,version)};
    },
  };
}

export type BookSummaryStore=Awaited<ReturnType<typeof makeBookSummaryStore>>;
