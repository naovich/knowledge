import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeDashboard } from '../src/dashboard.ts';
import type { ReadingEvent, ReadingTarget } from '../src/learning-activity.ts';
import { ApiError } from '../src/model.ts';
import { makeApi } from '../src/server.ts';
import { makeWorkspaceStore } from '../src/workspace.ts';

type Dashboard = Awaited<ReturnType<ReturnType<typeof makeDashboard>>>;

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root=await mkdtemp(join(tmpdir(),'knowledge-dashboard-test-'));
  try { await fn(root); }
  finally { await rm(root,{force:true,recursive:true}); }
}

test('the real dashboard reflects workspace changes and explicit reading without inventing progression',async()=>{
  await tempRoot(async root=>{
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
      const get=async()=>{
        const response=await call('GET','/api/dashboard');
        assert.equal(response.status,200);
        assert.equal(response.headers.get('cache-control'),'no-store');
        return await response.json() as Dashboard;
      };
      const initial=await get();
      assert.equal(initial.workspace.revision,0);
      assert.equal(initial.suggestion.kind,'create_domain');
      assert.deepEqual(initial.recentCourses,[]);
      assert.equal(initial.readingEmptyState?.action,'create_domain');
      for(const row of Object.values(initial.availability)){
        assert.equal(row.status,'unavailable');
        assert(row.message.length>0);
        assert.deepEqual(Object.keys(row).sort(),['message','status']);
      }
      assert.equal((await call('GET','/api/dashboard',undefined,'https://example.test')).status,403);
      assert.equal((await call('POST','/api/dashboard',{})).status,404);
      assert.deepEqual(await readdir(join(root,'workspace')),[]);
      assert.deepEqual(await readdir(join(root,'learning-activity')),[]);

      const domain=await create('/api/domains',{name:'Physique'},'domain');
      const collection='/api/domains/'+domain.id+'/courses';
      const course=await create(collection,{name:'Mécanique',level:'beginner'},'course');
      const second=await create(collection,{name:'Optique',level:'advanced'},'course');
      assert.equal((await get()).suggestion.kind,'select_domain');
      assert.equal((await call('PATCH','/api/workspace',{expectedRevision:0,name:'Mon laboratoire',startingLevel:'beginner',
        goals:['exam'],formats:['text'],initialDomainIds:[domain.id]})).status,200);

      const firstPath=collection+'/'+course.id;
      const module=await create(firstPath+'/structure',{kind:'module',parentId:course.id,name:'Forces'},'node');
      const chapter=await create(firstPath+'/structure',{kind:'chapter',parentId:module.id,name:'Poussée'},'node');
      const section=await create(firstPath+'/structure',{kind:'section',parentId:chapter.id,name:'Fondements'},'node');
      const collectionOfNotions=firstPath+'/sections/'+section.id+'/notions';
      const notion=await create(collectionOfNotions,{name:'Action-réaction'},'notion');
      assert.equal((await call('GET',collectionOfNotions+'/'+notion.id)).status,200);
      const beforeReading=await get();
      assert.deepEqual(beforeReading.recentCourses,[]);
      assert.equal(beforeReading.readingEmptyState?.action,'open_library');

      const mark=async(target: ReadingTarget)=>{
        const response=await call('POST','/api/learning-activity',{target});
        assert.equal(response.status,201);
        return (await response.json() as {event:ReadingEvent}).event;
      };
      await mark({kind:'course',domainId:domain.id,courseId:course.id});
      const secondMark=await mark({kind:'course',domainId:domain.id,courseId:second.id});
      const last=await mark({kind:'notion',domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id});

      // Course label comes from the current library; recent chronology remains from the explicit marks only.
      assert.equal((await call('PATCH',firstPath,{name:'Mécanique appliquée',expectedRevision:1})).status,200);
      const state=await get();
      assert.equal(state.workspace.name,'Mon laboratoire');
      assert.equal(state.readingEmptyState,null);
      assert.match(state.suggestion.message,/examen/);
      assert.deepEqual(state.recentCourses,[
        {domainId:domain.id,courseId:course.id,name:'Mécanique appliquée',lastReadAt:last.occurredAt,lastReadTarget:last.target},
        {domainId:domain.id,courseId:second.id,name:'Optique',lastReadAt:secondMark.occurredAt,lastReadTarget:secondMark.target},
      ]);
      assert.equal((await call('PATCH','/api/workspace',{expectedRevision:1,goals:['maintenance']})).status,200);
      const changed=await get();
      assert.match(changed.suggestion.message,/de mémoire/);
      assert.deepEqual(changed.recentCourses,state.recentCourses);
      const history=await call('GET','/api/learning-activity');
      assert.equal((await history.json() as {events:unknown[]}).events.length,3);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    }
  });
});

test('dashboard considers at most 5 distinct live courses and skips stale deep links',async()=>{
  await tempRoot(async root=>{
    const workspace=await makeWorkspaceStore(root,async()=>[]);
    const mark=(courseId:string,notionId?:string):ReadingEvent=>{
      const target:ReadingTarget=notionId?{kind:'notion',domainId:'d',courseId,sectionId:'s',notionId}:{kind:'course',domainId:'d',courseId};
      return {id:notionId??courseId,kind:'reading',target,title:'Historique',occurredAt:'2026-12-04T00:00:00.000Z'};
    };
    const recent=[mark('missing'),mark('A','missing'),mark('B'),mark('A'),mark('C'),mark('D'),mark('E'),mark('F')];
    const api=makeDashboard({
      workspace,
      activity:{async list(limit){assert.equal(limit,100);return recent;}},
      courseName:async(_,id)=>{
        if(id==='missing')throw new ApiError(404,'COURSE_NOT_FOUND','Absent');
        return 'Cours '+id;
      },
      assertNotion:async()=>{throw new ApiError(404,'NOTION_NOT_FOUND','Absente');},
    });
    const data=await api();
    assert.deepEqual(data.recentCourses.map(c=>c.courseId),['B','A','C','D','E']);
    assert.equal(data.recentCourses[1]?.lastReadTarget.kind,'course');
  });
});
