import { createHash } from 'node:crypto';

import type { Prepared } from './model.ts';

export type S2Mode='mock'|'llm';
export type S2Citation={blockId:string;page?:number;timestampStartSec?:number;timestampEndSec?:number};
type Range={start:number;end:number;unit:'character';format:'plain'};
type SemanticDocument={
  documentId:string;fullText:string;fullTextFormat:'plain';
  blocks:{blockId:string;order:number;kind:string;fullTextRange:Range}[];
  processingLimits:{code:string;message:string}[];
};
export type SemanticInput={
  fingerprint:string;document:SemanticDocument;citations:Map<string,S2Citation>;
  inputPartial:boolean;s1Partial:boolean;
};
export const maxS2RequestBytes=1024*1024; // Fastify's default S2 HTTP limit.
export const maxS2ResponseBytes=2*1024*1024;
const blockPattern=/^b\d{4,20}$/;
const fromHash=(text:string)=>createHash('sha256').update(text).digest('hex');

export function projectS2Input(prepared:Prepared|null):SemanticInput|null{
  if(!prepared)return null;
  let partial=false;
  const seen=new Set<string>();
  const entries=(prepared.blocks??[]).filter(block=>{
    if(!blockPattern.test(block.blockId)||seen.has(block.blockId)||!block.text.trim()){
      // Empty visual/navigation blocks carry no text and normally need no warning.
      if(block.text.trim())partial=true;
      return false;
    }
    seen.add(block.blockId);
    return true;
  });
  if(!entries.length)return null;

  let fullText=prepared.fullText??'';
  let cursor=0;
  let located:Range[]=[];
  for(const block of entries){
    const text=block.text.trim();
    const old=block.fullTextRange;
    const verified=old&&old.start>=cursor&&fullText.slice(old.start,old.end).trim()===text?old:null;
    const start=verified?verified.start:fullText.indexOf(text,cursor);
    if(start<0)break;
    const end=verified?verified.end:start+text.length;
    located.push({start,end,unit:'character',format:'plain'});
    cursor=end;
  }
  if(located.length!==entries.length){
    // Historical preparations may retain actual S1 block text but not align to a common full text.
    // Reconstruct from those exact blocks; no synthetic citation IDs are created.
    partial=true;
    located=[];cursor=0;
    fullText=entries.map(block=>{
      const text=block.text.trim(),end=cursor+text.length;
      located.push({start:cursor,end,unit:'character',format:'plain'});
      cursor=end+2;
      return text;
    }).join('\n\n');
  }else if(fullText.trim()){
    // S2 consumes the referenced ranges. Flag substantial text outside them, not page separators.
    let position=0;
    for(const range of located){
      if(/[\p{L}\p{N}]/u.test(fullText.slice(position,range.start)))partial=true;
      position=range.end;
    }
    if(/[\p{L}\p{N}]/u.test(fullText.slice(position)))partial=true;
  }
  const s1Partial=Boolean(prepared.processingLimits?.length);
  const blocks=entries.map((block,order)=>({blockId:block.blockId,order,kind:block.kind??'paragraph',fullTextRange:located[order]!}));
  const fingerprint=fromHash('knowledge-summary-v1\0'+JSON.stringify(prepared));
  return {
    fingerprint,
    document:{documentId:fingerprint.slice(0,16),fullText,fullTextFormat:'plain',blocks,
      processingLimits:s1Partial?[{code:'S1_PREPARATION_LIMITED',message:'The preparation has coverage limits.'}]:[]},
    citations:new Map(entries.map(({blockId,sourceRef})=>[blockId,{blockId,...(sourceRef?.page?{page:sourceRef.page}:{}),
      ...(sourceRef?.timestampStartSec!==undefined&&sourceRef.timestampEndSec!==undefined
        ?{timestampStartSec:sourceRef.timestampStartSec,timestampEndSec:sourceRef.timestampEndSec}:{})}])),
    inputPartial:partial,s1Partial,
  };
}


async function parseResponse(response:Response):Promise<unknown>{
  const reader=response.body?.getReader();
  if(!reader)throw new Error('Invalid S2 response body.');
  let total=0; const chunks:Buffer[]=[];
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>maxS2ResponseBytes){await reader.cancel();throw new Error('Invalid S2 response body.');}
      chunks.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total))) as unknown;
}


export async function postS2(port:number,mode:S2Mode,wire:string,signal:AbortSignal):Promise<unknown>{
  // No redirect, URL supplied by source text/UI, or outbound provider call here.
  const response=await fetch('http://127.0.0.1:'+port+'/v1/semantic/analyze',{
    method:'POST',redirect:'error',signal,body:wire,
    headers:{'content-type':'application/json',accept:'application/json','x-execution-mode':mode},
  });
  if(!response.ok){await response.body?.cancel();throw new Error('S2 rejected the analysis request.');}
  return await parseResponse(response);
}
