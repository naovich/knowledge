import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {buildS3Service} from '../../s3/src/server.ts';
import {prepareMockTrueFalse} from '../../s3/src/revision-true-false-mock.ts';
import {makeLoopbackTrueFalseTransport} from '../src/s3-revision-true-false-transport.ts';

const input={contractVersion:'1.0' as const,target:{notionId:'n',label:'Cache'},
  support:[{sourceId:'s',blocks:[{blockId:'a',text:'Le cache conserve temporairement un résultat.'},
    {blockId:'b',text:'L’invalidation retire une entrée devenue obsolète.'}]}]};
const allowed={explicitPermission:true};

test('reaches live S3 in explicit mock mode and verifies targeted source, including insufficient support',async t=>{
  const app=buildS3Service({revisionTrueFalseMockEnabled:true});
  await app.listen({host:'127.0.0.1',port:0});
  t.after(()=>app.close());
  const generate=makeLoopbackTrueFalseTransport((app.server.address() as AddressInfo).port,3500);
  await assert.rejects(generate(input,{explicitPermission:false}),{code:'FORBIDDEN'});
  const prepared=await generate(input,allowed);
  assert(prepared);
  assert.deepEqual(prepared.prompt.target,input.target);
  assert.equal(prepared.prompt.passage.blockId,'a');
  assert.equal(await generate({...input,support:[{sourceId:'s',blocks:[input.support[0]!.blocks[0]!]}]},allowed),null);
});

test('rejects altered answers, extra fields, oversized bodies and redirects',async t=>{
  const prepared=prepareMockTrueFalse(input.target,input.support,'matching')!;
  const fake=createServer((_req,res)=>{
    res.setHeader('content-type','application/json');
    res.setHeader('x-knowledge-s3-mode','mock');
    if(mode==='redirect'){res.writeHead(302,{location:'http://127.0.0.1:1/'}).end();return;}
    if(mode==='large'){res.write(' '.repeat(9000));res.end();return;}
    res.end(JSON.stringify({status:'prepared',prepared:mode==='altered'?{...prepared,expected:false}:{...prepared,extra:true}}));
  });
  let mode='altered';
  await new Promise<void>(resolve=>fake.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise<void>(resolve=>{fake.close(()=>resolve());fake.closeAllConnections();}));
  const generate=makeLoopbackTrueFalseTransport((fake.address() as AddressInfo).port,3500);
  for(const item of ['altered','extra','large','redirect']){
    mode=item;
    await assert.rejects(generate(input,allowed),{code:item==='redirect'?'UNAVAILABLE':'INVALID_RESPONSE'});
  }
});

test('model mode accepts a real statement on a sent passage and rejects a forged excerpt or passage',async t=>{
  const {verifyStoredTrueFalse}=await import('../src/s3-revision-true-false-transport.ts');
  const passage={sourceId:'s',blockId:'a'};
  const prepared={prompt:{kind:'revision_true_false_prompt' as const,questionId:'0b6c1d2e-3f40-4a51-9b62-7c83d94ea5f6',target:input.target,
    assertion:'Le cache garde un résultat pour toujours.',passage},expected:false,primaryQuote:'Le cache conserve temporairement un résultat.',
    quotedFrom:passage,generation:'model' as const,explanation:'Le passage dit « temporairement ».'};
  let body:unknown={status:'prepared',prepared};
  const fake=createServer((_req,res)=>{
    res.setHeader('content-type','application/json');
    res.setHeader('x-knowledge-s3-mode','model');
    res.end(JSON.stringify(body));
  });
  await new Promise<void>(resolve=>fake.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise<void>(resolve=>{fake.close(()=>resolve());fake.closeAllConnections();}));
  const port=(fake.address() as AddressInfo).port;
  const generate=makeLoopbackTrueFalseTransport(port,3500,'model');
  const received=await generate(input,allowed);
  assert.deepEqual(received,prepared);
  assert.deepEqual(verifyStoredTrueFalse(received,{...input,task:'revision_quiz_single_choice'}),prepared);
  body={status:'prepared',prepared:{...prepared,primaryQuote:'conserve temporairement un résultat'}};
  assert.equal((await generate(input,allowed))?.primaryQuote,'conserve temporairement un résultat');
  for(const forged of [{...prepared,primaryQuote:'Autre chose.'},{...prepared,prompt:{...prepared.prompt,assertion:'Le cache\tgarde tout.'}},{...prepared,prompt:{...prepared.prompt,passage:{sourceId:'s',blockId:'zz'}},quotedFrom:{sourceId:'s',blockId:'zz'}},{...prepared,extra:1}]){
    body={status:'prepared',prepared:forged};
    await assert.rejects(generate(input,allowed),{code:'INVALID_RESPONSE'});
  }
  await assert.rejects(makeLoopbackTrueFalseTransport(port,3500)(input,allowed),{code:'INVALID_RESPONSE'});
});
