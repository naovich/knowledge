import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {buildS3Service,s3ModeHeader} from '../src/server.ts';

test('local mock produces a prompt without copying the support into it',async t=>{
  const app=buildS3Service();
  t.after(()=>app.close());
  const notionId=randomUUID(),support='Une explication locale de référence qui reste privée avant réponse.';
  const request=(mode:string|undefined,host='127.0.0.1:4300',payload:unknown={notionId,notionName:'Optique',support})=>
    app.inject({method:'POST',url:'/revision/open-question',headers:{host,'content-type':'application/json',...(mode?{[s3ModeHeader]:mode}:{})},payload:JSON.stringify(payload)});
  const ok=await request('mock');
  assert.equal(ok.statusCode,200,ok.body);
  assert.equal(ok.headers[s3ModeHeader],'mock');
  assert.deepEqual(ok.json(),{mode:'mock',notionId,prompt:'Explique « Optique » avec tes propres mots.',support});
  assert.equal((await request('model')).statusCode,400);
  assert.equal((await request(undefined)).statusCode,400);
  assert.equal((await request('mock','example.invalid')).statusCode,403);
  assert.equal((await request('mock','127.0.0.1:4300',{notionId,notionName:'Optique',support:'x'.repeat(16_001)})).statusCode,400);
});

test('model mode is served only with an injected model, which never sees the request as instructions and cannot leak the support',async t=>{
  const notionId=randomUUID(),support='La lumière change de direction en passant d’un milieu à un autre.';
  const seen:Array<{notionName:string;support:string}>=[];
  const app=buildS3Service({openQuestionModel:async input=>{seen.push(input);return 'Explique pourquoi un bâton semble brisé dans l’eau.';}});
  t.after(()=>app.close());
  const request=(mode:string)=>app.inject({method:'POST',url:'/revision/open-question',
    headers:{host:'127.0.0.1:4300','content-type':'application/json',[s3ModeHeader]:mode},payload:JSON.stringify({notionId,notionName:'Réfraction',support})});
  const ok=await request('model');
  assert.equal(ok.statusCode,200,ok.body);
  assert.equal(ok.headers[s3ModeHeader],'model');
  assert.deepEqual(ok.json(),{mode:'model',notionId,prompt:'Explique pourquoi un bâton semble brisé dans l’eau.',support});
  assert.deepEqual(seen,[{notionId,notionName:'Réfraction',support}]);
  assert.equal((await request('mock')).json().mode,'mock','mock stays available for adaptive sessions');
  const failing=buildS3Service({openQuestionModel:async()=>{throw new Error('provider');}});
  t.after(()=>failing.close());
  const failed=await failing.inject({method:'POST',url:'/revision/open-question',
    headers:{host:'127.0.0.1:4300','content-type':'application/json',[s3ModeHeader]:'model'},payload:JSON.stringify({notionId,notionName:'Réfraction',support})});
  assert.equal(failed.statusCode,500);
  assert(!failed.body.includes('provider'));
});

test('a model question that repeats the support is rejected', async()=>{
  const {readModelOpenQuestion}=await import('../src/revision-open-question.ts');
  const input={notionId:randomUUID(),notionName:'Réfraction',support:'La lumière change de direction en passant d’un milieu à un autre.'};
  assert.equal(readModelOpenQuestion(JSON.stringify({prompt:'Explique la réfraction.'}),input),'Explique la réfraction.');
  assert.equal(readModelOpenQuestion(JSON.stringify({prompt:'Vrai ? '+input.support}),input),null);
  assert.equal(readModelOpenQuestion(JSON.stringify({prompt:'ligne 1\nligne 2'}),input),null);
  assert.equal(readModelOpenQuestion('pas du JSON',input),null);
});
