import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {buildS3Service} from '../../s3/src/server.ts';
import {makeLoopbackVisualFeedbackTransport} from '../src/s3-visual-feedback-transport.ts';
import {visualFeedbackResponseBytes, type VisualCorrectionInput} from '../src/s3-visual-feedback-contract.ts';

const input:VisualCorrectionInput={
  schemaVersion:1,exerciseId:'80000000-0000-4000-8000-000000000001',verifiedTranscription:'f(4)=5',
  criteria:[{id:'calcul',description:'Effectuer le calcul.'}],
};
const mocked={schemaVersion:1,exerciseId:input.exerciseId,status:'uncertain',clarification:'Vérifier le signe.'};

test('reaches only an explicitly injected local S3 evaluator',async t=>{
  let seen:unknown;
  const app=buildS3Service({visualFeedbackEvaluator:{async evaluate(value){seen=value;return mocked;}}});
  t.after(()=>app.close());
  await app.listen({port:0,host:'127.0.0.1'});
  const api=makeLoopbackVisualFeedbackTransport((app.server.address() as AddressInfo).port,1500);
  await assert.rejects(api.evaluate(input,{explicitPermission:false}),{code:'FORBIDDEN'});
  await assert.rejects(api.evaluate({...input,verifiedTranscription:''},{explicitPermission:true}),{code:'INVALID_INPUT'});
  assert.equal(seen,undefined);
  assert.deepEqual(await api.evaluate(input,{explicitPermission:true}),mocked);
  assert.deepEqual(seen,input);
});

test('rejects redirects, scores and oversized or unlabelled replies without disclosing their bodies',async t=>{
  let kind:'redirect'|'score'|'large'|'no-mode'='redirect';
  let calls=0;
  const server=createServer((req,res)=>{
    calls++;req.resume();
    if(kind==='redirect'){res.writeHead(302,{Location:'/never'});res.end('PRIVATE');return;}
    res.setHeader('content-type','application/json');
    if(kind!=='no-mode')res.setHeader('x-knowledge-s3-mode','mock');
    res.end(kind==='large'?'x'.repeat(visualFeedbackResponseBytes+1):JSON.stringify({...mocked,score:1,clarification:'PRIVATE'}));
  });
  t.after(()=>server.close());
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const api=makeLoopbackVisualFeedbackTransport((server.address() as AddressInfo).port,1500);
  for(const mode of ['redirect','score','large','no-mode'] as const){
    kind=mode;
    await assert.rejects(api.evaluate(input,{explicitPermission:true}),error=>{
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message,/PRIVATE|score|f\(4\)/u);
      return true;
    });
  }
  assert.equal(calls,4);
});

test('cancellation and the local deadline never wait for a hung reply',async t=>{
  const server=createServer(req=>req.resume());
  t.after(()=>{server.closeAllConnections();server.close();});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as AddressInfo).port;
  const controller=new AbortController();
  const result=makeLoopbackVisualFeedbackTransport(port,1500).evaluate(input,{explicitPermission:true,signal:controller.signal});
  controller.abort();
  await assert.rejects(result,{code:'CANCELLED'});
  await assert.rejects(makeLoopbackVisualFeedbackTransport(port,30).evaluate(input,{explicitPermission:true}),{code:'TIMEOUT'});
});
