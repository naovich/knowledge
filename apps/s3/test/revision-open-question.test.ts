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
