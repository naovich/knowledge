import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi, type ApiConfig } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const port=(x:Server)=>(x.address() as AddressInfo).port;
const listen=async(s:Server)=>{s.listen(0,'127.0.0.1');await once(s,'listening');return s;};
const close=async(s:Server)=>await new Promise<void>((resolve,reject)=>{
  s.close(error=>error?reject(error):resolve());
  s.closeAllConnections();
});
const json=async<T>(response:Response,status:number)=>{
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));return data as T;
};
type Wire={document:{documentId:string;fullText:string;blocks:{blockId:string;fullTextRange:{start:number;end:number}}[];processingLimits:unknown[]};
  options:{outputs:string[]}};
type Row={label:string;definition?:string;aliases:string[];citations:{blockId:string;page?:number;timestampStartSec?:number;timestampEndSec?:number}[];isInference:boolean};
type Result={enabled:boolean;mode:'mock'|'llm'|null;canAnalyze:boolean;reason:string|null;
  analysis:{status:'ready'|'partial'|'empty';candidates:Row[];flags:string[];mode:'mock'|'llm'}|null};
const first='Java est un langage de programmation.';
const second='Java est aussi une île indonésienne.';
const fullText=first+' '+second;

async function fixture(){
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-candidates-'));
  const storage=await makeSourceStore(dataDir);
  const responses:{wire:Wire;mode:unknown;url:string|undefined}[]=[];
  let reply:'normal'|'empty'|'partial'|'bad'|'timeout'|'redirect'='normal';
  let callback:(()=>Promise<void>)|undefined;
  const rawStub=createServer(async(req,res)=>{
    const chunks:Buffer[]=[];
    for await(const part of req)chunks.push(part);
    const wire=JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    responses.push({wire,mode:req.headers['x-execution-mode'],url:req.url});
    if(callback)await callback();
    if(reply==='timeout')return;
    if(reply==='redirect'){res.writeHead(302,{location:'http://127.0.0.1:'+port(rawStub)+'/unexpected'}).end();return;}
    res.setHeader('content-type','application/json');
    const base={documentId:reply==='bad'?'deadbeefdeadbeef':wire.document.documentId,processingLimits:wire.document.processingLimits};
    const normal=[
      {label:'Java',definition:'Langage de programmation',aliases:['JVM'],sourceBlockIds:['b0001']},
      {label:'Java',definition:'Île indonésienne',sourceBlockIds:['b0002']},
    ];
    if(reply==='partial'){
      res.end(JSON.stringify({...base,processingLimits:[{code:'OTHER_PARTIAL',message:'PRIVATE-INTERNAL'}],
        conceptCandidates:[
          {...normal[0],sourceBlockIds:['b0001','b9999','b0001']},
          {label:'Sans preuve',sourceBlockIds:['b9999']},
          {label:'Inférence',sourceBlockIds:[],isInference:true},
          {label:'',sourceBlockIds:['b0001']},
        ]}));
      return;
    }
    res.end(JSON.stringify({...base,...(reply==='empty'?{}:{conceptCandidates:normal})}));
  });
  const s2=await listen(rawStub);
  const s1=await listen(createServer(async(req,res)=>{
    for await(const _ of req){/* only consume local test request */}
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({sourceKind:'text',documentId:'a1b2c3d4e5f69788',fullText,processingLimits:[],
      blocks:[
        {blockId:'b0001',kind:'paragraph',sourceRef:{page:1},fullTextRange:{start:0,end:first.length,unit:'character',format:'plain'}},
        {blockId:'b0002',kind:'paragraph',sourceRef:{page:2},fullTextRange:{start:first.length+1,end:fullText.length,unit:'character',format:'plain'}},
      ]}));
  }));
  let api:Server|undefined;
  return {dataDir,storage,responses,s2Port:port(s2),
    async start(options:Pick<ApiConfig,'s2Port'|'s2Mode'|'s2TimeoutMs'>={}){
      if(api)await close(api);
      api=await listen(await makeApi({dataDir,s1Port:port(s1),webPort:5173,...options}));
    },
    call(method:string,path:string,body?:unknown){
      return fetch('http://127.0.0.1:'+port(api!)+path,{method,
        ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
      });
    },
    reply(value:typeof reply){reply=value;},
    onRequest(next:(()=>Promise<void>)|undefined){callback=next;},
    async cleanup(){if(api)await close(api);await close(s1);await close(s2);await rm(dataDir,{recursive:true,force:true});},
  };
}

test('analyses only by explicit opt-in, preserves the two S2 homonyms and exact S1 page evidence',async()=>{
  const f=await fixture();
  try{
    await f.start({s2Port:f.s2Port});
    const {source}=await json<{source:{id:string}}>(await f.call('POST','/api/sources/text',{text:fullText,title:'PRIVATE-TITLE',context:'PRIVATE-CONTEXT'}),201);
    const path='/api/sources/'+source.id;
    assert.equal(f.responses.length,0);
    assert.deepEqual(await json(await f.call('GET',path+'/concept-candidates'),200),
      {enabled:true,mode:'mock',canAnalyze:true,reason:null,analysis:null});
    assert.equal(f.responses.length,0);
    assert.equal((await f.call('POST',path+'/concept-candidates',{endpoint:'https://example.test'})).status,400);
    assert.equal(f.responses.length,0);
    const {analysis}=await json<Result>(await f.call('POST',path+'/concept-candidates',{}),200);
    assert.equal(analysis?.status,'ready');
    assert.deepEqual(analysis?.candidates,[
      {label:'Java',definition:'Langage de programmation',aliases:['JVM'],citations:[{blockId:'b0001',page:1}],isInference:false},
      {label:'Java',definition:'Île indonésienne',aliases:[],citations:[{blockId:'b0002',page:2}],isInference:false},
    ]);
    const last=f.responses.at(-1)!;
    assert.deepEqual(last.wire.options,{outputs:['conceptCandidates']});
    assert.equal(last.url,'/v1/semantic/analyze');
    assert.equal(last.mode,'mock');
    const body=JSON.stringify(last.wire);
    assert(!body.includes('PRIVATE-TITLE')&&!body.includes('PRIVATE-CONTEXT')&&!body.includes('metadata')&&!body.includes('original'));
    assert.equal(await (await f.call('GET',path+'/original')).text(),fullText);
    assert.equal((await lstat(join(f.dataDir,'concept-candidates',source.id+'.json'))).mode&0o777,0o600);
    assert.deepEqual(await json(await f.call('GET','/api/domains'),200),{domains:[]});
    await f.start(); // Get still shows persisted candidates without contacting S2.
    const persisted=await json<Result>(await f.call('GET',path+'/concept-candidates'),200);
    assert.deepEqual(persisted.analysis,analysis);
    assert.equal(persisted.enabled,false);
    assert.equal((await f.call('POST',path+'/concept-candidates',{})).status,503);
    assert.equal(f.responses.length,1);
  }finally{await f.cleanup();}
});

test('reports partial, empty and outage separately and preserves verified media timestamps from the S1 snapshot',async()=>{
  const f=await fixture();
  try{
    const original=Buffer.from('test original bytes');
    const source=await f.storage.create('fixture.wav','',original,{kind:'audio'});
    await f.storage.save({...source,status:'ready',prepared:{fullText,blocks:[
      {blockId:'b0001',text:first,kind:'transcript',sourceRef:{timestampStartSec:0,timestampEndSec:1.75}},
      {blockId:'b0002',text:second,kind:'transcript',sourceRef:{timestampStartSec:1.75,timestampEndSec:3.25}},
    ]}});
    await f.start({s2Port:f.s2Port,s2Mode:'llm',s2TimeoutMs:120});
    const path='/api/sources/'+source.id+'/concept-candidates';
    f.reply('partial');
    const result=await json<Result>(await f.call('POST',path,{}),200);
    assert.equal(f.responses.at(-1)?.mode,'llm'); // Local fixture, no real provider.
    assert.equal(result.analysis?.status,'partial');
    assert.equal(result.analysis?.candidates.length,2);
    assert.deepEqual(result.analysis?.candidates[0]?.citations,[{blockId:'b0001',timestampStartSec:0,timestampEndSec:1.75}]);
    assert.deepEqual(result.analysis?.candidates[1],{label:'Inférence',aliases:[],citations:[],isInference:true});
    assert(result.analysis?.flags.includes('S2 signale un résultat incomplet.'));
    assert(result.analysis?.flags.includes('Des propositions de S2 sans source vérifiable ont été ignorées.'));
    assert(!JSON.stringify(result).includes('PRIVATE-INTERNAL'));
    for(const state of ['bad','redirect','timeout'] as const){
      f.reply(state);
      const response=await f.call('POST',path,{});
      const {error}=await json<{error:{code:string}}>(response,state==='timeout'?504:502);
      assert.equal(error.code,state==='timeout'?'S2_CONCEPTS_TIMEOUT':'S2_CONCEPTS_FAILED');
      assert.deepEqual((await json<Result>(await f.call('GET',path),200)).analysis,result.analysis);
    }
    f.reply('empty');
    const empty=await json<Result>(await f.call('POST',path,{}),200);
    assert.equal(empty.analysis?.status,'empty');
    assert.deepEqual(empty.analysis?.candidates,[]);
  }finally{await f.cleanup();}
});

test('rejects duplicate in-flight, outdated or over-budget analysis without storing stale results',async()=>{
  const f=await fixture();
  try{
    await f.start({s2Port:f.s2Port});
    const source=await f.storage.create('fixture.pdf','',Buffer.from('original'));
    const path='/api/sources/'+source.id+'/concept-candidates';
    assert.equal((await json<Result>(await f.call('GET',path),200)).reason,'not_prepared');
    assert.equal((await f.call('POST',path,{})).status,409);
    await f.storage.save({...source,prepared:{fullText:first,blocks:[{blockId:'b0001',text:first}]},status:'ready'});
    let resolveEntered!:()=>void;
    const entered=new Promise<void>(resolve=>{resolveEntered=resolve;});
    let resolveRelease!:()=>void;
    const waiting=new Promise<void>(resolve=>{resolveRelease=resolve;});
    f.onRequest(async()=>{resolveEntered();await waiting;});
    const ongoing=f.call('POST',path,{});
    await entered;
    assert.equal((await f.call('POST',path,{})).status,409);
    await f.storage.save({...source,prepared:{fullText:second,blocks:[{blockId:'b0002',text:second}]},status:'ready'});
    resolveRelease();
    assert.equal((await json<{error:{code:string}}>(await ongoing,409)).error.code,'CONCEPTS_PREPARATION_CHANGED');
    assert.equal((await json<Result>(await f.call('GET',path),200)).analysis,null);
    f.onRequest(undefined);
    const tooBig='document '.repeat(130_000);
    await f.storage.save({...source,prepared:{fullText:tooBig,blocks:[{blockId:'b0004',text:tooBig}]},status:'ready'});
    assert.equal((await json<Result>(await f.call('GET',path),200)).reason,'too_large');
    assert.equal((await f.call('POST',path,{})).status,413);
    assert.equal(f.responses.length,1);
  }finally{await f.cleanup();}
});
