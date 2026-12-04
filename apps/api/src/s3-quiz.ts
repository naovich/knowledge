/** Provisional, pure boundary for future S3 quiz proposals. It performs no grading or I/O. */
const levels=['beginner','intermediate','advanced','expert'] as const;
type Level=typeof levels[number];
type Locator={page?:number;timestampStartSec?:number;timestampEndSec?:number};
type SourceIdentity={documentId:string;blockId:string};
type CanonicalCitation=SourceIdentity&Locator;
type ContextNotion={id:string;label:string;sourceRefs:readonly SourceIdentity[]};
type CanonicalNotion=Pick<ContextNotion,'id'|'label'>;
export type QuizContext={
  level:Level;
  documents:readonly {documentId:string;blocks:readonly {blockId:string;sourceRef?:Locator}[]}[];
  notions:readonly ContextNotion[];
};
type Common={id:string;level:Level;notions:CanonicalNotion[];sourceRefs:CanonicalCitation[];explanation:string};
type Choice={id:string;text:string};
export type S3QuizQuestion=Common&(
  | {kind:'multiple_choice';question:string;choices:Choice[];correctChoiceId:string}
  | {kind:'true_false';statement:string;expectedAnswer:boolean}
);
type ErrorCode='INVALID_CONTEXT'|'INVALID_RESPONSE'|'INVALID_QUESTION'|'INVALID_NOTION'|'INVALID_CITATION'|'INVALID_ANSWER'|'AMBIGUOUS_QUESTION';
type Failure={ok:false;error:{code:ErrorCode;path:string}};
type Result={ok:true;result:{kind:'quiz';questions:S3QuizQuestion[]}}|Failure;
const fail=(code:ErrorCode,path:string):Failure=>({ok:false,error:{code,path}});

const levelValues=new Set<Level>(levels);
const notionId=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const documentId=/^[a-f0-9]{16}$/;
const blockId=/^b\d{4,20}$/;
const opaqueId=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const matches=(pattern:RegExp,v:unknown):v is string=>typeof v==='string'&&pattern.test(v);
const second=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const page=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const present=(v:Record<string,unknown>,key:string)=>Object.hasOwn(v,key);
const shape=(v:Record<string,unknown>,allowed:readonly string[])=>Reflect.ownKeys(v).every(key=>typeof key==='string'&&allowed.includes(key));
const record=(v:unknown):v is Record<string,unknown>=>{
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const prototype=Object.getPrototypeOf(v);
  return prototype===null||prototype===Object.prototype;
};
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max&&v.isWellFormed()&&Boolean(v.trim())&&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const keyOf=(ref:SourceIdentity)=>ref.documentId+':'+ref.blockId;
const comparable=(v:string)=>v.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ');

function sourceKey(ref:unknown){
  if(!record(ref)||!shape(ref,['documentId','blockId'])||!matches(documentId,ref.documentId)||!matches(blockId,ref.blockId))
    return undefined;
  return keyOf({documentId:ref.documentId,blockId:ref.blockId});
}

function indexContext(context:QuizContext){
  if(!record(context)||!levelValues.has(context.level)||!Array.isArray(context.documents)||context.documents.length>20||
    !Array.isArray(context.notions)||context.notions.length>100)return fail('INVALID_CONTEXT','context');
  const documents=new Set<string>(),citations=new Map<string,CanonicalCitation>();
  for(const [i,doc] of context.documents.entries()){
    if(!record(doc)||!matches(documentId,doc.documentId)||documents.has(doc.documentId)||
      !Array.isArray(doc.blocks)||citations.size+doc.blocks.length>5000)
      return fail('INVALID_CONTEXT','context.documents.'+i);
    documents.add(doc.documentId);
    for(const [j,block] of doc.blocks.entries()){
      const path='context.documents.'+i+'.blocks.'+j;
      if(!record(block)||!matches(blockId,block.blockId))return fail('INVALID_CONTEXT',path);
      const citation:CanonicalCitation={documentId:doc.documentId,blockId:block.blockId},key=keyOf(citation);
      if(citations.has(key))return fail('INVALID_CONTEXT',path);
      const ref=block.sourceRef;
      if(ref!==undefined){
        if(!record(ref))return fail('INVALID_CONTEXT',path+'.sourceRef');
        const paged=present(ref,'page'),timed=present(ref,'timestampStartSec')||present(ref,'timestampEndSec');
        if(paged&&timed)return fail('INVALID_CONTEXT',path+'.sourceRef');
        if(paged){
          if(!page(ref.page))return fail('INVALID_CONTEXT',path+'.sourceRef.page');
          citation.page=ref.page;
        }
        if(timed){
          if(!second(ref.timestampStartSec)||!second(ref.timestampEndSec)||ref.timestampEndSec<=ref.timestampStartSec)
            return fail('INVALID_CONTEXT',path+'.sourceRef');
          citation.timestampStartSec=ref.timestampStartSec;
          citation.timestampEndSec=ref.timestampEndSec;
        }
      }
      citations.set(key,citation);
    }
  }
  const notions=new Map<string,{reference:CanonicalNotion;sourceKeys:Set<string>}>();
  for(const [i,notion] of context.notions.entries()){
    const path='context.notions.'+i;
    if(!record(notion)||!matches(notionId,notion.id)||notions.has(notion.id)||!text(notion.label,240)||
      !Array.isArray(notion.sourceRefs)||notion.sourceRefs.length>100)return fail('INVALID_CONTEXT',path);
    const sourceKeys=new Set<string>();
    for(const [j,ref] of notion.sourceRefs.entries()){
      const key=sourceKey(ref);
      if(!key||!citations.has(key)||sourceKeys.has(key))return fail('INVALID_CONTEXT',path+'.sourceRefs.'+j);
      sourceKeys.add(key);
    }
    notions.set(notion.id,{reference:{id:notion.id,label:notion.label},sourceKeys});
  }
  return {ok:true as const,notions,citations};
}

const keys=['kind','id','level','conceptIds','sourceRefs','explanation'];
/** Preserve supplied question text and answer keys, verify identity/evidence shape, never infer correctness. */
export function reconcileQuiz(payload:unknown,context:QuizContext):Result{
  const index=indexContext(context);
  if(!index.ok)return index;

  if(!record(payload)||!shape(payload,['result'])||!record(payload.result)||!shape(payload.result,['kind','questions'])||
    payload.result.kind!=='quiz'||!Array.isArray(payload.result.questions)||payload.result.questions.length>30)
    return fail('INVALID_RESPONSE','result');

  const ids=new Set<string>(),questions:S3QuizQuestion[]=[];
  for(const [i,item] of payload.result.questions.entries()){
    const path='result.questions.'+i;
    if(!record(item)||(item.kind!=='multiple_choice'&&item.kind!=='true_false')||!matches(opaqueId,item.id)||
      item.level!==context.level||!text(item.explanation,4000))return fail('INVALID_QUESTION',path);
    const fields=item.kind==='multiple_choice'?['question','choices','correctChoiceId']:['statement','expectedAnswer'];
    if(!shape(item,[...keys,...fields]))return fail('INVALID_QUESTION',path);
    if(ids.has(item.id))return fail('AMBIGUOUS_QUESTION',path+'.id');
    ids.add(item.id);

    if(!Array.isArray(item.conceptIds)||!item.conceptIds.length||item.conceptIds.length>10)
      return fail('INVALID_NOTION',path+'.conceptIds');
    const chosen=new Map<string,{reference:CanonicalNotion;sourceKeys:Set<string>}>();
    for(const [j,id] of item.conceptIds.entries()){
      const notion=typeof id==='string'?index.notions.get(id):undefined;
      if(!notion||chosen.has(notion.reference.id))return fail('INVALID_NOTION',path+'.conceptIds.'+j);
      chosen.set(notion.reference.id,notion);
    }

    if(!Array.isArray(item.sourceRefs)||!item.sourceRefs.length||item.sourceRefs.length>20)
      return fail('INVALID_CITATION',path+'.sourceRefs');
    const seen=new Set<string>(),used=new Set<string>(),sourceRefs:CanonicalCitation[]=[];
    for(const [j,value] of item.sourceRefs.entries()){
      const key=sourceKey(value);
      const citation=key?index.citations.get(key):undefined;
      if(!key||!citation||seen.has(key))return fail('INVALID_CITATION',path+'.sourceRefs.'+j);
      const supports=[...chosen].filter(([,notion])=>notion.sourceKeys.has(key));
      if(!supports.length)return fail('INVALID_CITATION',path+'.sourceRefs.'+j);
      for(const [id] of supports)used.add(id);
      seen.add(key);
      sourceRefs.push({...citation});
    }
    if(used.size!==chosen.size)return fail('INVALID_CITATION',path+'.sourceRefs');

    const common:Common={id:item.id,level:context.level,notions:[...chosen.values()].map(({reference})=>({...reference})),
      sourceRefs,explanation:item.explanation};
    if(item.kind==='multiple_choice'){
      if(!text(item.question,2000)||!Array.isArray(item.choices)||item.choices.length<2||item.choices.length>8)
        return fail('INVALID_QUESTION',path);
      const choiceIds=new Set<string>(),choiceTexts=new Set<string>(),choices:Choice[]=[];
      for(const [j,choice] of item.choices.entries()){
        const choicePath=path+'.choices.'+j;
        if(!record(choice)||!shape(choice,['id','text'])||!matches(opaqueId,choice.id)||!text(choice.text,1000))
          return fail('INVALID_QUESTION',choicePath);
        const normalized=comparable(choice.text);
        if(choiceIds.has(choice.id)||choiceTexts.has(normalized))return fail('AMBIGUOUS_QUESTION',choicePath);
        choiceIds.add(choice.id);choiceTexts.add(normalized);
        choices.push({id:choice.id,text:choice.text});
      }
      if(typeof item.correctChoiceId!=='string'||!choiceIds.has(item.correctChoiceId))
        return fail('INVALID_ANSWER',path+'.correctChoiceId');
      questions.push({...common,kind:item.kind,question:item.question,choices,correctChoiceId:item.correctChoiceId});
    }else{
      if(!text(item.statement,2000))return fail('INVALID_QUESTION',path+'.statement');
      if(typeof item.expectedAnswer!=='boolean')return fail('INVALID_ANSWER',path+'.expectedAnswer');
      questions.push({...common,kind:item.kind,statement:item.statement,expectedAnswer:item.expectedAnswer});
    }
  }
  return {ok:true,result:{kind:'quiz',questions}};
}
