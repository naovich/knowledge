import http from 'node:http';
import {
  isVisualCorrectionInput, parseVisualCorrectionResult,
  visualFeedbackPermissionHeader, visualFeedbackRequestBytes, visualFeedbackResponseBytes, visualFeedbackRoute,
  type VisualCorrectionInput, type VisualCorrectionResult,
} from './s3-visual-feedback-contract.ts';

type ErrorCode = 'FORBIDDEN' | 'INVALID_INPUT' | 'CANCELLED' | 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID_OUTPUT';
export class VisualFeedbackTransportError extends Error {
  readonly code:ErrorCode;
  constructor(code:ErrorCode) {
    super('Visual feedback transport: '+code);
    this.code=code;
  }
}

/** Internal pilot seam; constructing this client does not register any user-facing route. */
export function makeLoopbackVisualFeedbackTransport(port:number, deadlineMs:number) {
  if(!Number.isInteger(port)||port<1||port>65_535)throw new RangeError('Invalid visual feedback loopback port.');
  if(!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>15_000)throw new RangeError('Invalid visual feedback deadline.');

  return {
    async evaluate(input:VisualCorrectionInput, options:{explicitPermission:boolean;signal?:AbortSignal}):Promise<VisualCorrectionResult> {
      if(options.explicitPermission!==true)throw new VisualFeedbackTransportError('FORBIDDEN');
      if(options.signal?.aborted)throw new VisualFeedbackTransportError('CANCELLED');
      if(!isVisualCorrectionInput(input))throw new VisualFeedbackTransportError('INVALID_INPUT');
      // Send only plain contract fields, without inherited serialization hooks,
      // and use the same immutable snapshot for reply validation.
      const sent:VisualCorrectionInput={
        schemaVersion:1,exerciseId:input.exerciseId,verifiedTranscription:input.verifiedTranscription,
        criteria:input.criteria.map(({id,description})=>({id,description})),
      };
      const body=Buffer.from(JSON.stringify(sent));
      if(body.length>visualFeedbackRequestBytes)throw new VisualFeedbackTransportError('INVALID_INPUT');
      return new Promise((resolve,reject)=>{
        let waiting=true;
        const req=http.request({
          host:'127.0.0.1',family:4,port,method:'POST',path:visualFeedbackRoute,agent:false,
          headers:{
            accept:'application/json','content-type':'application/json','content-length':body.length,
            'x-knowledge-s3-mode':'mock',[visualFeedbackPermissionHeader]:'true',
          },
        });
        let response:http.IncomingMessage|undefined;
        const abort=()=>fail('CANCELLED');
        const timer=setTimeout(()=>fail('TIMEOUT'),deadlineMs);
        function cleanup(){
          waiting=false;
          clearTimeout(timer);
          options.signal?.removeEventListener('abort',abort);
          response?.destroy();
          req.destroy();
        }
        function fail(code:ErrorCode){
          if(!waiting)return;
          cleanup();reject(new VisualFeedbackTransportError(code));
        }
        req.on('error',()=>fail('UNAVAILABLE'));
        req.on('close',()=>{if(!response)fail('UNAVAILABLE');});
        req.on('response',res=>{
          response=res;
          res.on('error',()=>fail('UNAVAILABLE'));
          res.on('close',()=>{if(!res.complete)fail('UNAVAILABLE');});
          if(!waiting){res.destroy();return;}
          if(res.statusCode!==200)return fail('UNAVAILABLE');
          if(res.headers['x-knowledge-s3-mode']!=='mock'||
             res.headers['content-type']?.split(';',1)[0]?.trim().toLowerCase()!=='application/json')
            return fail('INVALID_OUTPUT');
          const length=res.headers['content-length'];
          if(length!==undefined&&(!/^\d+$/u.test(length)||Number(length)>visualFeedbackResponseBytes))
            return fail('INVALID_OUTPUT');
          const chunks:Buffer[]=[];let total=0;
          res.on('data',(chunk:Buffer)=>{
            if(!waiting)return;
            total+=chunk.length;
            if(total>visualFeedbackResponseBytes){fail('INVALID_OUTPUT');return;}
            chunks.push(chunk);
          });
          res.on('end',()=>{
            if(!waiting)return;
            let parsed:unknown;
            try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total)));}
            catch{return fail('INVALID_OUTPUT');}
            const feedback=parseVisualCorrectionResult(parsed,sent);
            if(!feedback)return fail('INVALID_OUTPUT');
            cleanup();resolve(feedback);
          });
        });
        options.signal?.addEventListener('abort',abort,{once:true});
        if(options.signal?.aborted){abort();return;}
        req.end(body);
      });
    },
  };
}
