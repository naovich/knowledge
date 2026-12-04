import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {makeBookStore} from '../src/book.ts';
import {handleBookManualStudy,makeBookManualStudyStore,type ManualStudy} from '../src/book-manual-study.ts';
import {ApiError,type Prepared} from '../src/model.ts';
import {makeSourceStore} from '../src/storage.ts';

test('explicit targeted book study survives restart and never alters full reading',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-manual-book-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sources=await makeSourceStore(dir);
  const fixture=await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
  const source=await sources.create('Livre fictif.pdf','',fixture.makePdf(),{kind:'pdf'});
  const prepared:Prepared={fullText:'First passage | Second passage',blocks:[
    {blockId:'b0001',text:'First passage',sourceRef:{page:1}},
    {blockId:'b0002',text:'Second passage',sourceRef:{page:2}},
  ]};
  await sources.save({...source,prepared,status:'ready'});
  const books=await makeBookStore(dir,sources);
  let study=await makeBookManualStudyStore(dir,books);
  const current=await books.manualStudyProjection(source.id);
  const dirPlans=join(dir,'book-manual-study');
  const route='/api/sources/'+source.id+'/book/manual-study';
  let reserved=0;
  const server=createServer((req,res)=>{
    void handleBookManualStudy(req,res,study,async request=>{
      const chunks:Buffer[]=[];
      for await(const part of request)chunks.push(part);
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    },async(id,run)=>{
      assert.equal(id,source.id);reserved++;
      return await run();
    }).then(handled=>{if(!handled)res.writeHead(404).end();},error=>{
      res.writeHead(error instanceof ApiError?error.status:500,{'content-type':'application/json'});
      res.end(JSON.stringify({code:error instanceof ApiError?error.code:'UNKNOWN'}));
    });
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const request=(method:string,path=route,input?:unknown)=>fetch(origin+path,{
    method,...(input===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(input)}),
  });
  async function result<T>(res:Response,status:number){
    const value=await res.json();assert.equal(res.status,status,JSON.stringify(value));return value as T;
  }
  async function error(res:Response,status:number,code:string){assert.equal((await result<{code:string}>(res,status)).code,code);}
  const get=()=>request('GET').then(res=>result<ManualStudy>(res,200));
  const unknown=await get();
  assert.deepEqual(unknown,{version:current.version,revision:0,state:'empty',selected:[],completed:[]});
  assert.equal(reserved,0);
  assert.deepEqual(await readdir(dirPlans),[]);
  assert.deepEqual(await books.mark(source.id,{version:current.version,segmentId:'p1',completed:true}).then(x=>x.book.progress),{completed:1,total:2});

  const input={version:current.version,revision:0,selected:['p2','p1','p2'],completed:['p2','p2']};
  await error(await request('PUT',route,{...input,completed:['p5']}),400,'INVALID_MANUAL_STUDY');
  await error(await request('PUT',route,{...input,selected:['p2','p5']}),400,'INVALID_MANUAL_STUDY');
  await error(await request('PUT',route,{...input,selected:Array<string>(41).fill('p2')}),400,'INVALID_MANUAL_STUDY');
  assert.deepEqual(await readdir(dirPlans),[]);
  const responses=await Promise.all([request('PUT',route,input),request('PUT',route,input)]);
  assert.deepEqual(responses.map(res=>res.status).sort(),[200,409]);
  await error(responses.find(res=>res.status===409)!,409,'STALE_MANUAL_STUDY_REVISION');
  const saved=await result<ManualStudy>(responses.find(res=>res.status===200)!,200);
  assert.deepEqual(saved,{version:current.version,revision:1,state:'active',selected:['p1','p2'],completed:['p2']});
  assert.equal(reserved,5);
  const snapshot=join(dirPlans,source.id+'.json');
  assert.equal((await stat(snapshot)).mode&0o777,0o600);
  study=await makeBookManualStudyStore(dir,books);
  assert.deepEqual(await get(),saved);
  assert.deepEqual(await result<ManualStudy>(await request('PUT',route,{...input,revision:1}),200),saved);
  const before=await readFile(snapshot,'utf8');
  await sources.save({...source,status:'ready',prepared:{...prepared,fullText:'Changed first passage | second',
    blocks:[{blockId:'b0001',text:'Changed first passage',sourceRef:{page:1}},
      {blockId:'b0002',text:'Second passage',sourceRef:{page:2}}]}});
  const fresh=await books.manualStudyProjection(source.id);
  assert.notEqual(fresh.version,current.version);
  assert.deepEqual(await get(),{version:fresh.version,revision:1,state:'stale',selected:[],completed:[]});
  assert.equal(await readFile(snapshot,'utf8'),before);
  await error(await request('PUT',route,{...input,revision:1}),409,'STALE_BOOK_VERSION');
  const reset=await result<ManualStudy>(await request('PUT',route,{version:fresh.version,revision:1,selected:['p1'],completed:[]}),200);
  assert.deepEqual(reset,{version:fresh.version,revision:2,state:'active',selected:['p1'],completed:[]});
  const cleared=await result<ManualStudy>(await request('PUT',route,{...reset,revision:2,selected:[],completed:[],state:undefined}),200);
  assert.deepEqual(cleared,{version:fresh.version,revision:3,state:'empty',selected:[],completed:[]});
  assert.deepEqual((await books.read(source.id)).book.progress,{completed:0,total:2});
  const original=JSON.parse(await readFile(join(dir,'book-reading',source.id+'.json'),'utf8'));
  assert.deepEqual(original.completed,['p1']);
});

test('PUT rechecks the exact preparation before rename and publishes nothing for a stale selection',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-manual-race-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let calls=0;
  const initial='a'.repeat(64), changed='b'.repeat(64);
  const store=await makeBookManualStudyStore(dir,{async manualStudyProjection(){
    return {version:++calls===1?initial:changed,segments:['p1']};
  }});
  const id='00000000-0000-0000-0000-000000000001';
  await assert.rejects(store.put(id,{version:initial,revision:0,selected:['p1'],completed:['p1']}),{code:'STALE_BOOK_VERSION'});
  assert.deepEqual(await readdir(join(dir,'book-manual-study')),[]);
  assert.deepEqual(await store.read(id),{version:changed,revision:0,state:'empty',selected:[],completed:[]});
});
