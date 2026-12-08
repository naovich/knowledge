import { ApiError } from './model.ts';
import type { ConceptAnalysis } from './semantic-analysis.ts';
import type { Notion } from './notions.ts';

const endpoint = '/concepts/qualify';
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const record = (x:unknown):x is Record<string,unknown> => !!x && typeof x==='object' && !Array.isArray(x);
const invalid = () => new ApiError(502,'S3_QUALIFICATION_FAILED','S3 n’a pas renvoyé un rapprochement local vérifiable.');
const stale = () => new ApiError(409,'S3_QUALIFICATION_STALE','Les notions ou la source ont changé. Relance le rapprochement.');
const maxBytes=160*1024;
type Dependencies={
  port?:number;
  readAnalysis:(sourceId:string)=>Promise<{analysis?:ConceptAnalysis|null}>;
  readNotions:(domainId:string,courseId:string)=>Promise<Notion[]>;
  readReferences:(sourceId:string,ids:string[])=>Promise<{preparedVersion:string;blocks:ReadonlyArray<{blockId:string;sourceRef?:{page?:number}}> }>;
};
async function readJson(response:Response) {
  const reader=response.body?.getReader();
  if(!reader) throw invalid();
  const chunks:Uint8Array[]=[];let size=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes)throw invalid();
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))) as unknown;
  }finally{await reader.cancel().catch(()=>{});}
}
export function makeQualifiedNotions(deps:Dependencies){
  return async (sourceId:string,input:unknown)=>{
    if(!record(input)||Object.keys(input).length!==2||typeof input.domainId!=='string'||!id.test(input.domainId)||
      typeof input.courseId!=='string'||!id.test(input.courseId))
      throw new ApiError(400,'INVALID_QUALIFICATION_SCOPE','Choisis un domaine et un cours existants.');
    const {domainId,courseId}=input;
    const port=deps.port;
    if(!port||!Number.isSafeInteger(port)||port<1||port>65535)throw new ApiError(503,'S3_QUALIFICATION_DISABLED','Le rapprochement local S3 est indisponible.');
    const {analysis}=await deps.readAnalysis(sourceId);
    if(!analysis)throw new ApiError(409,'S2_CONCEPTS_REQUIRED','Détecte d’abord les notions candidates avec S2.');
    const notionRows=await deps.readNotions(domainId,courseId);
    if(notionRows.length>200||analysis.candidates.length>50)throw new ApiError(413,'QUALIFICATION_TOO_LARGE','Ce cours ou cette analyse dépasse la taille du pilote local.');
    const notions=new Map(notionRows.map(n=>[n.id,n]));
    const candidates=analysis.candidates.map(c=>({title:c.title.slice(0,160).trim(),...(c.description?{description:c.description.slice(0,600).trim()}:{}),
      blockIds:[...new Set(c.citations.map(ref=>ref.blockId))].slice(0,8)}));
    const blockIds=[...new Set(candidates.flatMap(c=>c.blockIds))];
    const refs=await deps.readReferences(sourceId,blockIds);
    const blocks=new Map(refs.blocks.map(b=>[b.blockId,b]));
    if(blockIds.some(block=>!blocks.has(block)))throw stale();
    let result:unknown;
    try{
      const body=JSON.stringify({sourceId,courseId,candidates,existingNotions:notionRows.map(n=>({notionId:n.id,courseId,title:n.name.slice(0,160).trim()}))});
      if(Buffer.byteLength(body,'utf8')>maxBytes)throw new ApiError(413,'QUALIFICATION_TOO_LARGE','Le rapprochement dépasse la taille du pilote local.');
      const response=await fetch('http://127.0.0.1:'+port+endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{'content-type':'application/json','x-knowledge-s3-mode':'mock'},body});
      if(!response.ok||response.headers.get('x-knowledge-s3-mode')!=='mock'){await response.body?.cancel();throw invalid();}
      result=await readJson(response);
    }catch(error){if(error instanceof ApiError)throw error;throw invalid();}
    const fresh=await deps.readAnalysis(sourceId);
    const freshRefs=await deps.readReferences(sourceId,[]);
    const freshNotions=await deps.readNotions(domainId,courseId);
    if(JSON.stringify(fresh.analysis)!==JSON.stringify(analysis)||freshRefs.preparedVersion!==refs.preparedVersion||
      JSON.stringify(freshNotions.map(n=>[n.id,n.revision,n.name]))!==JSON.stringify(notionRows.map(n=>[n.id,n.revision,n.name])))throw stale();
    if(!record(result)||result.contract!=='concept_qualification.v1'||result.executionMode!=='mock'||result.sourceId!==sourceId||
      result.courseId!==courseId||result.status!==(candidates.length?'ready':'empty')||!Array.isArray(result.notions)||
      result.notions.length!==candidates.length)throw invalid();
    const qualified=result.notions.map((row:unknown,i:number)=>{
      const candidate=candidates[i]!;
      if(!record(row)||row.title!==candidate.title||row.description!==(candidate.description||candidate.title)||
        !Array.isArray(row.blockIds)||JSON.stringify(row.blockIds)!==JSON.stringify(candidate.blockIds)||
        !Array.isArray(row.closestNotions)||row.closestNotions.length>5||
        !['already_present','close_to_existing','new_to_course','unqualified'].includes(String(row.noveltyStatus)))throw invalid();
      const seen=new Set<string>();
      const matches=row.closestNotions.map((n:unknown)=>{
        if(!record(n)||typeof n.notionId!=='string'||seen.has(n.notionId)||!['exact_folded','token_overlap'].includes(String(n.matchKind)))throw invalid();
        const match=notions.get(n.notionId);
        if(!match)throw invalid();
        seen.add(match.id);
        return {id:match.id,sectionId:match.sectionId,name:match.name,matchKind:n.matchKind};
      });
      const expected= !notionRows.length?'unqualified':matches[0]?.matchKind==='exact_folded'?'already_present':matches.length?'close_to_existing':'new_to_course';
      if(row.noveltyStatus!==expected)throw invalid();
      return {title:candidate.title,description:candidate.description||candidate.title,status:expected,matches,
        references:candidate.blockIds.map(blockId=>({blockId,page:blocks.get(blockId)?.sourceRef?.page}))};
    });
    return {mode:'mock',sourceId,domainId,courseId,preparedVersion:refs.preparedVersion,notions:qualified,
      partial:analysis.status==='partial'};
  };
}
