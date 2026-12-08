import http from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { parseRevisionQuizRequestV1, revisionQuizLimitsV1, type RevisionQuizRequestV1 } from '../../s3/src/revision-quiz.ts';
import { prepareMockTrueFalse } from '../../s3/src/revision-true-false-mock.ts';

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
    return checkPrepared({status:'prepared',prepared:question},input);
  } catch {return null;}
}

/** Fixed loopback destination and mock only; construction does not enable any browser route. */
export function makeLoopbackTrueFalseTransport(port:number, deadlineMs:number){
  if(!Number.isInteger(port)||port<1||port>65_535)throw new RangeError('Invalid S3 loopback port.');
  if(!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>15_000)throw new RangeError('Invalid S3 deadline.');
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
          'x-knowledge-s3-mode':'mock','x-knowledge-s3-authorize-true-false':'true',
        },
      });
      const fail=(code:Code)=>{reject(new TrueFalseTransportError(code));req.destroy();};
      req.on('error',()=>fail('UNAVAILABLE'));
      req.on('response',res=>{
        res.on('error',()=>fail('UNAVAILABLE'));
        res.on('close',()=>{if(!res.complete)fail('UNAVAILABLE');});
        if(res.statusCode!==200)return fail('UNAVAILABLE'); // No redirects.
        const length=res.headers['content-length'];
        if(res.headers['x-knowledge-s3-mode']!=='mock'||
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
            resolve(checkPrepared(value,sent));
          }catch{fail('INVALID_RESPONSE');}
        });
      });
      req.end(body);
    });
  };
}
