import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import test from 'node:test';

import type {CriticalAnnotation} from '../src/critical-annotations.ts';
import {makeApi} from '../src/server.ts';

test('manually creates and changes the status of annotations in one live notion without rewriting content',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-critical-annotation-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  let api=await makeApi({dataDir,s1Port:1,webPort:5173});
  let origin='';
  async function start(){
    api.listen(0,'127.0.0.1');await once(api,'listening');
    origin='http://127.0.0.1:'+(api.address() as AddressInfo).port;
  }
  async function stop(){
    if(api.listening)await new Promise<void>(resolve=>api.close(()=>resolve()));
  }
  await start();t.after(stop);
  const request=(method:string,path:string,body?:unknown,requestOrigin?:string)=>fetch(origin+path,{
    method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(requestOrigin?{origin:requestOrigin}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
  async function result<T>(response:Response,status:number){
    const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value as T;
  }
  async function create(path:string,input:unknown,key:string){
    return (await result<Record<string,{id:string}>>(await request('POST',path,input),201))[key]!.id;
  }
  const route='/api/critical-annotations';
  const empty=await request('GET',route);
  assert.equal((await result<{error:{code:string}}>(empty,400)).error.code,'INVALID_CRITICAL_ANNOTATION_SCOPE');
  const domainId=await create('/api/domains',{name:'Musique'},'domain');
  const courseCollection='/api/domains/'+domainId+'/courses';
  const courseId=await create(courseCollection,{name:'Harmonie',level:'beginner'},'course');
  const course=courseCollection+'/'+courseId;
  const structure=course+'/structure';
  const moduleId=await create(structure,{kind:'module',parentId:courseId,name:'Tonalités'},'node');
  const chapterId=await create(structure,{kind:'chapter',parentId:moduleId,name:'Accords'},'node');
  const sectionId=await create(structure,{kind:'section',parentId:chapterId,name:'Fondements'},'node');
  const notionRoute=course+'/sections/'+sectionId+'/notions';
  const notionId=await create(notionRoute,{name:'Tons voisins'},'notion');
  const sibling=await create(notionRoute,{name:'Tons éloignés'},'notion');
  const query=(target=notionId,section=sectionId)=>'?'+new URLSearchParams({domainId,courseId,sectionId:section,notionId:target});
  const listPath=route+query();
  const contentPath=notionRoute+'/'+notionId;
  const original=await (await request('GET',contentPath)).text();
  const annotations=join(dataDir,'critical-annotations');
  const get=async(path=listPath)=>(await result<{annotations:CriticalAnnotation[]}>(await request('GET',path),200)).annotations;
  assert.deepEqual(await get(),[]);
  assert.deepEqual(await readdir(annotations),[]);
  assert.equal((await request('GET',listPath+'&novel=field')).status,400);
  assert.equal((await request('GET',listPath+'&domainId='+domainId)).status,400);
  assert.equal((await request('GET',route+query(notionId,moduleId))).status,404);
  assert.equal((await request('POST',listPath,{type:'nuance',justification:'Valide'},'https://unknown.example')).status,403);
  for(const payload of [
    {type:'nuance',justification:' \r\n '},{type:'nuance',justification:'X'.repeat(4001)},
    {type:'gap',justification:'Raison'},{type:'nuance',justification:'X\u0000'},
    {type:'nuance',justification:'Valide',status:'validated'},
  ])assert.equal((await request('POST',listPath,payload)).status,400);
  const {annotation}=await result<{annotation:CriticalAnnotation}>(await request('POST',listPath,
    {type:'old_practice',justification:'   Règle pédagogique historique, exceptions à vérifier.   '}),201);
  assert.equal(annotation.justification,'Règle pédagogique historique, exceptions à vérifier.');
  assert.equal(annotation.status,'proposed');
  assert.equal(annotation.revision,1);
  assert.equal(annotation.createdAt,annotation.updatedAt);
  assert.deepEqual(await get(),[annotation]);
  assert.deepEqual(await get(route+query(sibling)),[]);
  assert.equal((await request('PATCH',route+'/'+annotation.id+query(sibling),{status:'validated',revision:1})).status,404);
  assert.equal((await request('PATCH',route+'/'+annotation.id+query(),{status:'transformed',revision:1})).status,400);
  const editPath=route+'/'+annotation.id+query();
  const concurrent=await Promise.all([
    request('PATCH',editPath,{status:'validated',revision:1}),request('PATCH',editPath,{status:'ignored',revision:1}),
  ]);
  assert.deepEqual(concurrent.map(response=>response.status).sort(),[200,409]);
  assert.equal((await result<{error:{code:string}}>(concurrent.find(r=>r.status===409)!,409)).error.code,'STALE_REVISION');
  const {annotation:archived}=await result<{annotation:CriticalAnnotation}>(await request('PATCH',editPath,{status:'archived',revision:2}),200);
  assert.deepEqual(await get(),[archived]);
  assert.equal(archived.status,'archived');
  assert.equal(archived.revision,3);
  assert.equal(archived.justification,annotation.justification);
  assert.equal((await request('DELETE',editPath)).status,404);
  assert.deepEqual((await result<{annotation:CriticalAnnotation}>(await request('PATCH',editPath,{status:'archived',revision:3}),200)).annotation,archived);
  assert.equal(await (await request('GET',contentPath)).text(),original);

  const snapshot=join(annotations,(await readdir(annotations))[0]!);
  const before=await readFile(snapshot,'utf8');
  assert.equal((await stat(snapshot)).mode&0o777,0o600);
  await stop();api=await makeApi({dataDir,s1Port:1,webPort:5173});await start();
  assert.deepEqual(await get(),[archived]);
  assert.equal(await readFile(snapshot,'utf8'),before);
  await writeFile(join(dataDir,'notions',domainId+'-'+courseId+'-'+sectionId+'.json'),JSON.stringify({schemaVersion:1,notions:[]}));
  assert.equal((await request('GET',listPath)).status,404);
  assert.equal(await readFile(snapshot,'utf8'),before); // Retain the prior data when the notion is unavailable.
});
