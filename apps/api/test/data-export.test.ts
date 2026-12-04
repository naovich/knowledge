import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { makeDataExport } from '../src/data-export.ts';
import { makeApi } from '../src/server.ts';
import type { Workspace } from '../src/workspace.ts';

test('local export requires an explicit origin and produces only scoped JSON with a revocable opaque download',async t=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-data-export-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  let origin='';
  async function start(){
    server.listen(0,'127.0.0.1');await once(server,'listening');
    origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  }
  async function stop(){
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
  await start();t.after(stop);
  const local='http://127.0.0.1:5173',route='/api/data-export';
  const request=(method:string,path:string,body?:unknown,requestOrigin?:string)=>fetch(origin+path,{
    method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(requestOrigin?{origin:requestOrigin}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
  const result=async<T>(response:Response,status:number)=>{
    const payload=await response.json();assert.equal(response.status,status,JSON.stringify(payload));return payload as T;
  };
  const create=async(path:string,body:unknown,key:string,status=201)=>(await result<Record<string,{id:string}>>(await request('POST',path,body),status))[key]!.id;
  const manifest=await result<{included:string[];excluded:string[];ttlSeconds:number}>(await request('GET',route),200);
  assert.deepEqual(manifest.included,['workspace','library','study_notes','reading']);
  assert(manifest.excluded.includes('credentials'));
  assert.equal(manifest.ttlSeconds,600);
  assert.equal((await request('POST',route,{})).status,403);
  assert.equal((await request('POST',route,{},'https://unknown.example')).status,403);
  assert.equal((await request('POST',route,{extra:'raw data'},local)).status,400);
  const prepare=async()=>await result<{status:'ready';downloadPath:string;createdAt:string;expiresAt:string}>(await request('POST',route,{},local),201);
  const empty=await prepare();
  assert.equal(empty.status,'ready');
  assert.match(empty.downloadPath,/^\/api\/data-export\/download\/[A-Za-z0-9_-]{43}$/);
  assert(Date.parse(empty.expiresAt)-Date.parse(empty.createdAt)>=600_000);
  const manifestOnly=await result<{workspace:Workspace;library:unknown[];studyNotes:unknown[];readings:unknown[]}>(await request('GET',empty.downloadPath),200);
  assert.equal(manifestOnly.workspace.revision,0);
  assert.deepEqual([manifestOnly.library,manifestOnly.studyNotes,manifestOnly.readings],[[],[],[]]);

  await writeFile(join(root,'.env'),'API_TOKEN=PRIVATE_SERVICE_SECRET',{mode:0o600});
  await writeFile(join(root,'auth.json'),'{"token":"PRIVATE_AUTH_PAYLOAD"}',{mode:0o600});
  assert.equal((await request('PATCH','/api/workspace',{expectedRevision:0,name:'Profil fictif',language:'fr'})).status,200);
  const domain=await create('/api/domains',{name:'Physique'},'domain');
  const courses='/api/domains/'+domain+'/courses';
  const course=await create(courses,{name:'Mécanique',level:'beginner'},'course');
  const path=courses+'/'+course;
  const module=await create(path+'/structure',{kind:'module',parentId:course,name:'Forces'},'node');
  const chapter=await create(path+'/structure',{kind:'chapter',parentId:module,name:'Poussée'},'node');
  const section=await create(path+'/structure',{kind:'section',parentId:chapter,name:'Fondements'},'node');
  const notionRoute=path+'/sections/'+section+'/notions';
  const notion=await create(notionRoute,{name:'Inertie'},'notion');
  const patch=await request('PATCH',notionRoute+'/'+notion,{expectedRevision:1,
    blocks:[{kind:'paragraph',text:'Texte de cours exportable'}],
    sources:[{kind:'web',label:'PRIVATE_REFERENCE_LABEL',url:'https://example.invalid/?access_token=PRIVATE_REFERENCE_TOKEN'}]});
  assert.equal(patch.status,200,await patch.clone().text());
  const noteQuery=new URLSearchParams({kind:'notion',domainId:domain,courseId:course,sectionId:section,id:notion});
  const noteId=await create('/api/study-notes?'+noteQuery,{mode:'note',text:'Une note exportable'},'note');
  await create('/api/sources/text',{text:'PRIVATE_SOURCE_TEXT',title:'PRIVATE_SOURCE_TITLE'},'source');
  const mark=await request('POST','/api/learning-activity',{target:{kind:'notion',domainId:domain,courseId:course,sectionId:section,notionId:notion}});
  assert.equal(mark.status,201);
  const before=await readdir(root);
  const ready=await prepare();
  assert.notEqual(empty.downloadPath,ready.downloadPath);
  const head=await request('HEAD',ready.downloadPath);
  assert.equal(head.status,200);
  assert.equal(head.headers.get('cache-control'),'no-store');
  assert.equal(head.headers.get('content-disposition'),'attachment; filename="knowledge-export.json"');
  assert.equal(head.headers.get('x-content-type-options'),'nosniff');
  assert.equal(await head.text(),'');
  const download=await request('GET',ready.downloadPath);
  assert.equal(download.status,200);
  assert.match(download.headers.get('content-type')??'',/^application\/json/);
  const raw=await download.text();
  assert.equal(Buffer.byteLength(raw),Number(head.headers.get('content-length')));
  const doc=JSON.parse(raw) as {schemaVersion:number;workspace:Workspace;
    library:{kind:string;id:string;blocks?:unknown[]}[];studyNotes:{id:string;text:string}[];readings:{kind:string}[]};
  assert.equal(doc.schemaVersion,1);
  assert.equal(doc.workspace.name,'Profil fictif');
  assert.deepEqual(doc.library.map(row=>row.kind),['domain','course','module','chapter','section','notion']);
  assert.deepEqual(doc.library.at(-1)?.blocks,[{kind:'paragraph',text:'Texte de cours exportable'}]);
  assert.equal(doc.studyNotes[0]?.id,noteId);
  assert.equal(doc.studyNotes[0]?.text,'Une note exportable');
  assert.deepEqual(doc.readings.map(row=>row.kind),['reading']);
  for(const secret of ['PRIVATE_SERVICE_SECRET','PRIVATE_AUTH_PAYLOAD','PRIVATE_REFERENCE_LABEL','PRIVATE_REFERENCE_TOKEN','PRIVATE_SOURCE_TEXT','PRIVATE_SOURCE_TITLE'])
    assert(!raw.includes(secret));
  assert.deepEqual(await readdir(root),before); // No prepared archive, token or generated file written.
  assert.equal((await request('GET',ready.downloadPath,undefined,'https://unknown.example')).status,403);

  await stop();
  server=await makeApi({dataDir:root,s1Port:1,webPort:5173});await start();
  assert.equal((await result<{error:{code:string}}>(await request('GET',ready.downloadPath),410)).error.code,'DATA_EXPORT_EXPIRED');
  assert.notEqual((await prepare()).downloadPath,ready.downloadPath);
  await writeFile(join(root,'learning-activity','reading.json'),'{');
  assert.equal((await result<{error:{code:string}}>(await request('POST',route,{},local),422)).error.code,'DATA_EXPORT_FAILED');
});

test('export expires according to the clock, rejects concurrent or oversized work, and does not issue partial download',async()=>{
  let now=Date.parse('2026-12-04T05:30:00Z');
  const workspace:Workspace={name:'Profil',onboardingCompleted:false,startingLevel:null,goals:[],formats:[],pace:'flexible',
    language:'fr',detail:'balanced',feedback:'summary',initialDomainIds:[],revision:0,createdAt:null,updatedAt:null};
  let onWorkspace=async()=>{};
  const stores:Parameters<typeof makeDataExport>[0]={
    workspace:{read:async()=>{await onWorkspace();return {workspace,suggestion:{kind:'create_domain',message:''}};}},
    domains:{list:async()=>[]},courses:{list:async()=>[]},structure:{list:async()=>[]},notions:{list:async()=>[]},
    notes:{list:async()=>[]},reading:{history:async()=>({events:[],partial:false})},
  };
  const exp=makeDataExport(stores,{now:()=>now,ttlMs:1000});
  let resolve!:()=>void;
  onWorkspace=()=>new Promise<void>(done=>{resolve=done;});
  const pending=exp.prepare({});
  await assert.rejects(exp.prepare({}),{code:'DATA_EXPORT_BUSY'});
  resolve();
  const ready=await pending,token=ready.downloadPath.split('/').at(-1)!;
  assert(exp.download(token).length>0);
  now+=1001;
  assert.throws(()=>exp.download(token),{code:'DATA_EXPORT_EXPIRED'});
  onWorkspace=async()=>{};
  workspace.name='x'.repeat(8*1024*1024);
  await assert.rejects(exp.prepare({}),{code:'DATA_EXPORT_TOO_LARGE'});
});
