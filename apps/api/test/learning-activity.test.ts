import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeLearningActivityStore, type ReadingEvent } from '../src/learning-activity.ts';
import { makeApi } from '../src/server.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root=await mkdtemp(join(tmpdir(),'knowledge-reading-test-'));
  try { await fn(root); }
  finally { await rm(root,{force:true,recursive:true}); }
}

type Request = (method: string, path: string, data?: unknown, origin?: string) => Promise<Response>;

async function useApi(root:string, fn:(call:Request)=>Promise<void>) {
  const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    await fn((method,path,data,origin)=>fetch(base+path,{
      method,headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(origin?{origin}:{})},
      ...(data===undefined?{}:{body:JSON.stringify(data)}),
    }));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  }
}

async function create<T extends string>(call:Request,path:string,body:unknown,field:T) {
  const response=await call('POST',path,body);
  assert.equal(response.status,201);
  return (await response.json() as {[key in T]: {id:string;name:string}})[field];
}

const listPath='/api/learning-activity';
const events=async (response:Response)=>(await response.json() as {events:ReadingEvent[]}).events;
const readingEvent=async (response:Response)=>(await response.json() as {event:ReadingEvent}).event;

test('only explicit marks create events; the server validates context, time, identity and idempotency',async()=>{
  await tempRoot(async root=>{
    let restored: ReadingEvent[] = [];
    await useApi(root,async call=>{
      const domain=await create(call,'/api/domains',{name:'Physique'},'domain');
      const otherDomain=await create(call,'/api/domains',{name:'Autre domaine'},'domain');
      const courses='/api/domains/'+domain.id+'/courses';
      const course=await create(call,courses,{name:'Mécanique',level:'beginner'},'course');
      const coursePath=courses+'/'+course.id;
      const module=await create(call,coursePath+'/structure',{kind:'module',parentId:course.id,name:'Forces'},'node');
      const chapter=await create(call,coursePath+'/structure',{kind:'chapter',parentId:module.id,name:'Poussée'},'node');
      const section=await create(call,coursePath+'/structure',{kind:'section',parentId:chapter.id,name:'Fondements'},'node');
      const otherSection=await create(call,coursePath+'/structure',{kind:'section',parentId:chapter.id,name:'Autre section'},'node');
      const notionPath=coursePath+'/sections/'+section.id+'/notions';
      const notion=await create(call,notionPath,{name:'Action-réaction'},'notion');
      assert.equal((await call('GET',coursePath)).status,200);
      assert.equal((await call('GET',notionPath+'/'+notion.id)).status,200);
      assert.deepEqual(await events(await call('GET',listPath)),[]);
      assert.deepEqual(await readdir(join(root,'learning-activity')),[]);

      const courseTarget={kind:'course',domainId:domain.id,courseId:course.id};
      const notionTarget={kind:'notion',domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
      assert.equal((await call('POST',listPath,{target:courseTarget,kind:'mastered'})).status,400);
      assert.equal((await call('POST',listPath,{target:courseTarget,occurredAt:'2020-01-01'})).status,400);
      assert.equal((await call('POST',listPath,{target:courseTarget},'https://example.test')).status,403);
      assert.equal((await call('POST',listPath,{target:{...courseTarget,domainId:otherDomain.id}})).status,404);
      assert.equal((await call('POST',listPath,{target:{...notionTarget,sectionId:otherSection.id}})).status,404);

      const before=Date.now();
      const duplicates=await Promise.all([
        call('POST',listPath,{target:courseTarget}),call('POST',listPath,{target:courseTarget}),
      ]);
      assert.deepEqual(duplicates.map(response=>response.status).sort(),[200,201]);
      const both=await Promise.all(duplicates.map(readingEvent));
      assert.deepEqual(both[0],both[1]);
      const reading=both[0]!;
      assert.equal(reading.kind,'reading'); assert.equal(reading.title,'Mécanique');
      assert.deepEqual(reading.target,courseTarget);
      assert(Date.parse(reading.occurredAt)>=before && Date.parse(reading.occurredAt)<=Date.now());

      const second=await call('POST',listPath,{target:notionTarget});
      assert.equal(second.status,201);
      const notionEvent=await readingEvent(second);
      assert.equal(notionEvent.title,'Action-réaction');
      assert.deepEqual(notionEvent.target,notionTarget);
      assert.notEqual(notionEvent.id,reading.id);
      // A repeated exact mark preserves the first event rather than manufacturing activity.
      const duplicate=await call('POST',listPath,{target:notionTarget});
      assert.equal(duplicate.status,200);
      assert.deepEqual(await readingEvent(duplicate),notionEvent);
      assert.equal((await call('POST',listPath,{target:{...notionTarget,sectionId:otherSection.id}})).status,404);
      const recent=await call('GET',listPath+'?limit=1');
      assert.equal(recent.headers.get('cache-control'),'no-store');
      assert.deepEqual(await events(recent),[notionEvent]);
      for(const query of ['limit=0','limit=101','limit=1&limit=2','limit=1?x','page=1']){
        assert.equal((await call('GET',listPath+'?'+query)).status,400);
      }
      restored=[notionEvent,reading];
      assert.deepEqual(await events(await call('GET',listPath)),restored);
      assert.equal((await lstat(join(root,'learning-activity'))).mode & 0o777,0o700);
      assert.equal((await lstat(join(root,'learning-activity','reading.json'))).mode & 0o777,0o600);
    });
    await useApi(root,async call=>assert.deepEqual(await events(await call('GET',listPath)),restored));
  });
});

test('independent stores share a durable bounded recent list without dropping older idempotency',async()=>{
  await tempRoot(async root=>{
    const resolve=async()=>({name:'Cours de test'});
    const a=await makeLearningActivityStore(root,resolve);
    const b=await makeLearningActivityStore(root,resolve);
    const target=(count:number)=>({kind:'course',domainId:'b5062a82-659a-4b79-b21b-d0e57e17f100',
      courseId:'102ccc74-1593-4794-a99f-'+String(count).padStart(12,'0')});
    const first=await a.record({target:target(1)});
    const writes=Array.from({length:104},(_,i)=>(i%2===0?a:b).record({target:target(i+2)}));
    await Promise.all(writes);
    assert.equal((await a.list()).length,50);
    const recent=await b.list(100);
    assert.equal(recent.length,100);
    assert(!recent.some(event=>event.id===first.event.id));
    assert.deepEqual(await b.findExact(first.event.target),first.event);
    const retry=await b.record({target:target(1)});
    assert.equal(retry.created,false);
    assert.deepEqual(retry.event,first.event);
    assert.deepEqual(await a.list(100),recent);
    assert.deepEqual(await readdir(join(root,'learning-activity')),['reading.json']);
  });
});
