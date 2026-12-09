import {randomBytes} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {answerPhotoMaxBytes,inspectAnswerPhoto} from '../../../packages/revision-photo/inspection.mts';
import {ApiError} from './model.ts';

const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const route=/^\/api\/revision\/sessions\/([^/]+)\/visual-transcription$/;
const maxUpstreamBytes=128*1024;
const maximumText=3000;
const unavailable=()=>new ApiError(503,'VISUAL_OCR_UNAVAILABLE','La reconnaissance locale n’est pas disponible. Tu peux recopier ta réponse.');
const unreadable=()=>new ApiError(422,'VISUAL_OCR_UNREADABLE','Aucun texte exploitable n’a été lu. Tu peux recopier ta réponse.');

async function readDraft(response:Response){
  if(!response.ok||!response.body){
    await response.body?.cancel();throw unavailable();
  }
  const reader=response.body.getReader();
  const chunks:Buffer[]=[];let count=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      count+=value.byteLength;
      if(count>maxUpstreamBytes)throw unavailable();
      chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  let raw:unknown;
  try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,count)));}
  catch{throw unavailable();}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw unavailable();
  const body=raw as Record<string,unknown>;
  if(body.sourceKind!=='image'||typeof body.fullText!=='string'||!Array.isArray(body.processingLimits))throw unavailable();
  if(body.processingLimits.some(item=>item&&typeof item==='object'&&'code' in item&&item.code==='OCR_UNAVAILABLE'))throw unavailable();
  const text=body.fullText.split(/\r?\n/).filter(line=>!/^\s*\[asset:image:[a-z0-9._-]+\]\s*$/i.test(line)).join('\n').trim();
  if(!text||text.length>maximumText||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))throw unreadable();
  return {mode:'native_ocr_draft' as const,text,requiresConfirmation:true as const,limited:body.processingLimits.length>0};
}

type Options={
  enabled:boolean;port:number;
  assertActiveWrittenExercise:(sessionId:string,exerciseId:string,revision:number)=>Promise<void>;
  readBody:(request:IncomingMessage,limit:number)=>Promise<Buffer>;
};

export function makeRevisionVisualOcr({enabled,port,assertActiveWrittenExercise,readBody}:Options){
  let active=false;
  return async(req:IncomingMessage,res:ServerResponse)=>{
    if(req.method==='GET'&&req.url==='/api/revision/visual-transcription')return {enabled};
    const match=route.exec(req.url??'');
    if(!match||req.method!=='POST')return null;
    if(!enabled)throw new ApiError(503,'VISUAL_OCR_DISABLED','La reconnaissance locale n’est pas activée.');
    const sessionId=match[1]!,exerciseId=req.headers['x-knowledge-exercise-id'],raw=req.headers['x-knowledge-session-revision'];
    if(!id.test(sessionId)||typeof exerciseId!=='string'||!id.test(exerciseId)||
      typeof raw!=='string'||!/^\d{1,15}$/.test(raw)||Number(raw)<1)
      throw new ApiError(400,'INVALID_VISUAL_OCR_SCOPE','Sélectionne un exercice à réponse écrite en cours.');
    if(req.headers['x-knowledge-photo-authorization']!=='local-s1')
      throw new ApiError(403,'VISUAL_OCR_AUTHORIZATION_REQUIRED','Confirme l’envoi de la copie au service local S1.');
    const mime=req.headers['content-type'];
    if(mime!=='image/jpeg'&&mime!=='image/png')
      throw new ApiError(415,'INVALID_VISUAL_OCR_IMAGE','Choisis une copie JPEG ou PNG.');
    if(active)throw new ApiError(429,'VISUAL_OCR_BUSY','Une reconnaissance locale est déjà en cours. Réessaie dans un instant.');
    active=true;
    const c=new AbortController();
    const abort=()=>c.abort();
    req.once('aborted',abort);res.once('close',abort);
    try{
      const revision=Number(raw);
      await assertActiveWrittenExercise(sessionId,exerciseId,revision);
      const bytes=await readBody(req,answerPhotoMaxBytes);
      try{await inspectAnswerPhoto(new Blob([new Uint8Array(bytes)],{type:mime}));}
      catch{throw new ApiError(415,'INVALID_VISUAL_OCR_IMAGE','L’image est vide, illisible ou dépasse les dimensions acceptées.');}
      await assertActiveWrittenExercise(sessionId,exerciseId,revision);
      const filename=mime==='image/png'?'copie.png':'copie.jpg';
      const boundary='knowledge-ocr-'+randomBytes(18).toString('hex');
      const json=(name:string,value:object)=>'--'+boundary+'\r\nContent-Disposition: form-data; name="'+name+'"\r\nContent-Type: application/json\r\n\r\n'+JSON.stringify(value)+'\r\n';
      const leading=Buffer.from(json('source',{kind:'image',filename,mimeType:mime})+
        json('options',{outputs:['fullText','processingLimits'],scannedDocumentMode:'ocr',assetDelivery:'metadata_only'})+
        '--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="'+filename+'"\r\nContent-Type: '+mime+'\r\n\r\n');
      const body=Buffer.concat([leading,bytes,Buffer.from('\r\n--'+boundary+'--\r\n')]);
      let draft;
      try{
        const response=await fetch('http://127.0.0.1:'+port+'/v1/document/prepare',{
          method:'POST',redirect:'error',signal:AbortSignal.any([c.signal,AbortSignal.timeout(20_000)]),
          headers:{accept:'application/json','content-type':'multipart/form-data; boundary='+boundary,'x-execution-mode':'native'},body,
        });
        draft=await readDraft(response);
      }catch(error){if(error instanceof ApiError)throw error;throw unavailable();}
      await assertActiveWrittenExercise(sessionId,exerciseId,revision);
      return draft;
    }finally{active=false;req.removeListener('aborted',abort);res.removeListener('close',abort);}
  };
}
