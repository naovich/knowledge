import http from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { parseRevisionQuizRequestV1, revisionQuizLimitsV1, type RevisionQuizRequestV1 } from '../../s3/src/revision-quiz.ts';
import { excerpt, prepareMockTrueFalse, trueFalseLimits } from '../../s3/src/revision-true-false-mock.ts';

type Input = Readonly<Omit<RevisionQuizRequestV1,'task'>>;
type Prepared = NonNullable<ReturnType<typeof prepareMockTrueFalse>>;
type Code = 'FORBIDDEN' | 'INVALID_REQUEST' | 'UNAVAILABLE' | 'INVALID_RESPONSE';

class TrueFalseTransportError extends Error {
  readonly code:Code;
  constructor(code:Code){super('True/false transport: '+code);this.code=code;}
}

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const responseLimit=8*1024;

const text=(value:unknown,max:number):value is string=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=max&&
  value.isWellFormed()&&!/[\u0000-\u001f\u007f]/u.test(value);

/** A model statement: exact key set, a passage of the sent support, its own excerpt, and bounded single-line text. */
function checkModelPrepared(value:unknown, sent:Input):Prepared|null {
  if(isDeepStrictEqual(value,{status:'insufficient_support'}))return null;
  if(!object(value)||value.status!=='prepared'||Object.keys(value).length!==2||!object(value.prepared))throw new TrueFalseTransportError('INVALID_RESPONSE');
  const prepared=value.prepared;const prompt=prepared.prompt;
  const keys=(item:Record<string,unknown>,expected:string[])=>isDeepStrictEqual(Object.keys(item).sort(),[...expected].sort());
  if(!keys(prepared,['prompt','expected','primaryQuote','quotedFrom','generation','explanation'])||!object(prompt)||
    !keys(prompt,['kind','questionId','target','assertion','passage'])||prompt.kind!=='revision_true_false_prompt'||
    typeof prompt.questionId!=='string'||!uuid.test(prompt.questionId)||!isDeepStrictEqual(prompt.target,{notionId:sent.target.notionId,label:sent.target.label})||
    !text(prompt.assertion,trueFalseLimits.assertion)||/[\n\r]/u.test(prompt.assertion)||typeof prepared.expected!=='boolean'||
    prepared.generation!=='model'||!text(prepared.explanation,trueFalseLimits.explanation)||!object(prompt.passage)||
    !isDeepStrictEqual(prepared.quotedFrom,prompt.passage))
    throw new TrueFalseTransportError('INVALID_RESPONSE');
  const passage=prompt.passage;
  const block=sent.support.find(source=>source.sourceId===passage.sourceId)?.blocks.find(item=>item.blockId===passage.blockId);
  // The quote is the passage's opening, or an exact sentence of the passage (12 to 480 characters).
  const quote=prepared.primaryQuote;
  if(!keys(passage,['sourceId','blockId'])||!block||typeof quote!=='string'||
    !(quote===excerpt(block.text)||(quote.trim()===quote&&quote.length>=12&&quote.length<=480&&block.text.includes(quote))))
    throw new TrueFalseTransportError('INVALID_RESPONSE');
  return {prompt:{kind:'revision_true_false_prompt',questionId:prompt.questionId,target:{notionId:sent.target.notionId,label:sent.target.label},
    assertion:prompt.assertion,passage:{sourceId:passage.sourceId as string,blockId:passage.blockId as string}},
    expected:prepared.expected,primaryQuote:quote,quotedFrom:{sourceId:passage.sourceId as string,blockId:passage.blockId as string},
    generation:'model',explanation:prepared.explanation};
}

function checkPrepared(value:unknown, sent:Input):Prepared|null {
  // The only permitted mock questions are the two locally reproducible variants.
  // Never propagate fields or answers that differ from that authorized support.
  const possible=['matching','different'] as const;
  if(isDeepStrictEqual(value,{status:'insufficient_support'})){
    if(prepareMockTrueFalse(sent.target,sent.support,'matching')===null)return null;
    throw new TrueFalseTransportError('INVALID_RESPONSE');
  }
  if(!object(value)||!object(value.prepared)||!object(value.prepared.prompt))
    throw new TrueFalseTransportError('INVALID_RESPONSE');
  const questionId=value.prepared.prompt.questionId;
  if(typeof questionId!=='string'||!uuid.test(questionId))
    throw new TrueFalseTransportError('INVALID_RESPONSE');
  for(const variant of possible){
    const candidate=prepareMockTrueFalse(sent.target,sent.support,variant);
    if(!candidate)continue;
    const verified={...candidate,prompt:{...candidate.prompt,questionId}};
    if(isDeepStrictEqual(value,{status:'prepared',prepared:verified}))return verified;
  }
  throw new TrueFalseTransportError('INVALID_RESPONSE');
}

export function verifyStoredTrueFalse(question:unknown, request:unknown):Prepared|null {
  try {
    const input=parseRevisionQuizRequestV1(request);
    const model=object(question)&&question.generation==='model';
    return (model?checkModelPrepared:checkPrepared)({status:'prepared',prepared:question},input);
  } catch {return null;}
}

/**
 * Fixed loopback destination; construction does not enable any browser route. The `mock` mode only accepts the two
 * reproducible simulated variants; the `model` mode accepts a real statement checked against the sent support.
 */
export function makeLoopbackTrueFalseTransport(port:number, deadlineMs:number, mode:'mock'|'model'='mock'){
  if(!Number.isInteger(port)||port<1||port>65_535)throw new RangeError('Invalid S3 loopback port.');
  if(!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>(mode==='model'?25_000:15_000))throw new RangeError('Invalid S3 deadline.');
  return async (input:Input,options:{explicitPermission:boolean;signal?:AbortSignal}):Promise<Prepared|null>=>{
    if(options.explicitPermission!==true)throw new TrueFalseTransportError('FORBIDDEN');
    let sent:Input; let body:string;
    try{
      const normalized=parseRevisionQuizRequestV1({...input,task:'revision_quiz_single_choice'});
      sent={contractVersion:normalized.contractVersion,target:normalized.target,support:normalized.support};
      body=JSON.stringify({...sent,task:'revision_true_false'});
      if(Buffer.byteLength(body)>revisionQuizLimitsV1.requestBytes)throw new Error();
    }catch{throw new TrueFalseTransportError('INVALID_REQUEST');}
    const time=AbortSignal.timeout(deadlineMs);
    const signal=options.signal?AbortSignal.any([options.signal,time]):time;
    if(signal.aborted)throw new TrueFalseTransportError('UNAVAILABLE');
    return await new Promise((resolve,reject)=>{
      const req=http.request({
        host:'127.0.0.1',family:4,port,method:'POST',path:'/internal/revision/true-false',
        agent:false,signal,headers:{
          'content-type':'application/json','content-length':Buffer.byteLength(body),
          'x-knowledge-s3-mode':mode,'x-knowledge-s3-authorize-true-false':'true',
        },
      });
      const fail=(code:Code)=>{reject(new TrueFalseTransportError(code));req.destroy();};
      req.on('error',()=>fail('UNAVAILABLE'));
      req.on('response',res=>{
        res.on('error',()=>fail('UNAVAILABLE'));
        res.on('close',()=>{if(!res.complete)fail('UNAVAILABLE');});
        if(res.statusCode!==200)return fail('UNAVAILABLE'); // No redirects.
        const length=res.headers['content-length'];
        if(res.headers['x-knowledge-s3-mode']!==mode||
           res.headers['content-type']?.split(';',1)[0]?.trim().toLowerCase()!=='application/json'||
           (length!==undefined&&(!/^\d+$/u.test(length)||Number(length)>responseLimit)))
          return fail('INVALID_RESPONSE');
        const chunks:Buffer[]=[];let total=0;
        res.on('data',(chunk:Buffer)=>{
          total+=chunk.byteLength;
          if(total>responseLimit){res.destroy();return fail('INVALID_RESPONSE');}
          chunks.push(chunk);
        });
        res.on('end',()=>{
          try{
            const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total))) as unknown;
            resolve((mode==='model'?checkModelPrepared:checkPrepared)(value,sent));
          }catch{fail('INVALID_RESPONSE');}
        });
      });
      req.end(body);
    });
  };
}
