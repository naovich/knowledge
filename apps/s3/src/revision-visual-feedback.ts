import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isVisualCorrectionInput, parseVisualCorrectionResult, type VisualCorrectionInput } from '../../../packages/revision-photo/visual-feedback-contract.mts';

export const visualFeedbackRoute = '/internal/revision/visual-feedback';
export const visualFeedbackPermissionHeader = 'x-knowledge-s3-authorize-visual-feedback';
export type VisualFeedbackEvaluator = Readonly<{
  evaluate(input:VisualCorrectionInput, signal:AbortSignal):Promise<unknown>;
}>;

const fail = (code:string,message:string) => ({error:{code,message}});
export function registerVisualFeedback(app:FastifyInstance,evaluator:VisualFeedbackEvaluator,isBrowser:(request:FastifyRequest)=>boolean) {
  let inFlight=false;
  app.post(visualFeedbackRoute,{
    bodyLimit: 80*1024,
    onRequest: async (req,reply)=>{
      if(isBrowser(req)||req.headers[visualFeedbackPermissionHeader]!=='true')
        return reply.status(403).send(fail('VISUAL_FEEDBACK_FORBIDDEN','Explicit local visual feedback authorization is required.'));
      if(req.headers['x-knowledge-s3-mode']!=='mock')
        return reply.status(400).send(fail('VISUAL_FEEDBACK_MOCK_ONLY','Only an injected test evaluator is supported.'));
      if(!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type']??''))
        return reply.status(415).send(fail('JSON_REQUIRED','Use the application/json media type.'));
    },
  },async (req,reply)=>{
    if(!isVisualCorrectionInput(req.body))
      return reply.status(400).send(fail('INVALID_VISUAL_FEEDBACK_INPUT','Provide an explicitly verified transcription and its criteria.'));
    if(inFlight)return reply.status(429).send(fail('VISUAL_FEEDBACK_BUSY','A local correction attempt is already running.'));
    inFlight=true;
    const controller=new AbortController();
    const timedOut=Symbol('timeout');
    let timer:ReturnType<typeof setTimeout>|undefined;
    const input=req.body;
    const computation=Promise.resolve().then(()=>evaluator.evaluate(input,controller.signal));
    void computation.then(()=>{inFlight=false;},()=>{inFlight=false;});
    try{
      const result=await Promise.race([computation,new Promise<symbol>(resolve=>{
        timer=setTimeout(()=>{resolve(timedOut);controller.abort();},10_000);
      })]);
      if(result===timedOut)return reply.status(504).send(fail('VISUAL_FEEDBACK_TIMEOUT','The local correction deadline was exceeded.'));
      const feedback=parseVisualCorrectionResult(result,input);
      if(!feedback)return reply.status(502).send(fail('INVALID_VISUAL_FEEDBACK','Invalid local evaluator result.'));
      return feedback;
    }catch{
      return reply.status(502).send(fail('VISUAL_FEEDBACK_FAILED','The local evaluator did not complete.'));
    }finally{
      if(timer)clearTimeout(timer);
    }
  });
}
