import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { NotionRef } from '../src/notion-links.ts';
import { buildNotionMap, type NotionMap, type NotionMapNode } from '../src/notion-map.ts';
import { makeApi } from '../src/server.ts';

const scoped = (ref: NotionRef) => '/api/domains/' + ref.domainId + '/courses/' + ref.courseId +
  '/sections/' + ref.sectionId + '/notions/' + ref.notionId;
const mapPath = (query: Record<string,string|undefined> = {}) => '/api/notion-map?' + new URLSearchParams(
  Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined),
);
const id = (number: number) => '00000000-0000-0000-0000-' + String(number).padStart(12, '0');

test('serves scopes, only active simple edges, and center plus direct cross-domain neighbors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-map-http-'));
  const api = await makeApi({ dataDir:root,s1Port:1,webPort:5173 });
  api.listen(0,'127.0.0.1');
  await once(api,'listening');
  const origin = 'http://127.0.0.1:' + (api.address() as AddressInfo).port;
  const req = async (path: string, method = 'GET', data?: unknown) => await fetch(origin+path,{
    method,...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
  });
  const create = async (path: string, body: unknown, key: string) => {
    const response = await req(path,'POST',body);
    assert.equal(response.status,201);
    return (await response.json() as Record<string,{id:string}>)[key]!.id;
  };
  const courseFixture = async (label: string) => {
    const domainId = await create('/api/domains',{name:label},'domain');
    const domain = '/api/domains/'+domainId;
    const courseId = await create(domain+'/courses',{name:'Cours '+label,level:'beginner'},'course');
    const prefix = domain+'/courses/'+courseId;
    const moduleId = await create(prefix+'/structure',{kind:'module',parentId:courseId,name:'Module '+label},'node');
    const chapterId = await create(prefix+'/structure',{kind:'chapter',parentId:moduleId,name:'Chapitre '+label},'node');
    const sectionId = await create(prefix+'/structure',{kind:'section',parentId:chapterId,name:'Section '+label},'node');
    return { domainId, courseId, sectionId, path:prefix+'/sections/'+sectionId+'/notions' };
  };
  const graph = async (path = '/api/notion-map') => {
    const response = await req(path);
    assert.equal(response.status,200);
    return await response.json() as NotionMap;
  };
  try {
    assert.deepEqual(await graph(), { nodes:[], edges:[], truncated:false });
    const first = await courseFixture('Physique');
    const second = await courseFixture('Bio');
    const from = (scope: typeof first, notionId: string): NotionRef => ({
      domainId:scope.domainId,courseId:scope.courseId,sectionId:scope.sectionId,notionId,
    });
    const a=from(first,await create(first.path,{name:'Énergie'},'notion'));
    const b=from(second,await create(second.path,{name:'Énergie'},'notion'));
    const c=from(first,await create(first.path,{name:'Vitesse'},'notion'));
    const d=from(second,await create(second.path,{name:'Flux'},'notion'));
    const ab=await create(scoped(a)+'/links',{target:b,note:'Note privée non nécessaire dans la carte'},'link');
    const ac=await create(scoped(a)+'/links',{target:c},'link');
    await create(scoped(b)+'/links',{target:d},'link');
    const whole = await graph();
    assert.equal(whole.nodes.length,4);
    assert.equal(whole.edges.length,3);
    assert.equal(whole.truncated,false);
    assert(!JSON.stringify(whole).includes('Note privée'));
    assert(whole.nodes.every(node=>!Object.hasOwn(node,'sources')));
    assert(whole.edges.every(edge=>Object.keys(edge).sort().join(',')==='a,b,id'));
    const duplicates=whole.nodes.filter(node=>node.name==='Énergie');
    assert.deepEqual(new Set(duplicates.map(node=>node.domainName)),new Set(['Physique','Bio']));

    for(const filters of [{domainId:a.domainId},{domainId:a.domainId,courseId:a.courseId}]){
      const inScope=await graph(mapPath(filters));
      assert.deepEqual(new Set(inScope.nodes.map(node=>node.notionId)),new Set([a.notionId,c.notionId]));
      assert.deepEqual(inScope.edges.map(edge=>edge.id),[ac]);
    }
    const centered=await graph(mapPath({ ...a }));
    assert.equal(centered.nodes[0]?.notionId,a.notionId);
    assert.deepEqual(new Set(centered.nodes.map(node=>node.notionId)),new Set([a.notionId,b.notionId,c.notionId]));
    assert.deepEqual(new Set(centered.edges.map(edge=>edge.id)),new Set([ab,ac]));

    for(const path of [mapPath({courseId:a.courseId}),mapPath({domainId:a.domainId,notionId:a.notionId}),
      mapPath({domainId:a.domainId,courseId:a.courseId,sectionId:a.sectionId}),
      '/api/notion-map?domainId='+a.domainId+'&domainId='+a.domainId,mapPath({scope:'global'}),
      mapPath({domainId:'invalid'})]){
      const response=await req(path);
      assert.equal(response.status,400);
      assert.equal((await response.json() as {error:{code:string}}).error.code,'INVALID_NOTION_MAP_SCOPE');
    }
    assert.equal((await req(mapPath({domainId:a.domainId,courseId:b.courseId}))).status,404);
    assert.equal((await req(mapPath({...a,notionId:id(400)}))).status,404);

    const deleted=await req(scoped(a)+'/links/'+ac,'DELETE',{expectedRevision:1});
    assert.equal(deleted.status,200);
    assert(!(await graph()).edges.some(edge=>edge.id===ac));
    const bFile=join(root,'notions',b.domainId+'-'+b.courseId+'-'+b.sectionId+'.json');
    // Keep only the other currently-active notion in the same section.
    const dResponse = await req(scoped(d));
    const dNotion = (await dResponse.json() as { notion:unknown }).notion;
    await writeFile(bFile,JSON.stringify({schemaVersion:1,notions:[dNotion]}));
    const after=await graph(mapPath({ ...a }));
    assert.deepEqual(after.nodes.map(node=>node.notionId),[a.notionId]);
    assert.deepEqual(after.edges,[]);
  } finally{
    await new Promise<void>(resolve=>api.close(()=>resolve()));
    await rm(root,{force:true,recursive:true});
  }
});

test('caps both active nodes and edges, while never sending edges with omitted endpoints', async () => {
  const nodes=Array.from({length:104},(_,i):NotionMapNode=>({
    domainId:id(200),courseId:id(201),sectionId:id(202),notionId:id(i),
    name:'Notion '+i,title:'',domainName:'D',courseName:'C',moduleName:'M',chapterName:'P',sectionName:'S',
  }));
  const edges=nodes.slice(0,24).flatMap((a,i)=>nodes.slice(i+1,24).map(b=>({id:a.notionId+b.notionId,a,b})));
  const lookup=async (ref: NotionRef)=>nodes.find(node=>node.notionId===ref.notionId)!;
  const library=async function*(){yield* nodes;};
  const global=await buildNotionMap({},edges,lookup,library);
  assert.equal(global.nodes.length,100);
  assert.equal(global.edges.length,250);
  assert.equal(global.truncated,true);
  const keys=new Set(global.nodes.map(node=>node.notionId));
  assert(global.edges.every(edge=>keys.has(edge.a)&&keys.has(edge.b)));

  const [a,...others]=nodes;
  const star=others.map(b=>({id:b.notionId,a:a!,b}));
  const centered=await buildNotionMap(a!,star,lookup,library);
  assert.equal(centered.nodes.length,100);
  assert.equal(centered.edges.length,99);
  assert.equal(centered.truncated,true);
});
