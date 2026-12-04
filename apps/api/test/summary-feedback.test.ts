import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import { feedbackVersion, makeSummarySourceReservations } from '../src/summary-feedback.ts';
import { makeSourceStore } from '../src/storage.ts';
import type { Summary } from '../src/summaries.ts';

const port=(entry:Server)=>(entry.address() as AddressInfo).port;
const listen=async(entry:Server)=>{entry.listen(0,'127.0.0.1');await once(entry,'listening');return entry;};
const close=async(entry:Server)=>await new Promise<void>((resolve,reject)=>{
  entry.close(error=>error?reject(error):resolve());
  entry.closeAllConnections();
});
type WireSummary=Summary&{feedbackVersion?:string};
type Feedback={id:string;reason:string;createdAt:string;status:string};
const json=async<T>(response:Response,status:number)=>{
  const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data as T;
};
const failure=async(response:Response,status:number,code:string)=>{
  assert.equal((await json<{error:{code:string}}>(response,status)).error.code,code);
};
const original='TEXTE SOURCE SYNTHÉTIQUE : deux notions distinctes à préparer.';
const resultOne='SORTIE S2 SYNTHÉTIQUE un.';
const resultTwo='SORTIE S2 SYNTHÉTIQUE deux.';
function gate(){
  const entered=Promise.withResolvers<void>(),released=Promise.withResolvers<void>();
  return {entered:entered.promise,release:released.resolve,pause:async()=>{entered.resolve();await released.promise;}};
}

test('full-source feedback binds to the displayed current version, persists privately and never triggers S2',async()=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-summary-feedback-'));
  let s1:Server|undefined,s2:Server|undefined,api:Server|undefined;
  try {
    let calls=0,text=resultOne,empty=false;
    let pauseS1:(()=>Promise<void>)|undefined,pauseS2:(()=>Promise<void>)|undefined;
    s1=await listen(createServer(async(req,res)=>{
      for await(const _ of req){/* only consume local input */}
      await pauseS1?.();
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({sourceKind:'text',documentId:'ab123cd456ef7890',fullText:original,processingLimits:[],
        blocks:[{blockId:'b0001',kind:'paragraph',fullTextRange:{start:0,end:original.length,unit:'character',format:'plain'}}]}));
    }));
    s2=await listen(createServer(async(req,res)=>{
      const chunks:Buffer[]=[];
      for await(const bytes of req)chunks.push(bytes);
      const input=JSON.parse(Buffer.concat(chunks).toString()) as {document:{documentId:string}};
      calls++;
      await pauseS2?.();
      assert.equal(req.headers['x-execution-mode'],'mock');
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({documentId:input.document.documentId,processingLimits:[],
        ...(!empty?{summary:{text,sourceBlockIds:['b0001']}}:{})}));
    }));
    const config={dataDir,s1Port:port(s1),s2Port:port(s2),webPort:5173,s2Mode:'mock' as const};
    api=await listen(await makeApi(config));
    const call=(path:string,method='GET',body?:unknown,headers?:Record<string,string>)=>
      fetch('http://127.0.0.1:'+port(api!)+path,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10_000),redirect:'error'});
    const inserted=await json<{source:{id:string}}>(await call('/api/sources/text','POST',{text:original,title:'TITRE SYNTHÉTIQUE',context:'CONTEXTE SYNTHÉTIQUE'}),201);
    const source='/api/sources/'+inserted.source.id;
    const summaryPath=source+'/summary',feedbackPath=summaryPath+'/feedback',fake='a'.repeat(64),logPath=join(dataDir,'summary-feedback','feedback.json');
    assert.equal((await json<{summary:null}>(await call(summaryPath),200)).summary,null);
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'other'}),400,'INVALID_SUMMARY_FEEDBACK');
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'unsafe',comment:'x'.repeat(1501)}),400,'INVALID_SUMMARY_FEEDBACK');
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'biased',comment:'x',copy:original}),400,'INVALID_SUMMARY_FEEDBACK');
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'biased',comment:'x'.repeat(13_000)}),413,'SUMMARY_FEEDBACK_TOO_LARGE');
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'unsafe'},{'content-type':'text/plain'}),415,'JSON_REQUIRED');
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'unsafe'},{origin:'https://synthetic.invalid'}),403,'ORIGIN_DENIED');
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'inaccurate'}),404,'SUMMARY_NOT_FOUND');
    await failure(await call('/api/sources/11111111-2222-4333-8444-555555555555/summary/feedback','POST',{version:fake,reason:'unsafe'}),404,'SOURCE_NOT_FOUND');
    assert.equal(calls,0);
    assert.deepEqual(await readdir(join(dataDir,'summary-feedback')),[]);

    const {summary:first}=await json<{summary:WireSummary}>(await call(summaryPath,'POST',{}),200);
    const version=first.feedbackVersion!;
    assert.match(version,/^[a-f0-9]{64}$/);
    assert.equal(version,feedbackVersion(inserted.source.id,first));
    assert.notEqual(version,feedbackVersion('11111111-2222-4333-8444-555555555555',first));
    assert.deepEqual((await json<{summary:WireSummary}>(await call(summaryPath),200)).summary,first);
    await failure(await call(feedbackPath,'POST',{version:fake,reason:'unsafe'}),409,'STALE_SUMMARY_VERSION');
    const input={version,reason:'other',comment:'   Témoignage manuel synthétique.   '};
    const pair=await Promise.all([call(feedbackPath,'POST',input),call(feedbackPath,'POST',input)]);
    const [a,b]=await Promise.all(pair.map(response=>json<{feedback:Feedback}>(response,201)));
    assert.deepEqual(a,b);
    assert.deepEqual(Object.keys(a!.feedback).sort(),['createdAt','id','reason','status']);
    assert.equal(a!.feedback.status,'recorded_locally');
    assert.equal(calls,1);
    const stored=await readFile(logPath,'utf8');
    assert(!stored.includes(original)&&!stored.includes(resultOne)&&!stored.includes('TITRE SYNTHÉTIQUE')&&!stored.includes('CONTEXTE SYNTHÉTIQUE'));
    const log=JSON.parse(stored) as {entries:{sourceId:string;version:string;comment:string;id:string}[]};
    assert.equal(log.entries.length,1);
    assert.deepEqual(log.entries[0],{id:a!.feedback.id,sourceId:inserted.source.id,version,reason:'other',comment:'Témoignage manuel synthétique.',createdAt:a!.feedback.createdAt});
    assert.equal((await lstat(logPath)).mode&0o777,0o600);
    assert.equal((await lstat(join(dataDir,'summary-feedback'))).mode&0o777,0o700);

    await close(api);api=await listen(await makeApi(config));
    assert.deepEqual(await json(await call(feedbackPath,'POST',input),201),a);
    assert.equal(calls,1);
    const sibling=await json<{source:{id:string}}>(await call('/api/sources/text','POST',{text:original}),201);
    const siblingPath='/api/sources/'+sibling.source.id;

    text=resultTwo;
    const s2Gate=gate();pauseS2=s2Gate.pause;
    const regeneration=call(summaryPath,'POST',{});
    let second:WireSummary;
    try {
      await s2Gate.entered;
      await failure(await call(feedbackPath,'POST',{...input,comment:'Nouvelle tentative'}),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(source+'/prepare','POST'),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(summaryPath,'POST',{}),409,'SUMMARY_IN_PROGRESS');
      await json(await call(siblingPath+'/prepare','POST'),200);
    }finally{pauseS2=undefined;s2Gate.release();}
    second=(await json<{summary:WireSummary}>(await regeneration,200)).summary;
    assert.notEqual(second.feedbackVersion,version);
    assert.deepEqual(await json(await call(feedbackPath,'POST',input),201),a);
    await failure(await call(feedbackPath,'POST',{...input,comment:'Nouveau commentaire'}),409,'STALE_SUMMARY_VERSION');
    await failure(await call(siblingPath+'/summary/feedback','POST',input),404,'SUMMARY_NOT_FOUND');

    const s1Gate=gate();pauseS1=s1Gate.pause;
    const preparation=call(source+'/prepare','POST');
    try{
      await s1Gate.entered;
      await failure(await call(feedbackPath,'POST',{version:second.feedbackVersion,reason:'off_topic'}),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(summaryPath,'POST',{}),409,'SUMMARY_SOURCE_BUSY');
    }finally{pauseS1=undefined;s1Gate.release();}
    await json(await preparation,200);

    assert.equal(await readFile(logPath,'utf8'),stored);
    await chmod(logPath,0o644);
    await failure(await call(feedbackPath,'POST',{version:second.feedbackVersion,reason:'off_topic'}),422,'SUMMARY_FEEDBACK_UNREADABLE');
    await chmod(logPath,0o600);
    assert.equal(await readFile(logPath,'utf8'),stored);
    empty=true;
    const {summary:noContent}=await json<{summary:WireSummary}>(await call(summaryPath,'POST',{}),200);
    assert.equal(noContent.status,'empty');
    assert(!Object.hasOwn(noContent,'feedbackVersion'));
    await failure(await call(feedbackPath,'POST',{version:second.feedbackVersion,reason:'off_topic'}),404,'SUMMARY_NOT_FOUND');
    assert.deepEqual(await json(await call(feedbackPath,'POST',input),201),a);
    assert.equal(await readFile(logPath,'utf8'),stored);
    assert.equal(calls,3);
    const store=await makeSourceStore(dataDir);
    assert.equal((await store.get(inserted.source.id)).prepared?.fullText,original);
  }finally {
    if(api)await close(api);if(s2)await close(s2);if(s1)await close(s1);
    await rm(dataDir,{recursive:true,force:true});
  }
});


test('same-source feedback reservations remain held through the last in-flight commit and release on failure',async()=>{
  const reserving=makeSummarySourceReservations(()=>false),a=gate(),b=gate(),source='A';
  const first=reserving.run(source,'feedback',async()=>{await a.pause();return 'first';});
  const second=reserving.run(source,'feedback',async()=>{await b.pause();throw new Error('test persistence failure');});
  const expectedRejection=assert.rejects(second,/test persistence failure/);
  try{
    await Promise.all([a.entered,b.entered]);
    assert.throws(()=>reserving.assertCanPrepare(source),{code:'SUMMARY_SOURCE_BUSY'});
    await assert.rejects(reserving.run(source,'summary',async()=>0),{code:'SUMMARY_SOURCE_BUSY'});
    assert.equal(await reserving.run('B','summary',async()=>1),1);
    a.release();assert.equal(await first,'first');
    assert.throws(()=>reserving.assertCanPrepare(source),{code:'SUMMARY_SOURCE_BUSY'});
  }finally{a.release();b.release();}
  await expectedRejection;
  assert.doesNotThrow(()=>reserving.assertCanPrepare(source));
  assert.equal(await reserving.run(source,'summary',async()=>2),2);
});
