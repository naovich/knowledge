import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildS3Service} from '../src/server.ts';
import {visualFeedbackPermissionHeader,visualFeedbackRoute} from '../src/revision-visual-feedback.ts';

const payload={schemaVersion:1,exerciseId:'80000000-0000-4000-8000-000000000001',verifiedTranscription:'f(4)=5',criteria:[{id:'calcul',description:'Effectuer le calcul.'}]};
const headers={host:'127.0.0.1','content-type':'application/json','x-knowledge-s3-mode':'mock',[visualFeedbackPermissionHeader]:'true'};
const request={method:'POST' as const,url:visualFeedbackRoute,headers,payload};

test('normal S3 startup never exposes a visual correction endpoint',async t=>{
  const app=buildS3Service();t.after(()=>app.close());
  assert.equal((await app.inject(request)).statusCode,404);
});

test('only explicit local test calls can reach the evaluator; no input is echoed on errors',async t=>{
  let calls=0;
  const app=buildS3Service({visualFeedbackEvaluator:{async evaluate(input){
    calls++;return {schemaVersion:1,exerciseId:input.exerciseId,status:'uncertain',clarification:'Confirmer le signe.'};
  }}});t.after(()=>app.close());
  for(const [requestHeaders,status] of [
    [{...headers,origin:'http://127.0.0.1'},403],
    [{...headers,'sec-fetch-site':'same-origin'},403],
    [{...headers,[visualFeedbackPermissionHeader]:'false'},403],
    [{...headers,'x-knowledge-s3-mode':'model'},400],
  ] as const){
    const denied=await app.inject({...request,headers:requestHeaders});
    assert.equal(denied.statusCode,status);assert.doesNotMatch(denied.body,/f\(4\)/u);
  }
  assert.equal((await app.inject({...request,payload:{...payload,image:'must-not-cross'}})).statusCode,400);
  assert.equal(calls,0);
  const accepted=await app.inject(request);
  assert.equal(accepted.statusCode,200);assert.equal(calls,1);
  assert.deepEqual(accepted.json(),{schemaVersion:1,exerciseId:payload.exerciseId,status:'uncertain',clarification:'Confirmer le signe.'});
  assert.equal(accepted.headers['cache-control'],'no-store');
});

test('a provider cannot add a score to an uncertainty response',async t=>{
  const app=buildS3Service({visualFeedbackEvaluator:{async evaluate(input){
    return {schemaVersion:1,exerciseId:input.exerciseId,status:'uncertain',clarification:'À vérifier.',score:0};
  }}});t.after(()=>app.close());
  const denied=await app.inject(request);
  assert.equal(denied.statusCode,502);
  assert.doesNotMatch(denied.body,/score|À vérifier/u);
});

test('allows only one explicit correction while an evaluator is running',async t=>{
  let start!:()=>void;
  let finish!:()=>void;
  const started=new Promise<void>(resolve=>{start=resolve;});
  const pending=new Promise<void>(resolve=>{finish=resolve;});
  const app=buildS3Service({visualFeedbackEvaluator:{async evaluate(input){
    start();await pending;
    return {schemaVersion:1,exerciseId:input.exerciseId,status:'uncertain',clarification:'Confirmer le signe.'};
  }}});t.after(()=>app.close());
  const first=Promise.resolve(app.inject(request));
  await started;
  try {assert.equal((await app.inject(request)).statusCode,429);}
  finally {finish();}
  assert.equal((await first).statusCode,200);
});
