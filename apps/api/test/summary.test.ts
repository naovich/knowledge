import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Prepared } from '../src/model.ts';
import { makeApi, type ApiConfig } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';
import type { Summary } from '../src/summaries.ts';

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
type Wire = {document:{
  documentId:string;fullText:string;fullTextFormat:string;processingLimits:unknown[];
  blocks:{blockId:string;order:number;kind:string;fullTextRange:{start:number;end:number}}[];
};options:{outputs:string[];summary:{length:{unit:string;value:number;tolerancePercent:number}}}};
type Result={enabled:boolean;mode:'mock'|'llm'|null;canSummarize:boolean;reason:string|null;summary:Summary|null};
const sample = 'Le Soleil est une étoile située au centre du système solaire. Les planètes orbitent autour de lui.';
const first = 'Le Soleil est une étoile située au centre du système solaire.';
const second = 'Les planètes orbitent autour de lui.';

function prepared(text=sample):Prepared{
  return {fullText:text,blocks:[
    {blockId:'b0001',kind:'paragraph',text:first,sourceRef:{page:1}},
    {blockId:'b0002',kind:'paragraph',text:second,sourceRef:{page:2}},
  ]};
}
async function fixture(){
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-summary-'));
  const storage=await makeSourceStore(dataDir);
  const responses:{wire:Wire;mode:unknown;url:string|undefined}[]=[];
  let reply:'normal'|'empty'|'partial'|'bad'|'timeout'|'redirect'='normal';
  let text='Le Soleil est une étoile.';
  let callback: (()=>Promise<void>)|undefined;
  const rawStub=createServer(async(req,res)=>{
    const chunks:Buffer[]=[];
    for await(const part of req)chunks.push(part);
    const wire=JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    responses.push({wire,mode:req.headers['x-execution-mode'],url:req.url});
    if(callback)await callback();
    if(reply==='timeout')return; // Connection closes when the real client aborts.
    if(reply==='redirect'){res.writeHead(302,{location:'http://127.0.0.1:'+port(rawStub)+'/unexpected'}).end();return;}
    res.setHeader('content-type','application/json');
    const base={documentId:reply==='bad'?'deadbeefdeadbeef':wire.document.documentId,processingLimits:wire.document.processingLimits};
    if(reply==='partial'){
      res.end(JSON.stringify({documentId:wire.document.documentId,processingLimits:[{code:'OTHER_PARTIAL',message:'PRIVATE-INTERNAL'}],
        summary:{text,sourceBlockIds:['b0002','b9999','b0002']}}));return;
    }
    res.end(JSON.stringify({...base,...(reply==='empty'?{}:{summary:{text,sourceBlockIds:['b0001','b0002']}})}));
  });
  const s2=await listen(rawStub);
  const s1=await listen(createServer(async(req,res)=>{
    for await(const _ of req){/* only consume the local test request */}
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({sourceKind:'text',documentId:'a1b2c3d4e5f69788',fullText:sample,processingLimits:[],
      blocks:[
        {blockId:'b0001',kind:'paragraph',sourceRef:{page:1},fullTextRange:{start:0,end:first.length,unit:'character',format:'plain'}},
        {blockId:'b0002',kind:'paragraph',sourceRef:{page:2},fullTextRange:{start:first.length+1,end:sample.length,unit:'character',format:'plain'}},
      ]}));
  }));
  let api:Server|undefined;
  return {dataDir,storage,responses,
    s2Port:port(s2),
    async start(options:Pick<ApiConfig,'s2Port'|'s2Mode'|'s2TimeoutMs'>={}){
      if(api)await close(api);
      api=await listen(await makeApi({dataDir,s1Port:port(s1),webPort:5173,...options}));
    },
    call(method:string,path:string,body?:unknown){
      return fetch('http://127.0.0.1:'+port(api!)+path,{method,
        ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
      });
    },
    reply(value:typeof reply,newText?:string){reply=value;if(newText!==undefined)text=newText;},
    onRequest(next:(()=>Promise<void>)|undefined){callback=next;},
    async cleanup(){if(api)await close(api);await close(s1);await close(s2);await rm(dataDir,{recursive:true,force:true});},
  };
}

test('forwards opt-in summary only on POST, with real ranges, exact requested units and original traceability',async()=>{
  const f=await fixture();
  try{
    await f.start({s2Port:f.s2Port});
    const {source}=await json<{source:{id:string}}>(await f.call('POST','/api/sources/text',{text:sample,title:'PRIVATE-TITLE',context:'PRIVATE-CONTEXT'}),201);
    const path='/api/sources/'+source.id;
    assert.equal(f.responses.length,0);
    assert.deepEqual(await json(await f.call('GET',path+'/summary'),200),
      {enabled:true,mode:'mock',canSummarize:true,reason:null,summary:null});
    assert.equal(f.responses.length,0);
    for(const length of [
      {unit:'source_percent' as const,value:25,tolerancePercent:30},
      {unit:'characters' as const,value:25,tolerancePercent:20},
      {unit:'words' as const,value:5,tolerancePercent:0},
    ]){
      f.reply('normal','Le Soleil est une étoile.');
      const result=await json<Result>(await f.call('POST',path+'/summary',{length}),200);
      const summary=result.summary!;
      assert.equal(summary.mode,'mock');
      assert.equal(summary.status,'ready');
      assert.equal(summary.length.withinTolerance,true);
      assert.deepEqual(summary.citations,[{blockId:'b0001',page:1},{blockId:'b0002',page:2}]);
      if(length.unit==='words')assert.equal(summary.length.actual,5);
      if(length.unit==='characters')assert.equal(summary.length.actual,'Le Soleil est une étoile.'.length);
      const last=f.responses.at(-1)!;
      assert.deepEqual(last.wire.options,{outputs:['summary'],summary:{length}});
      assert.equal(last.url,'/v1/semantic/analyze');
      assert.equal(last.mode,'mock');
      const body=JSON.stringify(last.wire);
      assert(!body.includes('PRIVATE-TITLE')&&!body.includes('PRIVATE-CONTEXT')&&!body.includes('metadata')&&!body.includes('original'));
      assert.deepEqual(last.wire.document.blocks.map(block=>last.wire.document.fullText.slice(
        block.fullTextRange.start,block.fullTextRange.end,
      )),[first,second]);
    }
    const automatic=await json<Result>(await f.call('POST',path+'/summary',{}),200);
    assert.equal(automatic.summary?.length.isDefault,true);
    assert.equal(automatic.summary?.length.value,Math.round(sample.length/4));
    assert.equal((await lstat(join(f.dataDir,'summaries',source.id+'.json'))).mode&0o777,0o600);
    const original=await f.call('GET',path+'/original');
    assert.equal(original.status,200);assert.equal(await original.text(),sample);

    await f.start(); // Switching off S2 preserves prior summary but no longer generates.
    const persisted=await json<Result>(await f.call('GET',path+'/summary'),200);
    assert.deepEqual(persisted.summary,automatic.summary);
    assert.equal(persisted.enabled,false);assert.equal(persisted.mode,null);
    assert.equal(persisted.canSummarize,false);
    assert.equal((await f.call('POST',path+'/summary',{})).status,503);
    assert.equal(f.responses.length,4);
  }finally{await f.cleanup();}
});

test('exposes empty, partial and unfit summaries, filters fabricated citations and preserves good cache on failure',async()=>{
  const f=await fixture();
  try{
    const source=await f.storage.create('PRIVATE-FILENAME.pdf','PRIVATE-CONTEXT',Buffer.from('original'));
    await f.storage.save({...source,prepared:prepared(),status:'ready'});
    await f.start({s2Port:f.s2Port,s2Mode:'llm',s2TimeoutMs:120});
    const path='/api/sources/'+source.id+'/summary';
    const good=await json<Result>(await f.call('POST',path,{}),200);
    assert.equal(good.summary?.status,'ready');
    assert.equal(f.responses.at(-1)?.mode,'llm'); // Local fixture only, no provider.
    assert.deepEqual(f.responses[0]?.wire.document.blocks.map(b=>b.fullTextRange.start),[0,first.length+1]);
    f.reply('partial','Sans assez de mots.');
    const partial=await json<Result>(await f.call('POST',path,{length:{unit:'words',value:15,tolerancePercent:10}}),200);
    assert.equal(partial.summary?.status,'partial');
    assert.equal(partial.summary?.length.withinTolerance,false);
    assert.deepEqual(partial.summary?.citations,[{blockId:'b0002',page:2}]);
    assert(partial.summary?.flags.includes('S2 signale un résultat incomplet.'));
    assert(partial.summary?.flags.includes('La longueur mesurée est hors de la tolérance demandée.'));
    assert(!JSON.stringify(partial).includes('PRIVATE-INTERNAL'));
    for(const state of ['bad','redirect','timeout'] as const){
      f.reply(state);
      const response=await f.call('POST',path,{});
      const {error}=await json<{error:{code:string}}>(response,state==='timeout'?504:502);
      assert.equal(error.code,state==='timeout'?'S2_SUMMARY_TIMEOUT':'S2_SUMMARY_FAILED');
      assert.deepEqual((await json<Result>(await f.call('GET',path),200)).summary,partial.summary);
    }
    f.reply('empty');
    const empty=await json<Result>(await f.call('POST',path,{}),200);
    assert.equal(empty.summary?.status,'empty');
    assert.equal(empty.summary?.text,'');
    assert.deepEqual(empty.summary?.citations,[]);
  }finally{await f.cleanup();}
});

test('rejects invalid lengths, non-analyzable sources and stale preparation; never generates for GET or import',async()=>{
  const f=await fixture();
  try{
    await f.start({s2Port:f.s2Port});
    const raw=await f.storage.create('unprepared.pdf','',Buffer.from('original'));
    const path='/api/sources/'+raw.id+'/summary';
    assert.equal((await json<Result>(await f.call('GET',path),200)).reason,'not_prepared');
    assert.equal((await f.call('POST',path,{})).status,409);
    await f.storage.save({...raw,prepared:prepared(),status:'ready'});
    for(const length of [
      {unit:'source_percent',value:101},{unit:'words',value:0},{unit:'characters',value:1.5},
      {unit:'words',value:12,tolerancePercent:-1},{unit:'characters',value:12,tolerancePercent:101},
      {unit:'characters',value:4,endpoint:'https://example.test'},
    ])assert.equal((await f.call('POST',path,{length})).status,400);
    assert.equal(f.responses.length,0);
    let resolveEntered!:()=>void;
    const entered=new Promise<void>(resolve=>{resolveEntered=resolve;});
    let resolveRelease!:()=>void;
    const waiting=new Promise<void>(resolve=>{resolveRelease=resolve;});
    f.onRequest(async()=>{resolveEntered();await waiting;});
    const ongoing=f.call('POST',path,{});
    await entered;
    assert.equal((await f.call('POST',path,{})).status,409);
    await f.storage.save({...raw,prepared:{fullText:second,blocks:[{blockId:'b0003',text:second}]},status:'ready'});
    resolveRelease();
    const stale=await json<{error:{code:string}}>(await ongoing,409);
    assert.equal(stale.error.code,'SUMMARY_PREPARATION_CHANGED');
    assert.equal((await json<Result>(await f.call('GET',path),200)).summary,null);
    assert.equal(f.responses.length,1);
    f.onRequest(undefined);
    const tooBig='document '.repeat(130_000);
    await f.storage.save({...raw,prepared:{fullText:tooBig,blocks:[{blockId:'b0004',text:tooBig}]},status:'ready'});
    assert.equal((await json<Result>(await f.call('GET',path),200)).reason,'too_large');
    assert.equal((await f.call('POST',path,{})).status,413);
    assert.equal(f.responses.length,1);
  }finally{await f.cleanup();}
});

test('chapter summary sends only verified selected S1 blocks, measures percent against that excerpt, and isolates cache by passage/version',async()=>{
  const f=await fixture();
  try{
    await f.start({s2Port:f.s2Port});
    const pdfFixture=await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
    const source=await f.storage.create('PRIVATE-BOOK-NAME.pdf','PRIVATE-BOOK-CONTEXT',pdfFixture.makePdf(),{kind:'pdf'});
    const document:Prepared={...prepared(),tableOfContents:[
      {kind:'chapter',level:1,blockId:'b0001',title:'Chapter One',sourceRef:{page:1}},
      {kind:'chapter',level:1,blockId:'b0002',title:'Chapter Two',sourceRef:{page:2}},
    ]};
    await f.storage.save({...source,status:'ready',prepared:document});
    const base='/api/sources/'+source.id,bookRoute=base+'/book';
    const getBook=async()=>await json<{book:{version:string;segments:{id:string}[]}}>(await f.call('GET',bookRoute),200);
    const {book}=await getBook(),version=book.version;
    const chapterOne=bookRoute+'/segments/'+book.segments[0]!.id+'/summary';
    const chapterTwo=bookRoute+'/segments/'+book.segments[1]!.id+'/summary';
    const path=(route:string,v=version)=>route+'?version='+v;
    assert.equal((await f.call('GET',chapterOne)).status,400);
    assert.equal((await f.call('GET',path(chapterOne)+'&version='+version)).status,400);
    assert.equal((await json<Result>(await f.call('GET',path(chapterOne)),200)).summary,null);
    assert.equal(f.responses.length,0);
    const summaryText='Le Soleil est une étoile.';
    f.reply('normal',summaryText);
    const length={unit:'source_percent' as const,value:40,tolerancePercent:20};
    const result=await json<Result&{version:string}>(await f.call('POST',chapterOne,{version,length}),200);
    assert.equal(result.version,version);
    assert.equal(result.summary?.status,'partial'); // S2 fixture reports one foreign block ID; omit it.
    assert.equal(result.summary?.length.actual,summaryText.length*100/first.length);
    assert.deepEqual(result.summary?.citations,[{blockId:'b0001',page:1}]);
    const sent=f.responses[0]!.wire;
    assert.equal(sent.document.fullText,first);
    assert.deepEqual(sent.document.blocks.map(block=>[block.blockId,block.fullTextRange.start,block.fullTextRange.end]),[['b0001',0,first.length]]);
    assert(!JSON.stringify(sent).includes('PRIVATE-')&&!JSON.stringify(sent).includes(second));
    assert.deepEqual(sent.options.summary.length,length);
    assert.equal((await json<Result>(await f.call('GET',path(chapterTwo)),200)).summary,null);
    assert.equal((await json<Result>(await f.call('GET',base+'/summary'),200)).summary,null);
    f.reply('empty');
    const empty=await json<Result>(await f.call('POST',chapterTwo,{version}),200);
    assert.equal(empty.summary?.status,'empty');
    assert.equal(f.responses.at(-1)?.wire.document.fullText,second);
    f.reply('bad');
    assert.equal((await f.call('POST',chapterOne,{version})).status,502);
    assert.deepEqual(await json(await f.call('GET',path(chapterOne)),200),result);

    f.reply('normal');
    const updated={...document,blocks:document.blocks!.map(block=>block.blockId==='b0002'?{...block,text:'Nouveau passage.'}:block)};
    f.onRequest(async()=>{ await f.storage.save({...source,status:'ready',prepared:updated}); });
    assert.equal((await json<{error:{code:string}}>(await f.call('POST',chapterOne,{version}),409)).error.code,'STALE_BOOK_VERSION');
    f.onRequest(undefined);
    assert.equal((await f.call('GET',path(chapterOne))).status,409);
    const {book:newBook}=await getBook();
    assert.equal((await json<Result>(await f.call('GET',path(chapterOne,newBook.version)),200)).summary,null);
    assert.equal((await json<Result>(await f.call('GET',path(chapterTwo,newBook.version)),200)).summary,null);
    const huge={...document,blocks:[document.blocks![0]!,{blockId:'b0003',text:'x'.repeat(80_001),sourceRef:{page:1}},document.blocks![1]!]};
    await f.storage.save({...source,status:'ready',prepared:huge});
    const {book:bounded}=await getBook();
    const partial=await json<Result>(await f.call('POST',chapterOne,{version:bounded.version}),200);
    assert.equal(partial.summary?.status,'partial');
    assert(partial.summary?.flags.includes('Le résumé repose sur les blocs de texte disponibles.'));
    assert.equal(f.responses.at(-1)?.wire.document.fullText,first);
  }finally{await f.cleanup();}
});

test('shares the LLM guard across summary and candidate POSTs without throttling reads, validation or mock requests',async()=>{
  const f=await fixture();
  try{
    await f.start({s2Port:f.s2Port,s2Mode:'llm'});
    const {source}=await json<{source:{id:string}}>(await f.call('POST','/api/sources/text',{text:sample}),201);
    const path='/api/sources/'+source.id;
    const summary=path+'/summary',concepts=path+'/concept-candidates';
    await json(await f.call('POST',summary,{length:{unit:'unknown'}}),400);
    await json(await f.call('POST',concepts,{unexpected:true}),400);
    assert.equal(f.responses.length,0);
    await json(await f.call('POST',summary,{}),200);
    await json(await f.call('POST',concepts,{}),200);
    for(let i=0;i<3;i++)await json(await f.call('POST',concepts,{}),200);
    f.reply('bad');
    await json(await f.call('POST',summary,{}),502); // An upstream failure still cost an attempt.
    f.reply('normal');
    for(const entry of [concepts, summary, concepts]){
      const response=await f.call('POST',entry,{});
      const result=await json<{error:{code:string;message:string}}>(response,429);
      assert.equal(result.error.code,'S2_TEMPORARILY_LIMITED');
      assert.match(result.error.message,/réessaie/);
      assert.match(response.headers.get('retry-after')??'',/^[1-9]\d?$/);
      assert.equal(response.headers.get('x-ratelimit-remaining'),null);
      assert.equal(f.responses.length,6);
    }
    const result=await json<Result>(await f.call('GET',summary),200);
    assert(result.summary);
    await json(await f.call('GET',concepts),200);
    assert.equal(f.responses.length,6);
    await f.start({s2Port:f.s2Port,s2Mode:'mock'});
    for(let i=0;i<7;i++)await json(await f.call('POST',summary,{}),200);
    assert.equal(f.responses.length,13);
  }finally{await f.cleanup();}
});
