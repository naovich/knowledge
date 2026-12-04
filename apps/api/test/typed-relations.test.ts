import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { NotionRef } from '../src/notion-links.ts';
import { buildTypedNotionMap, type TypedMap } from '../src/typed-notion-map.ts';
import { ApiError } from '../src/model.ts';
import { makeApi } from '../src/server.ts';
import type { RelationType, TypedRelation } from '../src/typed-relations.ts';

const scoped=(ref:NotionRef)=>'/api/domains/'+ref.domainId+'/courses/'+ref.courseId+
  '/sections/'+ref.sectionId+'/notions/'+ref.notionId;
const typed=(ref:NotionRef)=>scoped(ref)+'/typed-relations';
async function fixture(){
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-typed-relations-'));
  let api=await makeApi({dataDir,s1Port:1,webPort:5173});
  let origin='';
  async function start(){
    api.listen(0,'127.0.0.1');await once(api,'listening');
    origin='http://127.0.0.1:'+(api.address() as AddressInfo).port;
  }
  async function stop(){
    if(api.listening)await new Promise<void>(resolve=>api.close(()=>resolve()));
  }
  await start();
  async function request(method:string,path:string,body?:unknown){
    return await fetch(origin+path,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  }
  async function create(path:string,input:unknown,key:string){
    const res=await request('POST',path,input);
    assert.equal(res.status,201,await res.clone().text());
    return (await res.json() as Record<string,{id:string}>)[key]!.id;
  }
  async function notion(name:string){
    const domainId=await create('/api/domains',{name},'domain');
    const domain='/api/domains/'+domainId;
    const courseId=await create(domain+'/courses',{name:'Course '+name,level:'beginner'},'course');
    const course=domain+'/courses/'+courseId, structure=course+'/structure';
    const moduleId=await create(structure,{name:'Module',kind:'module',parentId:courseId},'node');
    const chapterId=await create(structure,{name:'Chapter',kind:'chapter',parentId:moduleId},'node');
    const sectionId=await create(structure,{name:'Section',kind:'section',parentId:chapterId},'node');
    const notionId=await create(course+'/sections/'+sectionId+'/notions',{name},'notion');
    return {domainId,courseId,sectionId,notionId};
  }
  async function relation(source:NotionRef,target:NotionRef,type:RelationType,rationale?:string){
    const res=await request('POST',typed(source),{target,type,rationale});
    assert.equal(res.status,201,await res.clone().text());
    return (await res.json() as {relation:TypedRelation}).relation;
  }
  async function list(ref:NotionRef,type?:RelationType){
    const res=await request('GET',typed(ref)+(type?'?type='+type:''));
    assert.equal(res.status,200,await res.clone().text());
    return await res.json() as {relations:TypedRelation[];truncated:boolean};
  }
  return {dataDir,request,notion,relation,list,
    async restart(){await stop();api=await makeApi({dataDir,s1Port:1,webPort:5173});await start();},
    async dispose(){await stop();await rm(dataDir,{recursive:true,force:true});},
  };
}
async function error(response:Response,status:number,code:string){
  assert.equal(response.status,status,await response.clone().text());
  assert.equal((await response.json() as {error:{code:string}}).error.code,code);
}

test('creates manual cross-domain types, filters by type, and keeps E1 links independent',async t=>{
  const f=await fixture();t.after(f.dispose);
  const a=await f.notion('A'),b=await f.notion('B');
  assert.deepEqual(await f.list(a),{relations:[],truncated:false});
  assert.equal((await f.request('POST',scoped(a)+'/links',{target:b,note:'Independent E1 link'})).status,201);
  const prereq=await f.relation(a,b,'prerequisite','Ce passage est nécessaire.');
  const source=await f.relation(b,a,'source','Article fictif, p. 18');
  assert.equal(prereq.direction,'outgoing');
  assert.equal(source.type,'source');
  assert.equal((await f.list(b,'prerequisite')).relations[0]?.direction,'incoming');
  assert.equal((await f.list(a,'source')).relations[0]?.rationale,'Article fictif, p. 18');
  assert.equal((await f.list(a,'source')).relations[0]?.target.domainName,'B');
  assert(!('sources' in (await f.list(a)).relations[0]!.target));
  assert.equal((await f.relation(a,b,'deepening')).rationale,'');
  const contradiction=await f.relation(a,b,'contradiction');
  assert.equal(contradiction.direction,'symmetric');
  assert.equal((await f.list(b,'contradiction')).relations[0]?.direction,'symmetric');
  await error(await f.request('POST',typed(b),{target:a,type:'contradiction'}),409,'DUPLICATE_TYPED_RELATION');
  await error(await f.request('POST',typed(a),{target:b,type:'prerequisite'}),409,'DUPLICATE_TYPED_RELATION');
  await error(await f.request('POST',typed(a),{target:a,type:'source'}),400,'SELF_TYPED_RELATION');
  await error(await f.request('POST',typed(a),{target:{...b,sectionId:a.sectionId},type:'source'}),404,'SECTION_NOT_FOUND');
  await error(await f.request('POST',typed(a),{target:b,type:'gap'}),400,'INVALID_TYPED_RELATION');
  await error(await f.request('GET',typed(a)+'?type=source&type=prerequisite'),400,'INVALID_TYPED_RELATION');
  await error(await f.request('GET',typed(a)+'?type=contrived'),400,'INVALID_TYPED_RELATION');

  const editPath=typed(b)+'/'+prereq.id;
  const responses=await Promise.all([
    f.request('PATCH',editPath,{expectedRevision:1,rationale:'Confirmation manuelle'}),
    f.request('PATCH',editPath,{expectedRevision:1,rationale:'Autre raison'}),
  ]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  await error(responses.find(r=>r.status===409)!,409,'STALE_REVISION');
  await f.restart();
  assert.equal((await f.list(a,'prerequisite')).relations[0]?.revision,2);
  assert.equal((await stat(join(f.dataDir,'typed-notion-relations','relations.json'))).mode&0o777,0o600);
  assert.equal((await f.request('DELETE',editPath,{expectedRevision:2})).status,200);
  assert.deepEqual((await f.list(a,'prerequisite')).relations,[]);
  assert.equal((await (await f.request('GET',scoped(a)+'/links')).json() as {links:unknown[]}).links.length,1);
});

test('rejects mixed logical cycles atomically and never obstructs unrelated nonlogical types',async t=>{
  const f=await fixture();t.after(f.dispose);
  const a=await f.notion('A'),b=await f.notion('B'),c=await f.notion('C'),d=await f.notion('D');
  await f.relation(a,b,'prerequisite');
  await f.relation(c,b,'dependency'); // B is required by C.
  await error(await f.request('POST',typed(c),{target:a,type:'prerequisite'}),409,'TYPED_RELATION_CYCLE');
  await error(await f.request('POST',typed(a),{target:c,type:'dependency'}),409,'TYPED_RELATION_CYCLE');
  assert.equal((await f.list(c)).relations.length,1);
  await f.relation(c,a,'deepening');
  const writes=await Promise.all([
    f.request('POST',typed(d),{target:a,type:'prerequisite'}),
    f.request('POST',typed(c),{target:d,type:'prerequisite'}),
  ]);
  assert.deepEqual(writes.map(r=>r.status).sort(),[201,409]);
  await error(writes.find(r=>r.status===409)!,409,'TYPED_RELATION_CYCLE');
});

test('typed graph keeps exact live scope, relation direction and rationale without blending simple links',async t=>{
  const f=await fixture();t.after(f.dispose);
  const a=await f.notion('A'),b=await f.notion('B'),c=await f.notion('C'),d=await f.notion('Isolé');
  await f.relation(a,b,'dependency','Justification vérifiée manuellement');
  await f.relation(b,c,'contradiction','Hypothèses opposées');
  await f.request('POST',scoped(a)+'/links',{target:c});
  const route='/api/typed-notion-map';
  async function get(query:string=''){
    const response=await f.request('GET',route+query);
    assert.equal(response.status,200,await response.clone().text());
    assert.equal(response.headers.get('cache-control'),'no-store');
    return await response.json() as TypedMap;
  }
  const graph=await get();
  assert.equal(graph.nodes.length,4);
  assert.equal(graph.edges.length,2);
  assert(!('sources' in graph.nodes[0]!));
  assert.deepEqual(graph.edges.find(edge=>edge.type==='dependency'),{
    id:graph.edges.find(edge=>edge.type==='dependency')!.id,
    from:a.notionId,to:b.notionId,type:'dependency',directed:true,rationale:'Justification vérifiée manuellement',
  });
  assert.equal(graph.edges.find(edge=>edge.type==='contradiction')?.directed,false);
  assert.deepEqual((await get('?type=dependency')).nodes.map(node=>node.notionId),[a.notionId,b.notionId]);
  for(const scope of [{domainId:a.domainId},{domainId:a.domainId,courseId:a.courseId}]){
    const isolated=await get('?'+new URLSearchParams(scope as Record<string,string>));
    assert.deepEqual(isolated.nodes.map(node=>node.notionId),[a.notionId]);
    assert.deepEqual(isolated.edges,[]);
  }
  const center=await get('?'+new URLSearchParams(a));
  assert.deepEqual(center.nodes.map(node=>node.notionId),[a.notionId,b.notionId]);
  assert.equal(center.edges.length,1);
  const filtered=await get('?'+new URLSearchParams({...a,type:'contradiction'}));
  assert.deepEqual(filtered.nodes.map(node=>node.notionId),[a.notionId]);
  assert.deepEqual(filtered.edges,[]);
  assert.deepEqual((await get('?'+new URLSearchParams(d))).nodes.map(node=>node.notionId),[d.notionId]);
  await error(await f.request('GET',route+'?type=source&type=contradiction'),400,'INVALID_TYPED_MAP_SCOPE');
  await error(await f.request('GET',route+'?sectionId='+a.sectionId),400,'INVALID_TYPED_MAP_SCOPE');
  await error(await f.request('GET',route+'?domainId='+a.domainId+'&courseId='+b.courseId+'&type=source'),404,'COURSE_NOT_FOUND');
  await error(await f.request('GET',route+'?'+new URLSearchParams({...a,notionId:b.notionId})),404,'NOTION_NOT_FOUND');
  const simple=(await (await f.request('GET','/api/notion-map')).json()) as {edges:{a:string;b:string}[]};
  assert.equal(simple.edges.length,1);
  assert.deepEqual(new Set(Object.values(simple.edges[0]!).filter(x=>[a.notionId,c.notionId].includes(x))),new Set([a.notionId,c.notionId]));
  // Remove B's notion fixture through the separate library snapshot; existing typed records are unchanged.
  await writeFile(join(f.dataDir,'notions',b.domainId+'-'+b.courseId+'-'+b.sectionId+'.json'),JSON.stringify({schemaVersion:1,notions:[]}));
  assert.deepEqual((await get()).edges,[]);
  assert.deepEqual((await get('?'+new URLSearchParams(a))).nodes.map(node=>node.notionId),[a.notionId]);
});

test('typed graph caps both nodes and edges, omits stale endpoints and respects selected filters',async()=>{
  const uid=(n:number)=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
  const ref=(n:number)=>({domainId:uid(1),courseId:uid(2),sectionId:uid(3),notionId:uid(n+4)});
  const stored=(n:number,to:number,type:RelationType='source')=>({id:uid(1000+n),from:ref(0),to:ref(to),type,rationale:''});
  const node=(value:NotionRef)=>({...value,name:'Node',title:'Node',domainName:'Domain',courseName:'Course',
    moduleName:'Module',chapterName:'Chapter',sectionName:'Section',sources:[]});
  const library={
    async resolve(value:NotionRef){if(value.notionId===ref(101).notionId)throw new ApiError(404,'NOTION_NOT_FOUND','Archived');return node(value);},
    async *mapLibrary(){yield node(ref(0));},
    async validateScope(){},
  };
  const fan=Array.from({length:110},(_,i)=>stored(i,i+1));
  assert.equal((await buildTypedNotionMap({scope:ref(0)}, {graphRecords:async()=>[stored(999,101)]},library)).truncated,false);
  const result=await buildTypedNotionMap({scope:ref(0)},{graphRecords:async()=>fan},library);
  assert.equal(result.nodes.length,100);
  assert.equal(result.edges.length,99);
  assert(result.truncated);
  const actualEndpoints=new Set(result.nodes.map(node=>node.notionId));
  assert(result.edges.every(edge=>actualEndpoints.has(edge.from)&&actualEndpoints.has(edge.to)));
  const dense=Array.from({length:270},(_,i)=>stored(i,1+(i%85),(['source','deepening','dependency','contradiction'] as const)[Math.floor(i/85)]));
  const capped=await buildTypedNotionMap({scope:{}},{graphRecords:async()=>dense},library);
  assert.equal(capped.edges.length,250);
  assert(capped.truncated);
});
