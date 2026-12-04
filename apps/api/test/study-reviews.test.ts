import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {makeApi} from '../src/server.ts';
import {makeStudyReviewStore} from '../src/study-reviews.ts';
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
  const call=async(path:string,want:number,body?:unknown)=>{
    const res=await fetch(base+path,{signal:AbortSignal.timeout(6000),
      ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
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
    await call(endpoint+'/'+plan.id+'/session',400,{expectedRevision:1,assessment:'mastered',nextDueDate:'2028-03-01'});
    await call(endpoint+'/'+plan.id+'/session',200,{expectedRevision:1,assessment:'recalled',nextDueDate:'2028-03-01'});
    await call(endpoint+'/'+plan.id+'/session',409,{expectedRevision:1,assessment:'again',nextDueDate:'2028-03-04'});
    assert.deepEqual(await call(notions+'/'+notion.id,200),{notion});
    assert.deepEqual(await call(endpoint,200),await call(endpoint,200));
  } finally {
    api.closeAllConnections();
    await new Promise<void>(resolve=>api.close(()=>resolve()));
    await rm(dataDir,{recursive:true,force:true});
  }
});
