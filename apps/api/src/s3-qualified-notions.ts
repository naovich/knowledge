import { createHash } from 'node:crypto';
import type { makeDetectionDecisionStore } from './detection-decisions.ts';
import { ApiError } from './model.ts';
import type { ConceptAnalysis } from './semantic-analysis.ts';
import type { Notion, NotionStore } from './notions.ts';
import type { StructureNode } from './course-structure.ts';

const endpoint = '/concepts/qualify';
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const record = (x:unknown):x is Record<string,unknown> => !!x && typeof x==='object' && !Array.isArray(x);
const invalid = () => new ApiError(502,'S3_QUALIFICATION_FAILED','S3 n’a pas renvoyé un rapprochement local vérifiable.');
const stale = () => new ApiError(409,'S3_QUALIFICATION_STALE','Les notions ou la source ont changé. Relance le rapprochement.');
const maxBytes=160*1024;
const partPattern=/^[a-z]+-\d{1,6}$/u;
// The optional `partId` key: absent for the whole source, or the id of a book chapter.
function readPart(input:Record<string,unknown>,expectedKeys:number){
  const keys=Object.keys(input).length;
  if(!Object.hasOwn(input,'partId'))return keys===expectedKeys?{ok:true as const}:{ok:false as const};
  return keys===expectedKeys+1&&typeof input.partId==='string'&&partPattern.test(input.partId)?{ok:true as const,partId:input.partId}:{ok:false as const};
}
type Decisions=Awaited<ReturnType<typeof makeDetectionDecisionStore>>;
type Dependencies={
  decisions:Pick<Decisions,'read'>;
  port?:number;
  /** E2-US05/E2-US13: ask S3 for a semantic qualification by the model (opt-in KNOWLEDGE_S3_QUALIFICATION_MODEL). */
  modelEnabled?:boolean;
  // `partId` reads the notions of one book chapter (E11-US07) instead of the whole source.
  readAnalysis:(sourceId:string,partId?:string)=>Promise<{analysis?:ConceptAnalysis|null}>;
  readCourseContext:(domainId:string,courseId:string)=>Promise<{notions:Notion[];nodes:StructureNode[];structureRevision:number}>;
  readReferences:(sourceId:string,ids:string[])=>Promise<{preparedVersion:string;blocks:ReadonlyArray<{blockId:string;sourceRef?:{page?:number}}> }>;
};
function courseDestinations(nodes:readonly StructureNode[]){
  const items=new Map(nodes.map(node=>[node.id,node]));
  return nodes.flatMap(section=>{
    if(section.kind!=='section')return [];
    const chapter=items.get(section.parentId);
    const module=chapter&&items.get(chapter.parentId);
    if(chapter?.kind!=='chapter'||module?.kind!=='module')return [];
    return [{section,destination:{sectionId:section.id,sectionName:section.name,chapterName:chapter.name,moduleName:module.name}}];
  });
}

// A placement hint requires a shared, current passage, not a title or a model claim.
export function findSourcedSectionHints(nodes:readonly StructureNode[], sourceId:string, preparedVersion:string, blockIds:readonly string[]){
  const wanted=new Set(blockIds);
  const hints=courseDestinations(nodes).flatMap(({section,destination})=>{
    if(section.origin?.kind!=='s3-learning-plan'||section.origin.provenanceKind!=='source')return [];
    const matched=[...new Set(section.origin.refs.filter(ref=>ref.sourceId===sourceId&&
      ref.preparedVersion===preparedVersion&&wanted.has(ref.blockId)).map(ref=>ref.blockId))].sort();
    return matched.length?[{...destination,matchedBlockIds:matched}]:[];
  });
  return hints.sort((a,b)=>b.matchedBlockIds.length-a.matchedBlockIds.length||a.sectionId.localeCompare(b.sectionId)).slice(0,5);
}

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
export function qualificationAnalysisRevision(analysis:ConceptAnalysis){
  return createHash('sha256').update(JSON.stringify(analysis)).digest('hex');
}
class ModelDisabled extends Error {}
const statuses=['already_present','close_to_existing','uncertain','new_to_course','unqualified'];
export function makeQualifiedNotions(deps:Dependencies){
  // Model verdicts by exact request body: adopting or deciding re-reads the same verdicts instead of asking again.
  const modelCache=new Map<string,unknown>();
  let modelDisabled=false;
  async function askS3(port:number,body:string,mode:'mock'|'model'){
    const response=await fetch('http://127.0.0.1:'+port+endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(mode==='model'?95_000:6000),
      headers:{'content-type':'application/json','x-knowledge-s3-mode':mode},body});
    if(mode==='model'&&response.status===400){
      const answer=await response.json().catch(()=>null) as {error?:{code?:string}}|null;
      if(answer?.error?.code==='MODEL_MODE_DISABLED')throw new ModelDisabled();
      throw invalid();
    }
    if(!response.ok||response.headers.get('x-knowledge-s3-mode')!==mode){await response.body?.cancel();throw invalid();}
    return await readJson(response);
  }
  return async (sourceId:string,input:unknown,options:{semantic?:boolean|'cached'}={})=>{
    const part=record(input)?readPart(input,2):{ok:false as const};
    if(!record(input)||!part.ok||typeof input.domainId!=='string'||!id.test(input.domainId)||
      typeof input.courseId!=='string'||!id.test(input.courseId))
      throw new ApiError(400,'INVALID_QUALIFICATION_SCOPE','Choisis un domaine et un cours existants.');
    const {domainId,courseId}=input;
    const partId=part.partId;
    const port=deps.port;
    if(!port||!Number.isSafeInteger(port)||port<1||port>65535)throw new ApiError(503,'S3_QUALIFICATION_DISABLED','Le rapprochement local S3 est indisponible.');
    const {analysis}=await deps.readAnalysis(sourceId,partId);
    if(!analysis)throw new ApiError(409,'S2_CONCEPTS_REQUIRED','Détecte d’abord les notions candidates avec S2.');
    const context=await deps.readCourseContext(domainId,courseId);
    const notionRows=context.notions;
    if(notionRows.length>200||analysis.candidates.length>50)throw new ApiError(413,'QUALIFICATION_TOO_LARGE','Ce cours ou cette analyse dépasse la taille du pilote local.');
    const notions=new Map(notionRows.map(n=>[n.id,n]));
    const candidates=analysis.candidates.map(c=>({title:c.title.slice(0,160).trim(),...(c.description?{description:c.description.slice(0,600).trim()}:{}),
      blockIds:[...new Set(c.citations.map(ref=>ref.blockId))].slice(0,8)}));
    const blockIds=[...new Set(candidates.flatMap(c=>c.blockIds))];
    const refs=await deps.readReferences(sourceId,blockIds);
    const blocks=new Map(refs.blocks.map(b=>[b.blockId,b]));
    if(blockIds.some(block=>!blocks.has(block)))throw stale();
    // Checks one S3 answer against the request; throws invalid() when it does not hold.
    const check=(result:unknown,mode:'mock'|'model')=>{
    if(!record(result)||result.contract!=='concept_qualification.v1'||result.executionMode!==mode||result.sourceId!==sourceId||
      result.courseId!==courseId||result.status!==(candidates.length?'ready':'empty')||!Array.isArray(result.notions)||
      result.notions.length!==candidates.length)throw invalid();
    return result.notions.map((row:unknown,i:number)=>{
      const candidate=candidates[i]!;
      if(!record(row)||row.title!==candidate.title||row.description!==(candidate.description||candidate.title)||
        !Array.isArray(row.blockIds)||JSON.stringify(row.blockIds)!==JSON.stringify(candidate.blockIds)||
        !Array.isArray(row.closestNotions)||row.closestNotions.length>5||
        !statuses.includes(String(row.noveltyStatus))||(mode==='model'&&(typeof row.rationale!=='string'||!row.rationale.trim()||row.rationale.length>300)))throw invalid();
      const seen=new Set<string>();
      const matches=row.closestNotions.map((n:unknown)=>{
        if(!record(n)||typeof n.notionId!=='string'||seen.has(n.notionId)||!(mode==='model'?['semantic_model']:['exact_folded','homonym_uncertain','token_overlap']).includes(String(n.matchKind)))throw invalid();
        const match=notions.get(n.notionId);
        if(!match)throw invalid();
        seen.add(match.id);
        return {id:match.id,sectionId:match.sectionId,name:match.name,matchKind:n.matchKind};
      });
      let expected:string;
      if(mode==='model'){
        // The model's verdict stands only when it agrees with its own list of related notions.
        expected=String(row.noveltyStatus);
        const count=matches.length;
        if(!notionRows.length?expected!=='unqualified':expected==='unqualified'||(expected==='already_present'&&count!==1)||
          (expected==='new_to_course'&&count)||((expected==='close_to_existing'||expected==='uncertain')&&!count))throw invalid();
      }else{
        const exact=matches.filter(m=>m.matchKind==='exact_folded').length;
        const uncertain=matches.some(m=>m.matchKind==='homonym_uncertain');
        if(exact>1||(exact&&uncertain))throw invalid();
        expected= !notionRows.length?'unqualified':exact?'already_present':uncertain?'uncertain':matches.length?'close_to_existing':'new_to_course';
        if(row.noveltyStatus!==expected)throw invalid();
      }
      return {candidate,row,matches,expected};
    });
    };
    let checked:ReturnType<typeof check>=[];
    let mode:'mock'|'model'='mock',modelFallback=false;
    try{
      const body=JSON.stringify({sourceId,courseId,candidates,existingNotions:notionRows.map(n=>({notionId:n.id,courseId,title:n.name.slice(0,160).trim(),
        ...(n.definition?{definition:n.definition.slice(0,600).trim()}:{}),
      }))});
      if(Buffer.byteLength(body,'utf8')>maxBytes)throw new ApiError(413,'QUALIFICATION_TOO_LARGE','Le rapprochement dépasse la taille du pilote local.');
      const semantic=options.semantic??(deps.modelEnabled===true&&!modelDisabled);
      if(semantic!==false){
        const key=createHash('sha256').update(body).digest('hex');
        const cached=modelCache.get(key);
        // 'cached' never calls the model: an adoption or a decision reuses the verdicts already shown, or the title match.
        if(cached!==undefined||semantic===true)try{
          const result=cached??await askS3(port,body,'model');
          checked=check(result,'model');
          mode='model';
          modelCache.delete(key);modelCache.set(key,result);
          while(modelCache.size>40)modelCache.delete(modelCache.keys().next().value!);
        }catch(error){
          modelCache.delete(key);
          if(error instanceof ModelDisabled){if(!modelDisabled)console.error('Knowledge API: S3 refuses semantic qualification (KNOWLEDGE_S3_QUALIFICATION_MODEL is off on S3); using the title match.');modelDisabled=true;}
          else modelFallback=semantic===true;
        }
      }
      if(mode==='mock')checked=check(await askS3(port,body,'mock'),'mock');
    }catch(error){if(error instanceof ApiError)throw error;throw invalid();}
    const fresh=await deps.readAnalysis(sourceId,partId);
    const freshRefs=await deps.readReferences(sourceId,[]);
    const freshContext=await deps.readCourseContext(domainId,courseId);
    const freshNotions=freshContext.notions;
    if(JSON.stringify(fresh.analysis)!==JSON.stringify(analysis)||freshRefs.preparedVersion!==refs.preparedVersion||freshContext.structureRevision!==context.structureRevision||
      JSON.stringify(freshNotions.map(n=>[n.id,n.sectionId,n.revision,n.name,n.definition]))!==JSON.stringify(notionRows.map(n=>[n.id,n.sectionId,n.revision,n.name,n.definition])))throw stale();
    const qualified=checked.map(({candidate,row,matches,expected})=>{
      // The key ignores the chapter: the same candidate (title, description, passages) found on the whole source or on its
      // chapter shares one decision and one adoption, so a suggestion ignored once is not offered again.
      const candidateKey=createHash('sha256').update(JSON.stringify([domainId,courseId,sourceId,refs.preparedVersion,analysis.executionMode,candidate])).digest('hex');
      return {candidateKey,title:candidate.title,description:candidate.description||candidate.title,status:expected,matches,
        ...(mode==='model'?{rationale:String(row.rationale).replace(/\s+/gu,' ').trim()}:{}),
        adopted: freshNotions.filter(n=>n.detectionOrigin?.candidateKey===candidateKey).map(n=>({id:n.id,sectionId:n.sectionId})),
        placements:mode==='mock'&&expected==='already_present'?[]:findSourcedSectionHints(freshContext.nodes,sourceId,refs.preparedVersion,candidate.blockIds),
        references:candidate.blockIds.map(blockId=>({blockId,page:blocks.get(blockId)?.sourceRef?.page}))};
    });
    const unique=[...new Map(qualified.map(row=>[row.candidateKey,row])).values()];
    return {mode,...(modelFallback?{modelFallback:true}:{}),detectionMode:analysis.executionMode,sourceId,domainId,courseId,...(partId?{partId}:{}),preparedVersion:refs.preparedVersion,
      analysisRevision:qualificationAnalysisRevision(analysis),
      structureRevision:freshContext.structureRevision,destinations:courseDestinations(freshContext.nodes).map(row=>row.destination),
      notions:await Promise.all(unique.map(async row=>({...row,decision:await deps.decisions.read(row.candidateKey)}))),
      partial:analysis.status==='partial'};
  };
}


// Explicit single adoption in an attested section. No provider call or source text transmission.
export function makeDetectedNotionActions(qualify:ReturnType<typeof makeQualifiedNotions>,store:Pick<NotionStore,'get'|'createFromDetection'>,decisions:Decisions){
  const active=new Set<string>();
  const validKey=(key:unknown):key is string=>typeof key==='string'&&/^[a-f0-9]{64}$/u.test(key);
  async function locked<T>(domainId:string,courseId:string,run:()=>Promise<T>){
    const scope=domainId+':'+courseId;
    if(active.has(scope))throw new ApiError(409,'DETECTION_ADOPTION_BUSY','Une action est en cours pour ce cours. Réessaie dans un instant.');
    active.add(scope);
    try{return await run();}
    finally{active.delete(scope);}
  }
  return {
    async adopt(sourceId:string,input:unknown){
      const part=record(input)?readPart(input,8):{ok:false as const};
      if(!record(input)||!part.ok||typeof input.domainId!=='string'||!id.test(input.domainId)||
        typeof input.courseId!=='string'||!id.test(input.courseId)||typeof input.sectionId!=='string'||!id.test(input.sectionId)||
        !validKey(input.candidateKey)||input.confirm!==true||typeof input.expectedDecisionRevision!=='number'||
        !Number.isSafeInteger(input.expectedDecisionRevision)||input.expectedDecisionRevision<0||
        (input.placement!=='suggested'&&input.placement!=='manual')||
        typeof input.expectedStructureRevision!=='number'||!Number.isSafeInteger(input.expectedStructureRevision)||input.expectedStructureRevision<0)
        throw new ApiError(400,'INVALID_DETECTION_ADOPTION','Confirme la notion et sa section dans le cours.');
      const {domainId,courseId,sectionId,candidateKey,expectedDecisionRevision,placement,expectedStructureRevision}=input;
      return locked(domainId,courseId,async()=>{
        const latest=await qualify(sourceId,{domainId,courseId,...(part.partId?{partId:part.partId}:{})},{semantic:'cached'});
        const item=latest.notions.find(n=>n.candidateKey===candidateKey);
        if(!item)throw stale();
        const previous=item.adopted.find(n=>n.sectionId===sectionId);
        if(previous)return {notion:await store.get(domainId,courseId,sectionId,previous.id),replayed:true};
        // A model verdict « already present » is advice: only the exact title match (mock rule) blocks the addition.
        if(item.adopted.length||(latest.mode==='mock'&&item.status==='already_present'))
          throw new ApiError(409,'DETECTION_ALREADY_PRESENT','Une notion correspondante existe déjà dans le cours.');
        if(item.decision.status!=='undecided'||item.decision.revision!==expectedDecisionRevision)
          throw new ApiError(409,'DETECTION_DECISION_CHANGED','La décision a changé. Relance le rapprochement et vérifie la suggestion avant de l’ajouter.');
        if(latest.structureRevision!==expectedStructureRevision||
          !latest.destinations.some(p=>p.sectionId===sectionId)||
          (placement==='suggested'&&!item.placements.some(p=>p.sectionId===sectionId)))
          throw new ApiError(409,'DETECTION_PLACEMENT_CHANGED','Le choix de section n’est plus valide. Relance le rapprochement.');
        if(!item.references.length)
          throw new ApiError(409,'DETECTION_SOURCE_REQUIRED','Aucun passage source vérifié ne permet d’ajouter cette notion.');
        return store.createFromDetection(domainId,courseId,sectionId,{
          name:item.title,title:item.title,...(item.description!==item.title?{definition:item.description}:{}),
        },{
          kind:'s2-detection',mode:latest.detectionMode,sourceId,preparedVersion:latest.preparedVersion,candidateKey,
          blockIds:item.references.map(r=>r.blockId),...(part.partId?{partId:part.partId}:{}),
        });
      });
    },
    async decide(sourceId:string,input:unknown){
      const part=record(input)?readPart(input,5):{ok:false as const};
      if(!record(input)||!part.ok||typeof input.domainId!=='string'||!id.test(input.domainId)||
        typeof input.courseId!=='string'||!id.test(input.courseId)||!validKey(input.candidateKey))
        throw new ApiError(400,'INVALID_DETECTION_DECISION','Choisis une décision pour cette suggestion dans ce cours.');
      const {domainId,courseId,candidateKey,status,expectedRevision}=input;
      return locked(domainId,courseId,async()=>{
        const latest=await qualify(sourceId,{domainId,courseId,...(part.partId?{partId:part.partId}:{})},{semantic:'cached'});
        const item=latest.notions.find(n=>n.candidateKey===candidateKey);
        if(!item)throw stale();
        if(item.adopted.length)throw new ApiError(409,'DETECTION_ALREADY_PRESENT','Cette suggestion est déjà ajoutée au cours.');
        return {decision:await decisions.set(candidateKey,status,expectedRevision)};
      });
    },
  };
}
