import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { HistoryEvent } from '../src/activity-history.ts';
import type { Source } from '../src/model.ts';
import type { StudyNote } from '../src/study-notes.ts';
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

test('activity overview combines actual import, note creation and explicit reading without revealing content or rewriting journals',async()=>{
  await tempRoot(async root=>{
    const route='/api/activity-history';
    const get=async(call:Request,query='')=>{
      const response=await call('GET',route+query);
      assert.equal(response.status,200,await response.clone().text());
      assert.equal(response.headers.get('cache-control'),'no-store');
      return await response.json() as {events:HistoryEvent[];truncated:boolean;partialKinds:string[];unavailableKinds:string[]};
    };
    let persistedIds:string[]=[];
    await useApi(root,async call=>{
      const domain=await create(call,'/api/domains',{name:'Physique'},'domain');
      const courses='/api/domains/'+domain.id+'/courses';
      const course=await create(call,courses,{name:'Mécanique',level:'beginner'},'course');
      const coursePath=courses+'/'+course.id;
      const module=await create(call,coursePath+'/structure',{kind:'module',parentId:course.id,name:'Forces'},'node');
      const chapter=await create(call,coursePath+'/structure',{kind:'chapter',parentId:module.id,name:'Poussée'},'node');
      const section=await create(call,coursePath+'/structure',{kind:'section',parentId:chapter.id,name:'Fondements'},'node');
      const notionPath=coursePath+'/sections/'+section.id+'/notions';
      const notion=await create(call,notionPath,{name:'Action-réaction'},'notion');
      assert.equal((await call('GET',notionPath+'/'+notion.id)).status,200);
      assert.equal((await call('GET',coursePath)).status,200);
      assert.deepEqual(await get(call),{events:[],truncated:false,partialKinds:[],unavailableKinds:['assessment']});
      assert.deepEqual(await readdir(join(root,'learning-activity')),[]);
      assert.deepEqual(await readdir(join(root,'study-notes')),[]);
      assert.equal((await call('GET',route,undefined,'https://other.invalid')).status,403);
      assert.equal((await call('POST',route,{kind:'assessment'})).status,404);
      for(const query of ['limit=0','limit=101','limit=2&limit=3','kind=assessment','kind=reading&kind=study_note','other=1'])
        assert.equal((await call('GET',route+'?'+query)).status,400);
      const target={kind:'notion',domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
      const recorded=await call('POST',listPath,{target});
      assert.equal(recorded.status,201);
      const reading=await readingEvent(recorded);
      const imported=await call('POST','/api/sources/text',{text:'Texte source confidentiel',title:'Support de démarrage',context:'Cours de physique'});
      assert.equal(imported.status,201);
      const {source}=await imported.json() as {source:Source};
      const notesPath='/api/study-notes',query='?'+new URLSearchParams({kind:'notion',domainId:domain.id,courseId:course.id,
        id:notion.id,sectionId:section.id});
      const noteRes=await call('POST',notesPath+query,{text:'Corps de note confidentiel',mode:'note'});
      assert.equal(noteRes.status,201);
      const {note}=await noteRes.json() as {note:StudyNote};
      assert.equal((await call('PATCH',notesPath+'/'+note.id+query,{text:'Texte corrigé privé',expectedRevision:1})).status,200);
      assert.equal((await call('POST',listPath,{target})).status,200);

      const readingPath=join(root,'learning-activity','reading.json');
      const notePath=join(root,'study-notes',(await readdir(join(root,'study-notes')))[0]!);
      const sourcePath=join(root,source.id,'metadata.json');
      const before=await Promise.all([readingPath,notePath,sourcePath].map(file=>readFile(file,'utf8')));
      const merged=await get(call);
      assert.equal(merged.truncated,false);
      assert.deepEqual(merged.partialKinds,[]);
      assert.deepEqual(merged.events.map(event=>event.kind),['study_note','source_import','reading']);
      assert.deepEqual(merged.events[0],{id:'study_note:'+note.id,kind:'study_note',noteId:note.id,mode:'note',
        occurredAt:note.createdAt,title:'Action-réaction',available:true,target:note.target});
      assert.deepEqual(merged.events[1],{id:'source_import:'+source.id,kind:'source_import',occurredAt:source.createdAt,
        title:'Support de démarrage',available:true,target:{sourceId:source.id,context:'Cours de physique'}});
      assert.deepEqual(merged.events[2],{...reading,available:true});
      const wire=JSON.stringify(merged);
      for(const privateText of ['Texte source confidentiel','Corps de note confidentiel','Texte corrigé privé'])
        assert(!wire.includes(privateText));
      assert.deepEqual(await get(call,'?kind=reading'),{...merged,events:[merged.events[2]]});
      assert.deepEqual(await get(call,'?kind=study_note'),{...merged,events:[merged.events[0]]});
      assert.deepEqual(await get(call,'?kind=source_import'),{...merged,events:[merged.events[1]]});
      assert.deepEqual(await get(call,'?limit=1'),{...merged,events:[merged.events[0]],truncated:true});
      assert.deepEqual(await Promise.all([readingPath,notePath,sourcePath].map(file=>readFile(file,'utf8'))),before);
      assert.deepEqual(await events(await call('GET',listPath)),[reading]);

      await rm(join(root,source.id,'original.txt'));
      await writeFile(join(root,'notions',domain.id+'-'+course.id+'-'+section.id+'.json'),
        JSON.stringify({schemaVersion:1,notions:[]}));
      const historic=await get(call);
      assert.deepEqual(historic.events.map(event=>event.available),[false,false,false]);
      assert.equal(historic.events[0]?.title,'Note personnelle');
      persistedIds=historic.events.map(event=>event.id);
    });
    await useApi(root,async call=>assert.deepEqual((await get(call)).events.map(event=>event.id),persistedIds));
  });
});

test('one corrupt legacy activity snapshot reports partial history instead of hiding other kinds',async()=>{
  await tempRoot(async root=>{
    await useApi(root,async call=>{
      const imported=await call('POST','/api/sources/text',{text:'Source locale intacte',title:'Import intact'});
      assert.equal(imported.status,201);
      await writeFile(join(root,'study-notes','f'.repeat(64)+'.json'),'{', {mode:0o600});
      await writeFile(join(root,'learning-activity','reading.json'),JSON.stringify({bogus:true}), {mode:0o600});
      const response=await call('GET','/api/activity-history');
      assert.equal(response.status,200);
      const result=await response.json() as {events:HistoryEvent[];partialKinds:string[]};
      assert.deepEqual(result.partialKinds,['reading','study_note']);
      assert.deepEqual(result.events.map(event=>event.title),['Import intact']);
    });
  });
});

test('revision history projects only explicit manual sessions and preserves exact self-reports, dates and active context',async()=>{
  await tempRoot(async root=>{
    const route='/api/activity-history',revisionPath=route+'?kind=revision';
    const get=async(call:Request,path=revisionPath)=>{
      const response=await call('GET',path);
      assert.equal(response.status,200,await response.clone().text());
      return await response.json() as {events:HistoryEvent[];truncated:boolean;partialKinds:string[];unavailableKinds:string[]};
    };
    let savedIds:string[]=[];
    await useApi(root,async call=>{
      const domain=await create(call,'/api/domains',{name:'Physique'},'domain');
      const course=await create(call,'/api/domains/'+domain.id+'/courses',{name:'Mécanique',level:'beginner'},'course');
      const path='/api/domains/'+domain.id+'/courses/'+course.id;
      const module=await create(call,path+'/structure',{kind:'module',parentId:course.id,name:'Forces'},'node');
      const chapter=await create(call,path+'/structure',{kind:'chapter',parentId:module.id,name:'Poussée'},'node');
      const section=await create(call,path+'/structure',{kind:'section',parentId:chapter.id,name:'Fondements'},'node');
      const notion=await create(call,path+'/sections/'+section.id+'/notions',{name:'Inertie'},'notion');
      const target={domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
      const review='/api/study-reviews';
      const plan=await create(call,review,{target,dueDate:'2027-01-02',reason:'objectif'},'plan');
      const stored=join(root,'study-reviews','plans.json');
      const planned=await readFile(stored,'utf8');
      assert.equal((await call('GET',review)).status,200);
      assert.deepEqual(await get(call),{events:[],truncated:false,partialKinds:[],unavailableKinds:['assessment']});
      assert.equal(await readFile(stored,'utf8'),planned);
      const sessionPath=review+'/'+plan.id+'/session';
      const first=await call('POST',sessionPath,{expectedRevision:1,assessment:'again',nextDueDate:'2027-01-04'});
      assert.equal(first.status,200,await first.clone().text());
      const second=await call('POST',sessionPath,{expectedRevision:2,assessment:'recalled',nextDueDate:'2027-01-10'});
      assert.equal(second.status,200,await second.clone().text());
      const {plan:current}=await second.json() as {plan:{sessions:{id:string;occurredAt:string;assessment:'again'|'recalled';nextDueDate:string}[]}};
      assert.equal((await call('POST',sessionPath,{expectedRevision:1,assessment:'again',nextDueDate:'2027-01-05'})).status,409);
      const finished=await readFile(stored,'utf8');
      const filtered=await get(call);
      const expected=current.sessions.map(session=>({id:'revision:'+session.id,kind:'revision',title:'Inertie',available:true,
        target:{kind:'notion',...target},sessionId:session.id,planId:plan.id,occurredAt:session.occurredAt,
        assessment:session.assessment,nextDueDate:session.nextDueDate})).sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)||b.id.localeCompare(a.id));
      assert.deepEqual(filtered.events,expected);
      assert.deepEqual(filtered.unavailableKinds,['assessment']);
      assert.deepEqual(await get(call,revisionPath+'&limit=1'),{...filtered,events:[expected[0]],truncated:true});
      const reading=await call('POST',listPath,{target:{kind:'notion',...target}});
      assert.equal(reading.status,201);
      assert.deepEqual(new Set((await get(call,route)).events.map(event=>event.kind)),new Set(['reading','revision']));
      assert.equal(await readFile(stored,'utf8'),finished);
      assert.equal((await call('GET',route+'?kind=assessment')).status,400);
      await writeFile(join(root,'notions',domain.id+'-'+course.id+'-'+section.id+'.json'),JSON.stringify({schemaVersion:1,notions:[]}));
      const old=await get(call);
      assert.deepEqual(old.events,expected.map(event=>({...event,available:false})));
      assert.deepEqual(old.partialKinds,[]);
      savedIds=old.events.map(event=>event.id);
    });
    await useApi(root,async call=>{
      assert.deepEqual((await get(call)).events.map(event=>event.id),savedIds);
      await writeFile(join(root,'study-reviews','plans.json'),'{');
      const partial=await get(call,route);
      assert.deepEqual(partial.partialKinds,['revision']);
      assert.deepEqual(partial.events.map(event=>event.kind),['reading']);
    });
  });
});
