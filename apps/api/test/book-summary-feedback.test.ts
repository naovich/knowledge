import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import { feedbackVersion } from '../src/summary-feedback.ts';
import type { Summary } from '../src/summaries.ts';

const port=(entry:Server)=>(entry.address() as AddressInfo).port;
const listen=async(entry:Server)=>{entry.listen(0,'127.0.0.1');await once(entry,'listening');return entry;};
const close=async(entry:Server)=>new Promise<void>((resolve,reject)=>{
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
type Wire={summary:(Summary&{feedbackVersion?:string})|null;version:string};
type Feedback={id:string;reason:string;createdAt:string;status:string};

test('passage feedback is version-specific across books and passages and is stored separately without text',async()=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-passage-feedback-'));
  let s1:Server|undefined,s2:Server|undefined,api:Server|undefined;
  try {
    let calls=0,generation=0,text='SYNTHÉTIQUE SORTIE IA',pauseS1:(()=>Promise<void>)|undefined,pauseS2:(()=>Promise<void>)|undefined;
    s1=await listen(createServer(async(req,res)=>{
      for await(const _ of req){/* only consume local input */}
      await pauseS1?.();
      const documents=[['CONTENU SYNTHÉTIQUE A '+generation,1],['CONTENU SYNTHÉTIQUE B '+generation,2]] as const;
      let fullText='';
      const blocks=documents.map(([value,page],index)=>{
        if(fullText)fullText+='\n';const start=fullText.length;fullText+=value;
        return {blockId:'b000'+(index+1),kind:'paragraph',fullTextRange:{start,end:fullText.length,unit:'character',format:'plain'},sourceRef:{page}};
      });
      const tableOfContents=blocks.map(({blockId,sourceRef})=>({kind:'chapter',level:1,blockId,sourceRef,title:'Passage '+sourceRef.page}));
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({sourceKind:'file',fileFormat:'pdf',fullText,blocks,tableOfContents,processingLimits:[]}));
    }));
    s2=await listen(createServer(async(req,res)=>{
      const chunks:Buffer[]=[];
      for await(const bytes of req)chunks.push(bytes);
      assert.equal(req.headers['x-execution-mode'],'mock');
      const input=JSON.parse(Buffer.concat(chunks).toString()) as {document:{documentId:string;blocks:{blockId:string}[]}};
      calls++;
      await pauseS2?.();
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({documentId:input.document.documentId,processingLimits:[],
        ...(text?{summary:{text,sourceBlockIds:input.document.blocks.map(block=>block.blockId)}}:{})}));
    }));
    const config={dataDir,s1Port:port(s1),s2Port:port(s2),webPort:5173,s2Mode:'mock' as const};
    api=await listen(await makeApi(config));
    const call=(path:string,method='GET',body?:unknown,headers?:Record<string,string>)=>
      fetch('http://127.0.0.1:'+port(api!)+path,{method,headers:{...(body===undefined||body instanceof FormData?{}:{'content-type':'application/json'}),...headers},
        ...(body===undefined?{}:{body:body instanceof FormData?body:JSON.stringify(body)}),signal:AbortSignal.timeout(10_000),redirect:'error'});
    const fixture=await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
    const upload=async()=>{
      const form=new FormData();
      form.set('file',new Blob([new Uint8Array(fixture.makePdf())],{type:'application/pdf'}),'NOM DE FICHIER SYNTHÉTIQUE.pdf');
      return (await json<{source:{id:string}}>(await call('/api/sources','POST',form),201)).source.id;
    };
    const source=await upload(),other=await upload();
    const root=(id:string)=>'/api/sources/'+id;
    const getBook=async(id:string)=>(await json<{book:{version:string;segments:{id:string}[];progress:{completed:number}}}>(await call(root(id)+'/book'),200)).book;
    const book=await getBook(source),sibling=await getBook(other),version=book.version;
    assert.equal(book.segments.length,2);
    assert.equal(sibling.segments.length,2);
    const [a,b]=book.segments.map(item=>item.id) as [string,string];
    const summary=(id:string,segmentId:string)=>root(id)+'/book/segments/'+segmentId+'/summary';
    const feedback=(id:string,segmentId:string,prepVersion=version)=>summary(id,segmentId)+'/feedback?version='+prepVersion;
    const firstPath=summary(source,a),firstFeedback=feedback(source,a);
    const fake='a'.repeat(64),logPath=join(dataDir,'book-summary-feedback','feedback.json');
    assert.equal((await json<Wire>(await call(firstPath+'?version='+version),200)).summary,null);
    await failure(await call(firstFeedback,'POST',{version:fake,reason:'inaccurate'}),404,'SUMMARY_NOT_FOUND');
    for(const bad of [firstPath+'/feedback',firstFeedback+'&version='+version,firstFeedback+'&other=x'])
      await failure(await call(bad,'POST',{version:fake,reason:'inaccurate'}),400,'INVALID_BOOK_SUMMARY_VERSION');
    await failure(await call(firstFeedback,'POST',{version:fake,reason:'other'}),400,'INVALID_SUMMARY_FEEDBACK');
    await failure(await call(firstFeedback,'POST',{version:fake,reason:'unsafe'},{origin:'https://synthetic.invalid'}),403,'ORIGIN_DENIED');
    assert.equal(calls,0);
    const {summary:first}=await json<Wire>(await call(firstPath,'POST',{version}),200);
    const digest=first?.feedbackVersion!;
    assert.match(digest,/^[a-f0-9]{64}$/);
    assert.equal(digest,feedbackVersion([source,version,a],first!));
    for(const scope of [[source,version,b],[other,version,a],[source,fake,a]] as const)assert.notEqual(digest,feedbackVersion(scope,first!));
    assert.notEqual(digest,feedbackVersion(source,first!));
    assert.deepEqual((await json<Wire>(await call(firstPath+'?version='+version),200)).summary,first);

    const payload={version:digest,reason:'other',comment:' Une précision locale. '};
    const requestPair=await Promise.all([call(firstFeedback,'POST',payload),call(firstFeedback,'POST',payload)]);
    const [saved,repeat]=await Promise.all(requestPair.map(res=>json<{feedback:Feedback}>(res,201)));
    assert.deepEqual(saved,repeat);
    assert.deepEqual(Object.keys(saved!.feedback).sort(),['createdAt','id','reason','status']);
    assert.equal(saved!.feedback.status,'recorded_locally');
    const stored=await readFile(logPath,'utf8');
    assert(!stored.includes(text)&&!stored.includes('CONTENU')&&!stored.includes('NOM DE FICHIER')&&!stored.includes('blockId'));
    assert.deepEqual(JSON.parse(stored),{schema:1,entries:[{sourceId:source,segmentId:a,preparationVersion:version,
      id:saved!.feedback.id,version:digest,reason:'other',comment:'Une précision locale.',createdAt:saved!.feedback.createdAt}]});
    assert.equal((await lstat(logPath)).mode&0o777,0o600);
    assert.equal((await lstat(join(dataDir,'book-summary-feedback'))).mode&0o777,0o700);

    await json(await call(summary(source,b),'POST',{version}),200);
    await json(await call(summary(other,sibling.segments[0]!.id),'POST',{version:sibling.version}),200);
    await json(await call(root(source)+'/summary','POST',{}),200);
    await failure(await call(feedback(source,b),'POST',payload),409,'STALE_SUMMARY_VERSION');
    await failure(await call(feedback(other,sibling.segments[0]!.id,sibling.version),'POST',payload),409,'STALE_SUMMARY_VERSION');
    await failure(await call(root(source)+'/summary/feedback','POST',payload),409,'STALE_SUMMARY_VERSION');
    await failure(await call(feedback(source,'s999'),'POST',payload),404,'BOOK_SEGMENT_NOT_FOUND');
    assert.deepEqual(await readdir(join(dataDir,'summary-feedback')),[]);
    assert.equal(await readFile(logPath,'utf8'),stored);
    assert.equal(calls,4);

    text='NOUVELLE SORTIE SYNTHÉTIQUE';
    const s2Gate=gate();pauseS2=s2Gate.pause;
    const regenerate=call(firstPath,'POST',{version});
    try{
      await s2Gate.entered;
      await failure(await call(firstFeedback,'POST',{...payload,comment:'Autre commentaire'}),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(root(source)+'/prepare','POST'),409,'SUMMARY_SOURCE_BUSY');
      await json(await call(root(other)+'/prepare','POST'),200);
    }finally{pauseS2=undefined;s2Gate.release();}
    const {summary:second}=await json<Wire>(await regenerate,200);
    assert.notEqual(second?.feedbackVersion,digest);

    await close(api);api=await listen(await makeApi(config));
    assert.deepEqual(await json(await call(firstFeedback,'POST',payload),201),saved);
    await failure(await call(firstFeedback,'POST',{...payload,comment:'Nouveau commentaire'}),409,'STALE_SUMMARY_VERSION');
    assert.equal(await readFile(logPath,'utf8'),stored);

    text='';
    const {summary:empty}=await json<Wire>(await call(firstPath,'POST',{version}),200);
    assert.equal(empty?.status,'empty');assert(!Object.hasOwn(empty!,'feedbackVersion'));
    assert.deepEqual(await json(await call(firstFeedback,'POST',payload),201),saved);
    await failure(await call(firstFeedback,'POST',{version:second!.feedbackVersion,reason:'unsafe'}),404,'SUMMARY_NOT_FOUND');

    const s1Gate=gate();pauseS1=s1Gate.pause;generation++;
    const prepare=call(root(source)+'/prepare','POST');
    try{
      await s1Gate.entered;
      await failure(await call(firstFeedback,'POST',payload),409,'SUMMARY_SOURCE_BUSY');
      await failure(await call(firstPath,'POST',{version}),409,'SUMMARY_SOURCE_BUSY');
    }finally{pauseS1=undefined;s1Gate.release();}
    await json(await prepare,200);
    const current=await getBook(source);
    assert.notEqual(current.version,version);assert.equal(current.progress.completed,0);
    await failure(await call(firstFeedback,'POST',payload),409,'STALE_BOOK_VERSION');
    await failure(await call(feedback(source,a,current.version),'POST',payload),404,'SUMMARY_NOT_FOUND');
    assert.equal(await readFile(logPath,'utf8'),stored);
    assert.equal(calls,6);
  }finally{
    if(api)await close(api);if(s2)await close(s2);if(s1)await close(s1);
    await rm(dataDir,{recursive:true,force:true});
  }
});
