import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {makeApi} from '../src/server.ts';
import {makeStudyReviewStore,type ReviewSession} from '../src/study-reviews.ts';
import {ApiError} from '../src/model.ts';

const dir=()=>mkdtemp(join(tmpdir(),'knowledge-agenda-'));
const endpoint='/api/study-reviews';
const domainId='10000000-0000-0000-0000-000000000001',courseId='20000000-0000-0000-0000-000000000001';
const sectionId='30000000-0000-0000-0000-000000000001',notionId='40000000-0000-0000-0000-000000000001';
const sample={domainId,courseId,sectionId,notionId};
const names={domainName:'Sujet',courseName:'Cours',sectionName:'Section',notionName:'Notion'};
const newPlan=(target=sample)=>({target,dueDate:'2028-02-29',reason:'objectif'});

test('persists explicit agenda and session dates; fails closed on stale changes or removed notions',async()=>{
  const data=await dir();
  let active=true;
  const resolve=async()=>{if(!active)throw new ApiError(404,'NOTION_NOT_FOUND','Notion retirée.');return names;};
  try {
    let store=await makeStudyReviewStore(data,resolve);
    assert.deepEqual(await store.list(),[]);
    await assert.rejects(store.create({...newPlan(),dueDate:'2027-02-29'}),{status:400});
    await assert.rejects(store.create({...newPlan(),reason:'inferred_mastery'}),{status:400});
    const competing=await Promise.allSettled([store.create(newPlan()),store.create(newPlan())]);
    assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
    const [plan]=await store.list();
    assert(plan);
    assert.equal(plan.dueDate,'2028-02-29');
    assert.equal(plan.revision,1);
    assert.equal(plan.available,true);
    assert.equal((await stat(join(data,'study-reviews','plans.json'))).mode&0o777,0o600);
    const step={expectedRevision:1,assessment:'again',nextDueDate:'2028-03-01'};
    const sessions=await Promise.allSettled([store.complete(plan.id,step),store.complete(plan.id,step)]);
    assert.equal(sessions.filter(x=>x.status==='fulfilled').length,1);
    const completed=sessions.find(x=>x.status==='fulfilled');
    assert(completed);
    assert.equal(completed.value.dueDate,'2028-03-01');
    assert.equal(completed.value.revision,2);
    assert.equal(completed.value.sessions.length,1);
    assert.equal(completed.value.sessions[0]?.assessment,'again');
    const before=(await store.list())[0];
    assert(before);
    assert(!('score' in before));
    store=await makeStudyReviewStore(data,resolve);
    assert.deepEqual((await store.list())[0],before);
    active=false;
    assert.deepEqual((await store.list())[0],{...before,available:false});
    await assert.rejects(store.complete(plan.id,{...step,expectedRevision:2}),{status:409,code:'STUDY_NOTION_NOT_FOUND'});
    assert.deepEqual((await store.list())[0],{...before,available:false});
  } finally {await rm(data,{recursive:true,force:true});}
});

test('validates actual notion scope in the local HTTP route and stays read-only on GET',async()=>{
  const dataDir=await dir();
  const api=await makeApi({dataDir,s1Port:1,webPort:5173});
  api.listen(0,'127.0.0.1');
  await once(api,'listening');
  const base='http://127.0.0.1:'+(api.address() as AddressInfo).port;
  const call=async(path:string,want:number,body?:unknown,method='POST')=>{
    const res=await fetch(base+path,{signal:AbortSignal.timeout(6000),
      ...(body===undefined?{}:{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
    const parsed:unknown=await res.json();
    assert.equal(res.status,want,JSON.stringify(parsed));
    return parsed;
  };
  try {
    const {domain}=await call('/api/domains',201,{name:'Domaine synthèse'}) as {domain:{id:string}};
    const courses='/api/domains/'+domain.id+'/courses';
    const {course}=await call(courses,201,{name:'Cours synthèse',level:'beginner'}) as {course:{id:string}};
    const structure=courses+'/'+course.id+'/structure';
    const node=async(kind:string,parentId:string)=>(await call(structure,201,{kind,parentId,name:'Exemple '+kind}) as {node:{id:string}}).node;
    const module=await node('module',course.id), chapter=await node('chapter',module.id), section=await node('section',chapter.id);
    const notions=courses+'/'+course.id+'/sections/'+section.id+'/notions';
    const {notion}=await call(notions,201,{name:'Notion réelle de test'}) as {notion:{id:string;name:string}};
    const current={domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
    assert.deepEqual(await call(endpoint,200),{plans:[]});
    await call(endpoint,404,newPlan({...current,sectionId:sample.sectionId}));
    await call(endpoint,400,{...newPlan(current),untrusted:'texte'});
    const {plan}=await call(endpoint,201,newPlan(current)) as {plan:{id:string;revision:number;notionName:string;sessions:unknown[]}};
    assert.equal(plan.notionName,notion.name);
    await call(endpoint,409,newPlan(current));
    const session=endpoint+'/'+plan.id+'/session';
    const fields={expectedRevision:1,assessment:'recalled',nextDueDate:'2028-03-01'};
    await call(session,400,{...fields,assessment:'mastered'});
    for(const responseNote of ['漢'.repeat(1501),'Avant\u0085Après','bad\ud800',null,42]){
      const failure=await call(session,400,{...fields,responseNote}) as {error:{code:string}};
      assert.equal(failure.error.code,'INVALID_STUDY_REVIEW');
    }
    const before=await call('/api/activity-history?kind=revision',200) as {events:unknown[]};
    assert.deepEqual(before.events,[]);
    const responseNote='漢'.repeat(1500);
    const completed=await call(session,200,{...fields,responseNote}) as {plan:{sessions:ReviewSession[]}};
    assert.equal(completed.plan.sessions[0]?.responseNote,responseNote);
    await call(endpoint+'/'+plan.id+'/session',409,{expectedRevision:1,assessment:'again',nextDueDate:'2028-03-04'});
    const updated=await call(endpoint+'/'+plan.id,200,{expectedRevision:2,dueDate:'2028-03-03'},'PATCH') as
      {plan:{dueDate:string;sessions:{nextDueDate:string}[];adjustments:unknown[]}};
    assert.equal(updated.plan.dueDate,'2028-03-03');
    assert.equal(updated.plan.sessions.length,1);
    assert.equal(updated.plan.sessions[0]?.nextDueDate,'2028-03-01');
    assert.equal(updated.plan.adjustments.length,1);
    const persisted=await call(endpoint,200) as {plans:{sessions:ReviewSession[]}[]};
    assert.equal(persisted.plans[0]?.sessions[0]?.responseNote,responseNote);
    const history=await call('/api/activity-history?kind=revision',200) as {events:{sessionId:string;responseNote?:string}[]};
    assert.equal(history.events.length,1);
    assert.equal(history.events[0]?.sessionId,completed.plan.sessions[0]?.id);
    assert.equal(history.events[0]?.responseNote,undefined);
    assert(!JSON.stringify(await call('/api/dashboard',200)).includes(responseNote));
    await call(endpoint+'/'+plan.id,409,{expectedRevision:2,dueDate:'2028-03-04'},'PATCH');
    await call(endpoint+'/'+plan.id,404,{expectedRevision:3,dueDate:'2028-03-04'});

    assert.deepEqual(await call(notions+'/'+notion.id,200),{notion});
    assert.deepEqual(await call(endpoint,200),await call(endpoint,200));
  } finally {
    api.closeAllConnections();
    await new Promise<void>(resolve=>api.close(()=>resolve()));
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('postponement preserves prior calendar evidence, migrates v1 only on change and serializes stale edits',async()=>{
  const data=await dir();
  let active=true;
  const resolve=async()=>{if(!active)throw new ApiError(404,'NOTION_NOT_FOUND','Notion retirée.');return names;};
  try {
    const folder=join(data,'study-reviews');
    await mkdir(folder,{mode:0o700});
    const snapshot=join(folder,'plans.json');
    const historical={id:'51000000-0000-0000-0000-000000000001',occurredAt:'2028-02-29T11:00:00.000Z',
      assessment:'again',nextDueDate:'2028-03-01'};
    const v1={...names,id:'50000000-0000-0000-0000-000000000001',target:sample,dueDate:'2028-03-01',
      reason:'objectif',revision:2,createdAt:'2028-02-29T09:00:00.000Z',sessions:[historical]};
    const original=JSON.stringify({schemaVersion:1,plans:[v1]});
    await writeFile(snapshot,original,{mode:0o600});

    const a=await makeStudyReviewStore(data,resolve);
    const b=await makeStudyReviewStore(data,resolve);
    const [existing]=await a.list();
    assert.deepEqual(existing,{...v1,available:true,adjustments:[]});
    assert.equal(await readFile(snapshot,'utf8'),original);
    assert.deepEqual(await a.postpone(v1.id,{expectedRevision:2,dueDate:v1.dueDate}),existing);
    assert.equal(await readFile(snapshot,'utf8'),original);
    await assert.rejects(a.postpone(v1.id,{expectedRevision:2,dueDate:'2028-02-30'}),{status:400,code:'INVALID_STUDY_REVIEW'});
    await assert.rejects(b.postpone(v1.id,{expectedRevision:2,dueDate:'2028-02-29'}),{status:400,code:'INVALID_STUDY_REVIEW'});
    await assert.rejects(a.postpone(v1.id,{expectedRevision:2,dueDate:'2028-03-05',assessment:'recalled'}),
      {status:400,code:'INVALID_STUDY_REVIEW'});
    assert.equal(await readFile(snapshot,'utf8'),original);

    const updates=await Promise.allSettled([
      a.postpone(v1.id,{expectedRevision:2,dueDate:'2028-03-03'}),
      b.postpone(v1.id,{expectedRevision:2,dueDate:'2028-03-05'}),
    ]);
    const applied=updates.find(result=>result.status==='fulfilled');
    const stale=updates.find(result=>result.status==='rejected');
    assert(applied&&stale);
    assert.equal((stale.reason as ApiError).code,'STALE_STUDY_REVIEW');
    const revised=applied.value;
    assert.equal(revised.revision,3);
    assert.equal(revised.adjustments.length,1);
    assert.deepEqual(revised.sessions,[historical]);
    assert.match(revised.adjustments[0]?.occurredAt??'',/^\d{4}-\d{2}-\d{2}T/);
    assert.equal(revised.adjustments[0]?.previousDueDate,v1.dueDate);
    assert.equal(revised.adjustments[0]?.dueDate,revised.dueDate);
    assert.equal(revised.adjustments[0]?.atRevision,3);
    assert.deepEqual((await b.list())[0],revised);
    assert.equal((JSON.parse(await readFile(snapshot,'utf8')) as {schemaVersion:number}).schemaVersion,2);
    assert(!('score' in revised));

    const complete=await a.complete(v1.id,{expectedRevision:3,assessment:'recalled',nextDueDate:'2028-03-09'});
    assert.equal(complete.revision,4);
    assert.deepEqual(complete.adjustments,revised.adjustments);
    assert.equal(complete.sessions.length,2);
    const second=await a.postpone(v1.id,{expectedRevision:4,dueDate:'2028-03-11'});
    assert.equal(second.adjustments[1]?.previousDueDate,'2028-03-09');
    assert.equal(second.revision,5);
    assert.deepEqual(second.sessions,complete.sessions);
    assert.deepEqual((await (await makeStudyReviewStore(data,resolve)).list())[0],second);
    active=false;
    await assert.rejects(b.postpone(v1.id,{expectedRevision:5,dueDate:'2028-03-13'}),{status:409,code:'STUDY_NOTION_NOT_FOUND'});
  } finally {await rm(data,{recursive:true,force:true});}
});

test('private response notes trim canonical text, omit blank notes and reject malformed stored values',async()=>{
  const data=await dir();
  const resolve=async()=>names;
  try {
    let store=await makeStudyReviewStore(data,resolve);
    const plan=await store.create(newPlan());
    const first=await store.complete(plan.id,{expectedRevision:1,assessment:'again',nextDueDate:'2028-03-01',
      responseNote:' \t  Souvenir 🌱\nDétail\t utile\r\n '});
    const body='Souvenir 🌱\nDétail\t utile';
    assert.equal(first.sessions[0]?.responseNote,body);
    const second=await store.complete(plan.id,{expectedRevision:2,assessment:'recalled',nextDueDate:'2028-03-03',responseNote:'\r\n\t   '});
    assert.equal(Object.hasOwn(second.sessions[1]!,'responseNote'),false);
    store=await makeStudyReviewStore(data,resolve);
    assert.deepEqual((await store.list())[0]?.sessions,second.sessions);
    assert(!JSON.stringify(await store.history(10)).includes('Souvenir'));
    assert.equal((await store.history(10)).events.length,2);
    const path=join(data,'study-reviews','plans.json');
    const corrupted=JSON.parse(await readFile(path,'utf8'));
    corrupted.plans[0].sessions[0].responseNote=' Untrimmed';
    await writeFile(path,JSON.stringify(corrupted));
    await assert.rejects(store.list(),{code:'STUDY_REVIEWS_UNREADABLE'});
  } finally {await rm(data,{recursive:true,force:true});}
});
