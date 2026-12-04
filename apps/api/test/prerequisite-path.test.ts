import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import test from 'node:test';

import {ApiError} from '../src/model.ts';
import type {NotionRef} from '../src/notion-links.ts';
import {buildPrerequisitePath} from '../src/prerequisite-path.ts';
import {makeApi} from '../src/server.ts';

test('prerequisite path uses only incoming explicit prerequisites, deduplicates common ancestors and hides incomplete ordering',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-prerequisite-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const api=await makeApi({dataDir,s1Port:1,webPort:5173});
  api.listen(0,'127.0.0.1');await once(api,'listening');
  t.after(()=>new Promise<void>(resolve=>api.close(()=>resolve())));
  const origin='http://127.0.0.1:'+(api.address() as AddressInfo).port;
  const request=(method:string,path:string,body?:unknown)=>fetch(origin+path,{
    method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  async function response<T>(res:Response,status:number){
    const value=await res.json();assert.equal(res.status,status,JSON.stringify(value));return value as T;
  }
  async function create(path:string,input:unknown,key:string){
    return (await response<Record<string,{id:string}>>(await request('POST',path,input),201))[key]!.id;
  }
  async function notion(context:string,name:string){
    const domainId=await create('/api/domains',{name:context},'domain');
    const courses='/api/domains/'+domainId+'/courses';
    const courseId=await create(courses,{name:'Cours '+context,level:'beginner'},'course');
    const course=courses+'/'+courseId,structure=course+'/structure';
    const moduleId=await create(structure,{kind:'module',parentId:courseId,name:'Module'},'node');
    const chapterId=await create(structure,{kind:'chapter',parentId:moduleId,name:'Chapitre'},'node');
    const sectionId=await create(structure,{kind:'section',parentId:chapterId,name:'Section '+context},'node');
    const notionId=await create(course+'/sections/'+sectionId+'/notions',{name},'notion');
    return {domainId,courseId,sectionId,notionId};
  }
  const route='/api/prerequisite-path';
  const empty={state:'empty',steps:[],mastery:'unknown'};
  const a=await notion('Analyse','Base'),b=await notion('Algèbre','Intermédiaire'),c=await notion('Géométrie','Intermédiaire'),
    goal=await notion('Physique','Cible'), unrelated=await notion('Général','Sans prérequis');
  const get=(value:NotionRef)=>request('GET',route+'?'+new URLSearchParams(value));
  const typed=(v:NotionRef)=>'/api/domains/'+v.domainId+'/courses/'+v.courseId+'/sections/'+v.sectionId+
    '/notions/'+v.notionId+'/typed-relations';
  async function connect(from:NotionRef,to:NotionRef,type='prerequisite'){
    await response(await request('POST',typed(from),{target:to,type,rationale:'Ne pas inclure ce texte.'}),201);
  }
  assert.deepEqual(await response(await get(goal),200),empty);
  await connect(a,b);await connect(a,c);await connect(b,goal);await connect(c,goal);
  await connect(goal,unrelated,'dependency');
  await connect(unrelated,goal,'source');
  assert.deepEqual(await response(await get(unrelated),200),empty);
  const snapshot=join(dataDir,'typed-notion-relations','relations.json');
  const before=await readFile(snapshot,'utf8');
  const payload=await response<Awaited<ReturnType<typeof buildPrerequisitePath>>>(await get(goal),200);
  assert.equal(payload.state,'ready');
  assert.equal(payload.mastery,'unknown');
  assert.equal(payload.steps.length,4);
  assert.equal(payload.steps[0]?.notionId,a.notionId);
  assert.equal(payload.steps.at(-1)?.notionId,goal.notionId);
  assert.deepEqual(new Set(payload.steps.slice(1,3).map(row=>row.notionId)),new Set([b.notionId,c.notionId]));
  assert.deepEqual(payload.steps.at(-1),{...goal,name:'Cible',domainName:'Physique',courseName:'Cours Physique',sectionName:'Section Physique'});
  assert(!JSON.stringify(payload).includes('Ne pas inclure'));
  assert.deepEqual(await response(await get(goal),200),payload);
  assert.equal(await readFile(snapshot,'utf8'),before);
  assert.equal((await get({...goal,courseId:b.courseId})).status,404);
  assert.equal((await request('GET',route+'?'+new URLSearchParams(goal)+'&notionId='+goal.notionId)).status,400);
  assert.equal((await request('POST',route+'?'+new URLSearchParams(goal),{})).status,404);

  await writeFile(join(dataDir,'notions',b.domainId+'-'+b.courseId+'-'+b.sectionId+'.json'),JSON.stringify({schemaVersion:1,notions:[]}));
  assert.deepEqual(await response(await get(goal),200),{state:'limited',steps:[],mastery:'unknown'});
  assert.equal(await readFile(snapshot,'utf8'),before);
  await writeFile(snapshot,'{');
  assert.deepEqual(await response(await get(goal),200),{state:'limited',steps:[],mastery:'unknown'});
});

test('directed cycle and traversal limits never return a misleading partial learning order',async()=>{
  const uid=(n:number)=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
  const ref=(n:number)=>({domainId:uid(1),courseId:uid(2),sectionId:uid(3),notionId:uid(n+4)});
  const edge=(from:number,to:number)=>({id:uid(1_000+from),from:ref(from),to:ref(to),type:'prerequisite' as const,rationale:''});
  let records=[edge(1,0),edge(2,1),edge(1,2),edge(88,89)];
  const visited:string[]=[];
  const stores={
    relations:{graphRecords:async()=>records},
    notions:{resolve:async(value:NotionRef)=>{
      visited.push(value.notionId);
      if(value.notionId===ref(88).notionId)throw new ApiError(404,'NOTION_NOT_FOUND','Archived');
      return {...value,name:'Node',title:'Node',domainName:'Domain',courseName:'Course',sectionName:'Section',
        moduleName:'Module',chapterName:'Chapter',sources:[]};
    }},
  };
  assert.deepEqual(await buildPrerequisitePath(ref(0),stores),{state:'cycle',steps:[],mastery:'unknown'});
  assert.deepEqual(visited,[ref(0).notionId,ref(1).notionId,ref(2).notionId]);
  records=Array.from({length:100},(_,i)=>edge(i+1,i));
  assert.deepEqual(await buildPrerequisitePath(ref(0),stores),{state:'limited',steps:[],mastery:'unknown'});
  records=Array.from({length:90},(_,i)=>edge(i+1,0));
  assert.deepEqual(await buildPrerequisitePath(ref(0),stores),{state:'limited',steps:[],mastery:'unknown'});
  const dense=[];
  for(let i=1;i<=29;i++)for(let prior=i+1;prior<=30;prior++)dense.push(edge(prior,i));
  records=[edge(1,0),...dense];
  assert.deepEqual(await buildPrerequisitePath(ref(0),stores),{state:'limited',steps:[],mastery:'unknown'});
});
