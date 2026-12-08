import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {buildApi} from '../src/server.ts';
import {buildS3Service} from '../../s3/src/server.ts';

const headers={host:'127.0.0.1:undefined'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=','base64');

async function activeExercise(app:Awaited<ReturnType<typeof buildApi>>){
  async function send(method:string,url:string,payload:unknown){
    const res=await app.inject({method:method as 'POST'|'PATCH',url,headers:{...headers,'content-type':'application/json'},payload:JSON.stringify(payload)});
    assert([200,201].includes(res.statusCode),res.body);return res.json();
  }
  const {domain}=await send('POST','/api/domains',{name:'Mathématiques fictives'});
  const root='/api/domains/'+domain.id+'/courses';
  const {course}=await send('POST',root,{name:'Fonctions',level:'beginner'});
  const path=root+'/'+course.id+'/structure';
  const {node:module}=await send('POST',path,{kind:'module',parentId:course.id,name:'Module'});
  const {node:chapter}=await send('POST',path,{kind:'chapter',parentId:module.id,name:'Chapitre'});
  const {node:section}=await send('POST',path,{kind:'section',parentId:chapter.id,name:'Section'});
  const notions=root+'/'+course.id+'/sections/'+section.id+'/notions';
  const {notion}=await send('POST',notions,{name:'Affines'});
  await send('PATCH',notions+'/'+notion.id,{definition:'Toute fonction affine s’écrit f(x) = ax + b.',expectedRevision:notion.revision});
  const {session}=await send('POST','/api/revision/sessions',{sessionId:randomUUID(),courseId:course.id,notionIds:[notion.id],formatPreference:'open_question'});
  const sessionPath='/api/revision/sessions/'+session.id;
  const turn=await send('POST',sessionPath+'/start',{expectedRevision:session.revision});
  return {turn,sessionPath,send};
}

const actual=Number(process.env.KNOWLEDGE_TEST_S1_PORT??0),fixture=process.env.KNOWLEDGE_TEST_OCR_IMAGE;
for(const mode of ['fixture','native'] as const)test('photo OCR '+mode+' is scoped, transient and never submits a result',{skip:mode==='native'&&(!actual||!fixture)},async t=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-ocr-relay-'));
  const cleanup:Array<()=>Promise<unknown>>=[];
  t.after(async()=>{try{for(const callback of cleanup.reverse())await callback();}finally{await rm(root,{force:true,recursive:true});}});
  let upstream=0,received='',mime='',processingLimits:unknown[]=[];
  const stub=createServer((req,res)=>{
    upstream++;mime=req.headers['x-execution-mode'] as string;
    const chunks:Buffer[]=[];req.on('data',x=>chunks.push(x));req.on('end',()=>{
      received=Buffer.concat(chunks).toString('latin1');
      res.writeHead(200,{'content-type':'application/json','connection':'close'}).end(JSON.stringify({
        sourceKind:'image',fullText:'f(x) = 2x - 3\n\n[asset:image:a001]',processingLimits,
      }));
    });
  });
  let s1Port=actual;
  if(mode==='fixture'){
    stub.listen(0,'127.0.0.1');await once(stub,'listening');s1Port=(stub.address() as AddressInfo).port;
    cleanup.push(()=>new Promise<void>(resolve=>stub.close(()=>resolve())));
  }
  const s3=buildS3Service();
  const s3Port=Number(new URL(await s3.listen({host:'127.0.0.1',port:0})).port);
  cleanup.push(()=>s3.close());
  const app=await buildApi({dataDir:root,s1Port,s3Port,webPort:5173,revisionPhotoOcrEnabled:true,s2Mode:'off'});
  cleanup.push(()=>app.close());
  const {turn,sessionPath,send}=await activeExercise(app);
  const bytes=mode==='native'?await readFile(fixture!):png;
  const url=sessionPath+'/visual-transcription';
  const authorization={...headers,'content-type':'image/png','x-knowledge-exercise-id':turn.exercise.id,
    'x-knowledge-session-revision':String(turn.session.revision),'x-knowledge-photo-authorization':'local-s1'};
  const submit=(requestHeaders:Record<string,string>=authorization,payload=bytes)=>app.inject({method:'POST',url,headers:requestHeaders,payload});
  const before=await readFile(join(root,'revision-sessions','sessions.json'));
  assert.equal((await app.inject({method:'GET',url:'/api/revision/visual-transcription',headers})).json().enabled,true);
  assert.equal((await submit({...authorization,origin:'https://example.invalid'})).statusCode,403);
  assert.equal((await submit({...authorization,'x-knowledge-photo-authorization':'no'})).statusCode,403);
  assert.equal((await submit({...authorization,'x-knowledge-exercise-id':randomUUID()})).statusCode,409);
  assert.equal((await submit({...authorization,'x-knowledge-session-revision':'1'})).statusCode,409);
  assert.equal((await submit({...authorization,'content-type':'image/svg+xml'})).statusCode,415);
  assert.equal((await submit(authorization,Buffer.from('not PNG'))).statusCode,415);
  assert.equal(upstream,0);
  const receivedDraft=await submit();
  assert.equal(receivedDraft.statusCode,200,receivedDraft.body);
  const draft=receivedDraft.json();
  assert.deepEqual(Object.keys(draft).sort(),['limited','mode','requiresConfirmation','text']);
  assert.equal(draft.mode,'native_ocr_draft');assert.equal(draft.requiresConfirmation,true);
  assert.match(draft.text,/2x\s*-\s*3/);
  assert(!draft.text.includes('[asset:image:'));
  assert.deepEqual(await readFile(join(root,'revision-sessions','sessions.json')),before);
  if(mode==='fixture'){
    assert.equal(upstream,1);
    assert.equal(mime,'native');
    assert.match(received,/"scannedDocumentMode":"ocr"/);
    assert.match(received,/filename="copie.png"/);
    assert(!received.includes(turn.session.id)&&!received.includes(turn.exercise.id));
    processingLimits=[{code:'OCR_UNAVAILABLE',message:'private engine error'}];
    const absent=await submit();
    assert.equal(absent.statusCode,503,absent.body);
    assert(!absent.body.includes('private engine error'));
  }
  await send('POST',sessionPath+'/pause',{expectedRevision:turn.session.revision});
  assert.equal((await submit({...authorization,'x-knowledge-session-revision':String(turn.session.revision+1)})).statusCode,409);
});

test('photo OCR capability and binary relay are disabled by default',async t=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-ocr-disabled-'));
  const app=await buildApi({dataDir:root,s1Port:1,webPort:5173,s2Mode:'off'});
  t.after(async()=>{await app.close();await rm(root,{force:true,recursive:true});});
  const get=await app.inject({method:'GET',url:'/api/revision/visual-transcription',headers});
  assert.deepEqual(get.json(),{enabled:false});
  const denied=await app.inject({method:'POST',url:'/api/revision/sessions/'+randomUUID()+'/visual-transcription',
    headers:{...headers,'content-type':'image/png'},payload:png});
  assert.equal(denied.statusCode,503,denied.body);
  assert.equal(denied.json().error.code,'VISUAL_OCR_DISABLED');
});
