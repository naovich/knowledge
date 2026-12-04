import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';

const port=(entry:Server)=>(entry.address() as AddressInfo).port;
const listen=async(entry:Server)=>{entry.listen(0,'127.0.0.1');await once(entry,'listening');return entry;};
const close=async(entry:Server)=>await new Promise<void>((resolve,reject)=>{
  entry.close(error=>error?reject(error):resolve());
  entry.closeAllConnections();
});
const json=async<T>(response:Response,status:number)=>{
  const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data as T;
};
const failure=async(response:Response,status:number,code:string)=>{
  assert.equal((await json<{error:{code:string}}>(response,status)).error.code,code);
};
const gate=()=>{
  const entered=Promise.withResolvers<void>(),released=Promise.withResolvers<void>();
  return {entered:entered.promise,release:released.resolve,pause:async()=>{entered.resolve();await released.promise;}};
};
const waitForEntry=(entered:Promise<void>,request:Promise<Response>,name:string)=>Promise.race([
  entered,request.then(response=>assert.fail(`${name} request returned ${response.status} before entering the fixture`)),
]);
type Output={analysis:{status:string;feedbackVersion?:string;candidates:unknown[]}|null};
type Receipt={feedback:{id:string;reason:string;status:string;createdAt:string}};

test('explicit candidate-list feedback is scoped, private, idempotent and guarded across S1/S2 changes',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-concept-feedback-'));
  let s1:Server|undefined,s2:Server|undefined,api:Server|undefined;
  try {
    let calls=0,generation=0,empty=false,alias='SYNTHETIC ALIAS',pauseS1:(()=>Promise<void>)|undefined,pauseS2:(()=>Promise<void>)|undefined;
    s1=await listen(createServer(async(req,res)=>{
      for await(const _ of req){/* only consume local input */}
      await pauseS1?.();
      const text='SYNTHETIC PREPARED DOCUMENT '+generation;
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({sourceKind:'text',fullText:text,processingLimits:[],
        blocks:[{blockId:'b0001',kind:'paragraph',fullTextRange:{start:0,end:text.length,unit:'character',format:'plain'},sourceRef:{page:1}}]}));
    }));
    s2=await listen(createServer(async(req,res)=>{
      const chunks:Buffer[]=[];
      for await(const bytes of req)chunks.push(bytes);
      assert.equal(req.headers['x-execution-mode'],'mock');
      const input=JSON.parse(Buffer.concat(chunks).toString()) as {document:{documentId:string};options:{outputs:string[]}};
      calls++;
      await pauseS2?.();
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({documentId:input.document.documentId,processingLimits:[],
        ...(input.options.outputs.includes('summary')?{summary:{text:'SYNTHETIC SUMMARY',sourceBlockIds:['b0001']}}
          :empty?{}:{conceptCandidates:[
            {label:'HOMONYM',definition:'SYNTHETIC CANDIDATE A',aliases:[alias],sourceBlockIds:['b0001']},
            {label:'HOMONYM',definition:'SYNTHETIC CANDIDATE B',isInference:true,sourceBlockIds:[]},
          ]})}));
    }));
    const config={dataDir:root,s1Port:port(s1),s2Port:port(s2),webPort:5173,s2Mode:'mock' as const};
    api=await listen(await makeApi(config));
    const call=(path:string,method='GET',body?:unknown,headers?:Record<string,string>)=>
      fetch('http://127.0.0.1:'+port(api!)+path,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10_000),redirect:'error'});
    const upload=async()=>(await json<{source:{id:string}}>(await call('/api/sources/text','POST',
      {text:'SYNTHETIC ORIGINAL DOCUMENT',title:'SYNTHETIC TITLE',context:'SYNTHETIC CONTEXT'}),201)).source.id;
    const id=await upload(),other=await upload();
    const base='/api/sources/'+id,concepts=base+'/concept-candidates',feedback=concepts+'/feedback';
    const sibling='/api/sources/'+other+'/concept-candidates',fake='a'.repeat(64);
    const logPath=join(root,'concept-analysis-feedback','feedback.json');
    assert.equal((await json<Output>(await call(concepts),200)).analysis,null);
    await failure(await call(feedback,'POST',{version:fake,reason:'unsafe'}),404,'CONCEPT_ANALYSIS_NOT_FOUND');
    for(const body of [{version:fake,reason:'other'},{version:fake,reason:'invalid'},{version:fake,reason:'unsafe',candidateId:'x'},
      {version:fake,reason:'unsafe',comment:'x'.repeat(1501)}])
      await failure(await call(feedback,'POST',body),400,'INVALID_SUMMARY_FEEDBACK');
    await failure(await call(feedback,'POST',{version:fake,reason:'unsafe',comment:'x'.repeat(13000)}),413,'SUMMARY_FEEDBACK_TOO_LARGE');
    await failure(await call(feedback,'POST',{version:fake,reason:'unsafe'},{origin:'https://synthetic.invalid'}),403,'ORIGIN_DENIED');
    assert.equal(calls,0);
    assert.deepEqual(await readdir(join(root,'concept-analysis-feedback')),[]);

    const {analysis:first}=await json<Output>(await call(concepts,'POST',{}),200);
    const version=first?.feedbackVersion!;
    assert.match(version,/^[a-f0-9]{64}$/);assert.equal(first?.candidates.length,2);
    assert.deepEqual((await json<Output>(await call(concepts),200)).analysis,first);
    await failure(await call(feedback,'POST',{version:fake,reason:'unsafe'}),409,'STALE_CONCEPT_FEEDBACK_VERSION');
    const payload={version,reason:'other',comment:'  Mon commentaire synthétique.  '};
    const pair=await Promise.all([call(feedback,'POST',payload),call(feedback,'POST',payload)]);
    const [receipt,retry]=await Promise.all(pair.map(res=>json<Receipt>(res,201)));
    assert.deepEqual(receipt,retry);
    assert.deepEqual(Object.keys(receipt!.feedback).sort(),['createdAt','id','reason','status']);
    assert.equal(receipt!.feedback.status,'recorded_locally');
    const bytes=await readFile(logPath,'utf8');
    assert(!bytes.includes('SYNTHETIC')&&!bytes.includes('HOMONYM')&&!bytes.includes('blockId'));
    assert.equal((await lstat(logPath)).mode&0o777,0o600);
    assert.equal((await lstat(join(root,'concept-analysis-feedback'))).mode&0o777,0o700);
    assert.deepEqual(JSON.parse(bytes),{schema:1,entries:[{sourceId:id,version,reason:'other',comment:'Mon commentaire synthétique.',
      id:receipt!.feedback.id,createdAt:receipt!.feedback.createdAt}]});

    await json(await call(sibling,'POST',{}),200);
    await json(await call(base+'/summary','POST',{}),200);
    await failure(await call(sibling+'/feedback','POST',payload),409,'STALE_CONCEPT_FEEDBACK_VERSION');
    await failure(await call(base+'/summary/feedback','POST',payload),409,'STALE_SUMMARY_VERSION');
    assert.deepEqual(await readdir(join(root,'summary-feedback')),[]);
    assert.equal(calls,3);

    const s2Gate=gate();pauseS2=s2Gate.pause;alias='OTHER SYNTHETIC ALIAS';
    const regenerate=call(concepts,'POST',{});
    try{
      await waitForEntry(s2Gate.entered,regenerate,'S2');
      await failure(await call(feedback,'POST',{...payload,comment:'Different'}),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(base+'/prepare','POST'),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(concepts,'POST',{}),409,'CONCEPTS_IN_PROGRESS');
      await json(await call('/api/sources/'+other+'/prepare','POST'),200);
      assert.deepEqual((await json<Output>(await call(concepts),200)).analysis,first);
    }finally{pauseS2=undefined;s2Gate.release();}
    const {analysis:replaced}=await json<Output>(await regenerate,200);
    assert.notEqual(replaced?.feedbackVersion,version);
    assert.deepEqual(await json(await call(feedback,'POST',payload),201),receipt);
    await failure(await call(feedback,'POST',{...payload,comment:'Une précision distincte'}),409,'STALE_CONCEPT_FEEDBACK_VERSION');

    const s1Gate=gate();pauseS1=s1Gate.pause;generation++;
    const prepare=call(base+'/prepare','POST');
    try{
      await waitForEntry(s1Gate.entered,prepare,'S1');
      await failure(await call(feedback,'POST',{version:replaced?.feedbackVersion,reason:'biased'}),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(concepts,'POST',{}),409,'SUMMARY_SOURCE_BUSY');
    }finally{pauseS1=undefined;s1Gate.release();}
    await json(await prepare,200);
    assert.equal((await json<Output>(await call(concepts),200)).analysis,null);
    await failure(await call(feedback,'POST',{version:replaced?.feedbackVersion,reason:'biased'}),404,'CONCEPT_ANALYSIS_NOT_FOUND');

    empty=true;
    const {analysis:none}=await json<Output>(await call(concepts,'POST',{}),200);
    assert.equal(none?.status,'empty');assert(!Object.hasOwn(none!,'feedbackVersion'));
    await close(api);api=await listen(await makeApi(config));
    assert.deepEqual(await json(await call(feedback,'POST',payload),201),receipt);
    assert.equal(await readFile(logPath,'utf8'),bytes);
    assert.equal(calls,5,'Feedback must never invoke S2.');
  }finally{
    if(api)await close(api);if(s2)await close(s2);if(s1)await close(s1);
    await rm(root,{recursive:true,force:true});
  }
});
