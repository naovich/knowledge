import type {IncomingMessage,ServerResponse} from 'node:http';
import {ApiError} from './model.ts';
import {isVisualCorrectionInput,type VisualCorrectionInput} from './s3-visual-feedback-contract.ts';
import {makeLoopbackVisualFeedbackTransport,VisualFeedbackTransportError} from './s3-visual-feedback-transport.ts';

const route=/^\/api\/revision\/sessions\/([a-f0-9-]{36})\/attempts\/([a-f0-9-]{36})\/visual-feedback$/u;
const capability='/api/revision/visual-feedback';
const unavailable=()=>new ApiError(503,'VISUAL_FEEDBACK_UNAVAILABLE','Le retour pédagogique simulé n’est pas disponible. Ton corrigé de référence reste accessible.');
type Options={
  port?:number;
  readBody:(req:IncomingMessage)=>Promise<Buffer>;
  readSubmittedCase:(sessionId:string,attemptId:string)=>Promise<VisualCorrectionInput>;
};

export function makeRevisionVisualFeedback({port,readBody,readSubmittedCase}:Options){
  const transport=port===undefined?null:makeLoopbackVisualFeedbackTransport(port,8_000);
  let inFlight=false;
  return async(req:IncomingMessage,res:ServerResponse)=>{
    if(req.method==='GET'&&req.url===capability)return {enabled:transport!==null};
    const scope=route.exec(req.url??'');
    if(req.method!=='POST'||!scope)return null;
    if(!transport)throw unavailable();
    if(!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type']??''))
      throw new ApiError(415,'JSON_REQUIRED','Confirme la transcription au format JSON.');
    let body:unknown;
    try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBody(req)));}
    catch(error){if(error instanceof ApiError)throw error;throw new ApiError(400,'INVALID_VISUAL_FEEDBACK_CONFIRMATION','La confirmation n’est pas valide.');}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||
      !Object.hasOwn(body,'confirmedTranscription')||!('confirmedTranscription' in body)||body.confirmedTranscription!==true)
      throw new ApiError(400,'VISUAL_FEEDBACK_CONFIRMATION_REQUIRED','Confirme le texte vérifié avant de demander un retour.');
    if(inFlight)throw new ApiError(429,'VISUAL_FEEDBACK_BUSY','Un retour pédagogique local est déjà en cours.');
    inFlight=true;
    const controller=new AbortController(),abort=()=>controller.abort();
    req.once('aborted',abort);res.once('close',abort);
    try{
      const input=await readSubmittedCase(scope[1]!,scope[2]!);
      if(!isVisualCorrectionInput(input))
        throw new ApiError(422,'VISUAL_FEEDBACK_TEXT_UNUSABLE','Cette réponse n’a pas de texte ou de critères compatibles.');
      try{
        const feedback=await transport.evaluate(input,{explicitPermission:true,signal:controller.signal});
        return {mode:'simulated' as const,feedback};
      }catch(error){
        if(error instanceof VisualFeedbackTransportError&&error.code==='TIMEOUT')
          throw new ApiError(504,'VISUAL_FEEDBACK_TIMEOUT','Le retour pédagogique n’a pas abouti à temps. Ton texte a déjà été enregistré.');
        throw unavailable();
      }
    }finally{
      inFlight=false;req.removeListener('aborted',abort);res.removeListener('close',abort);
    }
  };
}
