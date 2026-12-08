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
