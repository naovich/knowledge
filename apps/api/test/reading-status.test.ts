import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ReadingEvent, ReadingTarget } from '../src/learning-activity.ts';
import type { ReadingStatus } from '../src/reading-status.ts';
import { makeApi } from '../src/server.ts';

test('scoped reading status is independent of competence and uses the current target level',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-reading-status-test-'));
  const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const call=(method:string,path:string,data?:unknown,origin?:string)=>fetch(base+path,{
      method,headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(origin?{origin}:{})},
      ...(data===undefined?{}:{body:JSON.stringify(data)}),
    });
    const create=async <T extends string>(path:string,body:unknown,field:T)=>{
      const response=await call('POST',path,body);
      assert.equal(response.status,201);
      return (await response.json() as {[key in T]: {id:string;name:string}})[field];
    };
    const get=async(path:string)=>{
      const response=await call('GET',path);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'no-store');
      return (await response.json() as {status:ReadingStatus}).status;
    };
    const mark=async(target: ReadingTarget)=>{
      const response=await call('POST','/api/learning-activity',{target});
      assert.equal(response.status,201);
      return (await response.json() as {event:ReadingEvent}).event;
    };

    const domain=await create('/api/domains',{name:'Sciences'},'domain');
    const otherDomain=await create('/api/domains',{name:'Autre domaine'},'domain');
    const collection='/api/domains/'+domain.id+'/courses';
    const course=await create(collection,{name:'Mécanique',level:'beginner'},'course');
    const path=collection+'/'+course.id;
    const module=await create(path+'/structure',{kind:'module',parentId:course.id,name:'Forces'},'node');
    const chapter=await create(path+'/structure',{kind:'chapter',parentId:module.id,name:'Vitesses'},'node');
    const section=await create(path+'/structure',{kind:'section',parentId:chapter.id,name:'Vecteurs'},'node');
    const otherSection=await create(path+'/structure',{kind:'section',parentId:chapter.id,name:'Homonyme'},'node');
    const notionCollection=path+'/sections/'+section.id+'/notions';
    const notion=await create(notionCollection,{name:'Vecteur vitesse'},'notion');
    const sibling=await create(notionCollection,{name:'Vecteur position'},'notion');
    const notionPath=notionCollection+'/'+notion.id;
    const endpoint=notionPath+'/reading-status';
    const courseEndpoint=path+'/reading-status';
    const context={domainId:domain.id,courseId:course.id};
    const notionTarget:ReadingTarget={kind:'notion',...context,sectionId:section.id,notionId:notion.id};
    const courseTarget:ReadingTarget={kind:'course',...context};
    const emptyReading={state:'not_marked',event:null};
    const unassessed={understood:'not_assessed',applied:'not_assessed',mastered:'not_assessed'};

    const untouched=await get(endpoint);
    assert.deepEqual(untouched,{
      target:notionTarget,course:{id:course.id,domainId:domain.id,name:'Mécanique',level:'beginner'},
      reading:emptyReading,...unassessed,
    });
    assert.deepEqual((await get(courseEndpoint)).reading,emptyReading);
    assert.deepEqual(await readdir(join(root,'learning-activity')),[]);
    assert.equal((await call('GET',endpoint,undefined,'https://example.test')).status,403);
    assert.equal((await call('POST',endpoint,{})).status,404);

    const recorded=await mark(notionTarget);
    assert.deepEqual((await get(endpoint)).reading,{state:'read',event:recorded});
    assert.deepEqual((await get(courseEndpoint)).reading,emptyReading);
    const courseEvent=await mark(courseTarget);
    assert.deepEqual((await get(courseEndpoint)).reading,{state:'read',event:courseEvent});
    assert.deepEqual((await get(notionCollection+'/'+sibling.id+'/reading-status')).reading,emptyReading);
    assert.equal((await call('GET',endpoint.replace(section.id,otherSection.id))).status,404);
    assert.equal((await call('GET',endpoint.replace(domain.id,otherDomain.id))).status,404);

    assert.equal((await call('PATCH',path,{expectedRevision:1,name:'Mécanique avancée',level:'expert'})).status,200);
    assert.equal((await call('PATCH',notionPath,{expectedRevision:1,name:'Vitesse vectorielle'})).status,200);
    const edited=await get(endpoint);
    assert.deepEqual(edited.course,{id:course.id,domainId:domain.id,name:'Mécanique avancée',level:'expert'});
    assert.deepEqual(edited.reading,{state:'read',event:recorded});
    assert.equal(edited.reading.state==='read'?edited.reading.event.title:'','Vecteur vitesse');
    assert.deepEqual({understood:edited.understood,applied:edited.applied,mastered:edited.mastered},unassessed);
    const list=await call('GET','/api/learning-activity');
    assert.equal((await list.json() as {events:unknown[]}).events.length,2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await rm(root,{force:true,recursive:true});
  }
});
