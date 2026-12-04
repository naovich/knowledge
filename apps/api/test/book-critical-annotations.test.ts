import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {handleBookCriticalAnnotations,makeBookCriticalAnnotationStore,type BookCriticalAnnotation,type HistoricalBookCriticalAnnotation} from '../src/book-critical-annotations.ts';
import {makeBookStore} from '../src/book.ts';
import {ApiError,type Prepared} from '../src/model.ts';
import {makeSourceStore} from '../src/storage.ts';

test('manual annotations verify exact prepared passage and only count older book rows after preparation changes',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-book-critical-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sources=await makeSourceStore(dir);
  const fixture=await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
  const source=await sources.create('Livre fictif.pdf','',fixture.makePdf(),{kind:'pdf'});
  const prepared:Prepared={fullText:'First passage; second passage',blocks:[
    {blockId:'b0001',text:'First passage',sourceRef:{page:1}},
    {blockId:'b0002',text:'Second passage',sourceRef:{page:2}},
  ]};
  await sources.save({...source,prepared,status:'ready'});
  const books=await makeBookStore(dir,sources);
  let annotations=await makeBookCriticalAnnotationStore(dir,books);
  const current=await books.manualStudyProjection(source.id);
  const root='/api/sources/'+source.id+'/book/segments/';
  const historyPath=(version=current.version,id=source.id)=>'/api/sources/'+id+'/book/critical-annotation-history?version='+version;
  const path=(id='p1',version=current.version)=>root+id+'/critical-annotations?version='+version;
  const dirNotes=join(dir,'book-critical-annotations');
  const snapshot=join(dirNotes,source.id+'.json');
  let reserves=0;
  const server=createServer((req,res)=>{
    void handleBookCriticalAnnotations(req,res,annotations,async request=>{
      const chunks:Buffer[]=[];
      for await(const part of request)chunks.push(part);
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    },async(id,run)=>{
      assert.equal(id,source.id);
      reserves++;return await run();
    }).then(handled=>{if(!handled)res.writeHead(404).end();},error=>{
      res.writeHead(error instanceof ApiError?error.status:500,{'content-type':'application/json'});
      res.end(JSON.stringify({code:error instanceof ApiError?error.code:'UNKNOWN'}));
    });
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const request=(method:string,route:string,input?:unknown)=>fetch(origin+route,{
    method,...(input===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(input)}),
  });
  async function result<T>(res:Response,status:number){
    const value=await res.json();assert.equal(res.status,status,JSON.stringify(value));return value as T;
  }
  async function error(res:Response,status:number,code:string){assert.equal((await result<{code:string}>(res,status)).code,code);}
  const get=(route=path())=>request('GET',route).then(res=>result<{annotations:BookCriticalAnnotation[];olderVersionCount:number}>(res,200));
  const add=async(route:string,type:string,justification:string)=>
    (await result<{annotation:BookCriticalAnnotation}>(await request('POST',route,{type,justification}),201)).annotation;
  const sourceMetadata=await readFile(join(dir,source.id,'metadata.json'),'utf8');
  assert.deepEqual(await get(),{annotations:[],olderVersionCount:0});
  assert.deepEqual(await result(await request('GET',historyPath()),200),{annotations:[]});
  assert.equal(reserves,0);
  assert.deepEqual(await readdir(dirNotes),[]);
  assert.equal((await request('GET',path())).headers.get('cache-control'),'no-store');
  await error(await request('GET',path()+'&version='+current.version),400,'INVALID_BOOK_CRITICAL_ANNOTATION');
  await error(await request('GET',root+'p1/critical-annotations'),400,'INVALID_BOOK_CRITICAL_ANNOTATION');
  await error(await request('GET',path('p3')),404,'BOOK_SEGMENT_NOT_FOUND');
  await error(await request('POST',path(),{type:'nuance',justification:'Raison',sourceId:source.id}),400,'INVALID_BOOK_CRITICAL_ANNOTATION');
  await error(await request('POST',path(),{type:'score',justification:'Raison'}),400,'INVALID_BOOK_CRITICAL_ANNOTATION');
  await error(await request('POST',path(),{type:'nuance',justification:'字'.repeat(4001)}),400,'INVALID_BOOK_CRITICAL_ANNOTATION');
  const [a,b]=await Promise.all([
    add(path(),'old_practice','  Réserve personnelle.  '),add(path('p2'),'nuance','Vérification de la deuxième page.'),
  ]);
  assert.equal(a.justification,'Réserve personnelle.');
  assert(!('origin' in a));
  assert.equal(a.status,'proposed');
  assert.equal(a.revision,1);
  assert.equal(reserves,5);
  assert.deepEqual(await get(),{annotations:[a],olderVersionCount:0});
  assert.deepEqual(await get(path('p2')),{annotations:[b],olderVersionCount:0});
  assert.equal((await stat(snapshot)).mode&0o777,0o600);
  const persisted=JSON.parse(await readFile(snapshot,'utf8'));
  const confirmed=await add(path(),'old_practice','   Re\u0301serve personnelle.  ');
  assert.deepEqual(confirmed,a);
  assert.deepEqual(JSON.parse(await readFile(snapshot,'utf8')),persisted);
  const anchor=persisted.annotations.find((row:{id:string})=>row.id===a.id).origin;
  assert.deepEqual(anchor,{sourceId:source.id,version:current.version,segmentId:'p1',label:'Livre fictif.pdf · Page 1',page:1});
  assert.equal(await readFile(join(dir,source.id,'metadata.json'),'utf8'),sourceMetadata);
  assert.deepEqual(await readdir(join(dir,'book-reading')),[]);
  annotations=await makeBookCriticalAnnotationStore(dir,books);
  assert.deepEqual(await get(),{annotations:[a],olderVersionCount:0});

  await sources.save({...source,status:'ready',prepared:{...prepared,fullText:'New first passage',blocks:[
    {blockId:'b0001',text:'New first passage',sourceRef:{page:1}},{blockId:'b0002',text:'',sourceRef:{page:2}},
  ]}});
  const revised=await books.manualStudyProjection(source.id);
  await error(await request('GET',path()),409,'STALE_BOOK_VERSION');
  await error(await request('GET',path('p2',revised.version)),409,'BOOK_SEGMENT_NOT_READY');
  const fresh=path('p1',revised.version);
  assert.deepEqual(await get(fresh),{annotations:[],olderVersionCount:2});
  const newNote=await add(fresh,'modern_alternative','Encore une note explicite.');
  assert.deepEqual(await get(fresh),{annotations:[newNote],olderVersionCount:2});
  const beforeHistory=await readFile(snapshot,'utf8');
  assert.equal(JSON.parse(beforeHistory).annotations.length,3);
  const historyResponse=await request('GET',historyPath(revised.version));
  assert.equal(historyResponse.headers.get('cache-control'),'no-store');
  const history=await result<{annotations:HistoricalBookCriticalAnnotation[]}>(historyResponse,200);
  assert.deepEqual(history.annotations.map(row=>row.id),[...JSON.parse(beforeHistory).annotations]
    .filter((row:{origin:{version:string}})=>row.origin.version!==revised.version)
    .sort((left:BookCriticalAnnotation,right:BookCriticalAnnotation)=>Date.parse(right.createdAt)-Date.parse(left.createdAt))
    .map(row=>row.id));
  assert.deepEqual(history.annotations.find(row=>row.id===a.id),{...a,origin:{version:current.version,segmentId:'p1',label:'Livre fictif.pdf · Page 1',page:1}});
  assert.deepEqual(history.annotations.find(row=>row.id===b.id),{...b,origin:{version:current.version,segmentId:'p2',label:'Livre fictif.pdf · Page 2',page:2}});
  assert(!history.annotations.some(row=>row.id===newNote.id));
  assert.equal(await readFile(snapshot,'utf8'),beforeHistory);
  const foreign=await sources.create('Autre livre.pdf','',fixture.makePdf(),{kind:'pdf'});
  await sources.save({...foreign,prepared,status:'ready'});
  const foreignProjection=await books.manualStudyProjection(foreign.id);
  assert.deepEqual(await result(await request('GET',historyPath(foreignProjection.version,foreign.id)),200),{annotations:[]});
  await error(await request('GET',historyPath(revised.version,foreign.id)),409,'STALE_BOOK_VERSION');
  await error(await request('GET',historyPath()),409,'STALE_BOOK_VERSION');
  await error(await request('GET',historyPath(revised.version)+'&version='+revised.version),400,'INVALID_BOOK_CRITICAL_ANNOTATION');
  assert.equal((await request('POST',historyPath(revised.version),{type:'nuance',justification:'Interdit'})).status,404);
  assert.equal((await request('DELETE',fresh)).status,404);
  await writeFile(snapshot,Buffer.alloc(512*1024+1,32));
  await error(await request('GET',fresh),422,'BOOK_CRITICAL_ANNOTATIONS_UNREADABLE');
});

test('annotation creation verifies the book again before atomic publication',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-book-critical-stale-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let calls=0;
  const store=await makeBookCriticalAnnotationStore(dir,{async manualStudyProjection(){throw new Error('not used');},
    async notionOrigin(sourceId,segmentId,version){
    if(++calls>1)throw new ApiError(409,'STALE_BOOK_VERSION','Changed');
    return {sourceId,segmentId,version,label:'Livre · Page 1',page:1};
  }});
  await assert.rejects(store.create('00000000-0000-0000-0000-000000000001','p1','a'.repeat(64),{type:'nuance',justification:'Note'}),{code:'STALE_BOOK_VERSION'});
  assert.deepEqual(await readdir(join(dir,'book-critical-annotations')),[]);
});

test('annotation listing revalidates exact current origin after its bounded read and does not change the stored notes',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-book-critical-stale-read-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let calls=0;
  let mode:'ready'|'stale'|'changed_anchor'='ready';
  const store=await makeBookCriticalAnnotationStore(dir,{async manualStudyProjection(){throw new Error('not used');},
    async notionOrigin(sourceId,segmentId,version){
    calls++;
    if(calls===2&&mode==='stale')throw new ApiError(409,'STALE_BOOK_VERSION','Changed preparation');
    return {sourceId,segmentId,version,label:'Livre · Page 1',page:calls===2&&mode==='changed_anchor'?2:1};
  }});
  const id='00000000-0000-0000-0000-000000000001',version='a'.repeat(64);
  const added=await store.create(id,'p1',version,{type:'nuance',justification:'Note existante'});
  const snapshot=join(dir,'book-critical-annotations',id+'.json');
  const before=await readFile(snapshot,'utf8');
  for(const kind of ['stale','changed_anchor'] as const){
    calls=0;mode=kind;
    await assert.rejects(store.list(id,'p1',version),{code:'STALE_BOOK_VERSION'});
    assert.equal(calls,2);
    assert.equal(await readFile(snapshot,'utf8'),before);
  }
  mode='ready';calls=0;
  assert.deepEqual(await store.list(id,'p1',version),{annotations:[added.annotation],olderVersionCount:0});
  assert.equal(calls,2);
});

test('historical annotation read requires the exact current book projection after disk IO',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-book-critical-history-race-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let calls=0;
  const initial='b'.repeat(64),next='c'.repeat(64);
  const store=await makeBookCriticalAnnotationStore(dir,{
    async manualStudyProjection(){return {version:++calls===1?initial:next,segments:[]};},
    async notionOrigin(){throw new Error('historical reference must never be rebound to a segment');},
  });
  const id='00000000-0000-0000-0000-000000000001';
  await assert.rejects(store.history(id,initial),{code:'STALE_BOOK_VERSION'});
  assert.equal(calls,2);
  assert.deepEqual(await store.history(id,next),{annotations:[]});
  assert.deepEqual(await readdir(join(dir,'book-critical-annotations')),[]);
});
