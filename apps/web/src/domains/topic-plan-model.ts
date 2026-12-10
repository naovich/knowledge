import type {TargetLevel} from './course-model.ts';

/* E3-US01 first slice: a read-only S3 mock preview from an explicit topic. No source, no course integration. */

export const topicPlanLimits={topicMin:3,topicMax:200,objectiveMin:10,objectiveMax:1000} as const;
export const topicPlanDisclosure='S3 mock — pas une IA' as const;
export const topicModelPlanDisclosure='Plan proposé par l’IA, sans source — à vérifier' as const;
export type TopicPlanMode='mock'|'model';

export type TopicPlanInput={topic:string;objective:string;targetLevel:TargetLevel};
export type TopicPlanItem={id:string;title:string;description:string;provenance:'generated'};
export type TopicPlanModule={id:string;title:string;items:TopicPlanItem[]};
export type TopicPlanPreview={
  schemaVersion:1;proposalKind:'s3-mock-topic-preview'|'s3-model-topic-preview';executionMode:TopicPlanMode;
  disclosure:typeof topicPlanDisclosure|typeof topicModelPlanDisclosure;
  readOnly:true;origin:'generated_without_source';courseId:string;courseRevision:number;targetLevel:TargetLevel;
  topic:string;objective:string;title:string;modules:TopicPlanModule[];warnings:Array<{code:string;message:string}>;
};

export class TopicPlanResponseError extends Error{}
const plainWords=(text:string)=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const broadTopic=/^(?:(?:les?|la|l) )?(?:maths|mathematiques|histoire|geographie|informatique|programmation|physique|chimie|biologie|sciences|finance|economie|philosophie|anglais|francais|espagnol)$/u;
const genericObjective=/^(?:(?:je veux |je voudrais )?(?:comprendre|decouvrir|apprendre|reviser|etudier|voir|connaitre|maitriser) (?:tout|le sujet|ce sujet|les bases|les bases du sujet|le sujet en general)|tout savoir(?: sur le sujet)?|les bases|un peu de tout)$/u;

/** Conservative form guidance, not a model's judgment and never a mandatory block. */
export function topicClarificationQuestion(input:Pick<TopicPlanInput,'topic'|'objective'>):string|null{
  const topic=plainWords(input.topic),objective=plainWords(input.objective);
  const noArticle=(value:string)=>value.replace(/^(?:les?|la|l) /u,'');
  const generic=genericObjective.test(objective)||noArticle(objective)===noArticle(topic)||
    ['comprendre ','decouvrir ','apprendre ','etudier '].some(verb=>
      objective.startsWith(verb)&&noArticle(objective.slice(verb.length))===noArticle(topic));
  if(!generic)return null;
  return broadTopic.test(topic)
    ?'Par quelle partie du sujet veux-tu commencer ?'
    :'Qu’aimerais-tu être capable de faire après ce cours ?';
}


const levels=new Set<string>(['beginner','intermediate','advanced','expert']);
const isRecord=(value:unknown):value is Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const prototype=Object.getPrototypeOf(value);
  return prototype===Object.prototype||prototype===null;
};
const hasControl=(value:string)=>[...value].some(character=>{
  const code=character.codePointAt(0)!;
  return code<0x20&&code!==0x0a&&code!==0x0d&&code!==0x09||code===0x7f;
});
const wellFormed=(value:string)=>!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value);

/** Normalizes the form and returns the exact payload the server accepts, or the first field to correct. */
export function readTopicPlanInput(raw:{topic:string;objective:string;targetLevel:TargetLevel|''}):
  {ok:true;input:TopicPlanInput}|{ok:false;field:'topic'|'objective'|'targetLevel';message:string}{
  const topic=raw.topic.normalize('NFC').replace(/\s+/gu,' ').trim();
  const objective=raw.objective.normalize('NFC').replace(/\r\n?/gu,'\n').trim();
  if(topic.length<topicPlanLimits.topicMin||topic.length>topicPlanLimits.topicMax||hasControl(topic)||!wellFormed(topic))
    return {ok:false,field:'topic',message:`Indique un sujet précis de ${topicPlanLimits.topicMin} à ${topicPlanLimits.topicMax} caractères.`};
  if(objective.length<topicPlanLimits.objectiveMin||objective.length>topicPlanLimits.objectiveMax||hasControl(objective)||!wellFormed(objective))
    return {ok:false,field:'objective',message:`Décris l’objectif en ${topicPlanLimits.objectiveMin} à ${topicPlanLimits.objectiveMax} caractères.`};
  if(!levels.has(raw.targetLevel))return {ok:false,field:'targetLevel',message:'Choisis explicitement le niveau cible.'};
  return {ok:true,input:{topic,objective,targetLevel:raw.targetLevel as TargetLevel}};
}

function exactKeys(value:Record<string,unknown>,keys:readonly string[]){
  const own=Reflect.ownKeys(value);
  return own.length===keys.length&&own.every(key=>typeof key==='string'&&keys.includes(key));
}
function text(value:unknown,maximum:number):value is string{
  return typeof value==='string'&&value.length>0&&value.length<=maximum&&wellFormed(value);
}
function fail():never{throw new TopicPlanResponseError('Invalid S3 mock topic preview.');}

const proposalKeys=['schemaVersion','proposalKind','executionMode','disclosure','readOnly','origin','courseId','courseRevision',
  'targetLevel','topic','objective','title','modules','warnings'] as const;

/**
 * Accepts only the closed, source-free shape for the request just sent. Any extra
 * field (source IDs, refs, adoption, draft IDs…) or any non-generated item is refused.
 */
export function parseTopicPlanPreview(value:unknown,expected:{courseId:string;input:TopicPlanInput;mode?:TopicPlanMode}):TopicPlanPreview{
  if(!isRecord(value)||!exactKeys(value,proposalKeys))fail();
  // A stored draft may come from either mode; a fresh answer must match the mode just requested.
  const mode=value.executionMode==='model'?'model':value.executionMode==='mock'?'mock':fail();
  if(expected.mode!==undefined&&mode!==expected.mode)fail();
  const kind=mode==='model'?'s3-model-topic-preview' as const:'s3-mock-topic-preview' as const;
  const disclosure=mode==='model'?topicModelPlanDisclosure:topicPlanDisclosure;
  if(value.schemaVersion!==1||value.proposalKind!==kind||
    value.disclosure!==disclosure||value.readOnly!==true||value.origin!=='generated_without_source'||
    value.courseId!==expected.courseId||!Number.isSafeInteger(value.courseRevision)||Number(value.courseRevision)<1||
    value.targetLevel!==expected.input.targetLevel||value.topic!==expected.input.topic||value.objective!==expected.input.objective||
    !text(value.title,300)||!Array.isArray(value.modules)||value.modules.length<1||value.modules.length>32||
    !Array.isArray(value.warnings)||value.warnings.length>64)fail();
  const moduleIds=new Set<string>();
  const modules=value.modules.map(module=>{
    if(!isRecord(module)||!exactKeys(module,['id','title','items'])||!text(module.id,128)||moduleIds.has(module.id)||
      !text(module.title,300)||!Array.isArray(module.items)||module.items.length<1||module.items.length>64)fail();
    moduleIds.add(module.id);
    const itemIds=new Set<string>();
    return {id:module.id,title:module.title,items:module.items.map(item=>{
      if(!isRecord(item)||!exactKeys(item,['id','title','description','provenance'])||!text(item.id,128)||itemIds.has(item.id)||
        !text(item.title,300)||!text(item.description,4000)||item.provenance!=='generated')fail();
      itemIds.add(item.id);
      return {id:item.id,title:item.title,description:item.description,provenance:'generated' as const};
    })};
  });
  const warnings=value.warnings.map(warning=>{
    if(!isRecord(warning)||!exactKeys(warning,['code','message'])||!text(warning.code,80)||!text(warning.message,2000))fail();
    return {code:warning.code,message:warning.message};
  });
  return {
    schemaVersion:1,proposalKind:kind,executionMode:mode,disclosure,readOnly:true,
    origin:'generated_without_source',courseId:expected.courseId,courseRevision:Number(value.courseRevision),
    targetLevel:expected.input.targetLevel,topic:expected.input.topic,objective:expected.input.objective,
    title:value.title,modules,warnings,
  };
}


const maxTopicDraftChars=256_000;
const topicDraftKey=(domainId:string,courseId:string)=>'knowledge.topic-plan-preview.v1:'+JSON.stringify([domainId,courseId]);
type TopicDraftStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
type TopicDraftSnapshot={raw:string|null;preview:TopicPlanPreview|null};
function checkedTopicDraft(value:unknown,courseId:string){
  if(!isRecord(value)||typeof value.topic!=='string'||typeof value.objective!=='string'||
    typeof value.targetLevel!=='string'||!levels.has(value.targetLevel))fail();
  const checked=readTopicPlanInput({topic:value.topic,objective:value.objective,targetLevel:value.targetLevel as TargetLevel});
  if(!checked.ok)fail();
  return parseTopicPlanPreview(value,{courseId,input:checked.input});
}

export function readTopicDraft(domainId:string,courseId:string,storage:TopicDraftStorage=localStorage):TopicDraftSnapshot {
  const raw=storage.getItem(topicDraftKey(domainId,courseId));
  if(raw===null||raw.length>maxTopicDraftChars)return {raw,preview:null};
  try{return {raw,preview:checkedTopicDraft(JSON.parse(raw),courseId)};}catch{return {raw,preview:null};}
}

export function saveTopicDraft(domainId:string,courseId:string,preview:TopicPlanPreview,expected:string|null,storage:TopicDraftStorage=localStorage){
  const key=topicDraftKey(domainId,courseId);
  if(storage.getItem(key)!==expected)return false;
  const raw=JSON.stringify(checkedTopicDraft(preview,courseId));
  if(raw.length>maxTopicDraftChars)throw new TopicPlanResponseError('Topic draft exceeds its storage limit.');
  storage.setItem(key,raw);
  return true;
}

export function deleteTopicDraft(domainId:string,courseId:string,expected:string,storage:TopicDraftStorage=localStorage){
  const key=topicDraftKey(domainId,courseId);
  if(storage.getItem(key)!==expected)return false;
  storage.removeItem(key);
  return true;
}
