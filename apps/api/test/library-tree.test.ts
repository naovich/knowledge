import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Domain } from '../src/domains.ts';
import { buildLibraryTree, type LibraryTree, type TreeScope } from '../src/library-tree.ts';
import { makeApi } from '../src/server.ts';

const id = (value: number) => '00000000-0000-0000-0000-' + String(value).padStart(12, '0');
const endpoint = (scope: TreeScope = {}) => '/api/library-tree?' + new URLSearchParams(
  Object.entries(scope).filter((entry): entry is [string,string]=>entry[1]!==undefined),
);

test('HTTP hierarchy includes empty branches, preserves saved order and narrows to every real context',async()=>{
  const root = await mkdtemp(join(tmpdir(),'knowledge-tree-test-'));
  const api = await makeApi({dataDir:root,s1Port:1,webPort:5173});
  api.listen(0,'127.0.0.1');
  await once(api,'listening');
  const origin = 'http://127.0.0.1:' + (api.address() as AddressInfo).port;
  const req = async (path:string,method='GET',data?:unknown) => await fetch(origin+path,{
    method,...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
  });
  const create = async (path:string,body:unknown,key:string) => {
    const response=await req(path,'POST',body);
    assert.equal(response.status,201);
    return (await response.json() as Record<string,{id:string}>)[key]!.id;
  };
  const graph=async (scope:TreeScope={})=>{
    const response=await req(endpoint(scope));
    assert.equal(response.status,200);
    return await response.json() as LibraryTree;
  };
  try {
    assert.deepEqual(await graph(),{parentScope:null,roots:[],truncated:false});
    const domainId=await create('/api/domains',{name:'Physique'},'domain');
    const emptyDomain=await create('/api/domains',{name:'Bibliothèque secondaire'},'domain');
    const domain='/api/domains/'+domainId;
    const courseId=await create(domain+'/courses',{name:'Optique',level:'beginner'},'course');
    const emptyCourse=await create(domain+'/courses',{name:'Sans structure',level:'beginner'},'course');
    const course=domain+'/courses/'+courseId, structure=course+'/structure';
    const moduleA=await create(structure,{kind:'module',parentId:courseId,name:'Alpha'},'node');
    const moduleZ=await create(structure,{kind:'module',parentId:courseId,name:'Zulu'},'node');
    const chapter=await create(structure,{kind:'chapter',parentId:moduleZ,name:'Lentilles'},'node');
    const section=await create(structure,{kind:'section',parentId:chapter,name:'Focale'},'node');
    const notions=course+'/sections/'+section+'/notions';
    const a=await create(notions,{name:'Notion alpha'},'notion');
    const z=await create(notions,{name:'Notion zulu'},'notion');
    const reorder=await req(structure+'/order','PATCH',{parentId:courseId,expectedOrder:[moduleA,moduleZ],order:[moduleZ,moduleA]});
    assert.equal(reorder.status,200);

    const library=await graph();
    assert.equal(library.parentScope,null);
    assert.equal(library.truncated,false);
    assert.deepEqual(library.roots.map(node=>node.id),[emptyDomain,domainId]);
    assert.deepEqual(library.roots[0]?.children,[]);
    const courses=library.roots[1]!.children;
    assert.deepEqual(courses.map(node=>node.id),[emptyCourse,courseId]);
    assert.deepEqual(courses[0]?.children,[]);
    assert.deepEqual(courses[1]?.children.map(node=>node.id),[moduleZ,moduleA]);
    const notionNodes=courses[1]!.children[0]!.children[0]!.children[0]!.children;
    assert.deepEqual(notionNodes.map(node=>node.id),[z,a]);
    assert.deepEqual(notionNodes[1],{id:a,kind:'notion',name:'Notion alpha',domainId,courseId,sectionId:section,children:[]});
    assert(!JSON.stringify(library).includes('mastery'));

    for(const [scope,anchor,parent,children] of [
      [{domainId},domainId,{},[emptyCourse,courseId]],
      [{domainId,courseId},courseId,{domainId},[moduleZ,moduleA]],
      [{domainId,courseId,nodeId:moduleZ},moduleZ,{domainId,courseId},[chapter]],
      [{domainId,courseId,nodeId:chapter},chapter,{domainId,courseId,nodeId:moduleZ},[section]],
      [{domainId,courseId,nodeId:section},section,{domainId,courseId,nodeId:chapter},[z,a]],
      [{domainId:emptyDomain},emptyDomain,{},[]],
      [{domainId,courseId:emptyCourse},emptyCourse,{domainId},[]],
    ] as const){
      const tree=await graph(scope);
      assert.deepEqual(tree.parentScope,parent);
      assert.deepEqual(tree.roots.map(node=>node.id),[anchor]);
      assert.deepEqual(tree.roots[0]?.children.map(node=>node.id),children);
    }

    for(const path of ['/api/library-tree?courseId='+courseId,'/api/library-tree?domainId='+domainId+'&nodeId='+moduleZ,
      '/api/library-tree?domainId='+domainId+'&domainId='+domainId,'/api/library-tree?scope=global','/api/library-tree?domainId=']){
      const response=await req(path);
      assert.equal(response.status,400);
      assert.equal((await response.json() as {error:{code:string}}).error.code,'INVALID_LIBRARY_TREE_SCOPE');
    }
    const missingDomain=await req(endpoint({domainId:id(100)}));
    assert.equal(missingDomain.status,404);
    assert.equal((await req(endpoint({domainId:emptyDomain,courseId}))).status,404);
    const notionScope=await req(endpoint({domainId,courseId,nodeId:a}));
    assert.equal(notionScope.status,404);
    assert.equal((await notionScope.json() as {error:{code:string}}).error.code,'TREE_NODE_NOT_FOUND');
  } finally{
    await new Promise<void>(resolve=>api.close(()=>resolve()));
    await rm(root,{force:true,recursive:true});
  }
});

test('bounds the traversal and signals only a real additional branch',async()=>{
  const now=new Date().toISOString();
  const sources:Domain[]=Array.from({length:502},(_,index)=>({
    id:id(index),name:'Domaine '+index,description:'',goal:'',revision:1,createdAt:now,updatedAt:now,
  }));
  let visited=0;
  let input=sources;
  const library={
    domains:{list:async()=>input,get:async(domainId:string)=>sources.find(domain=>domain.id===domainId)!},
    courses:{list:async()=>{visited++;return [];}},
    structure:{list:async()=>[]},
    notions:{list:async()=>[]},
  };
  const result=await buildLibraryTree({},library);
  assert.equal(visited,500);
  assert.equal(result.roots.length,500);
  assert.equal(result.truncated,true);
  assert.deepEqual(result.roots.map(node=>node.id),sources.slice(0,500).map(domain=>domain.id));

  visited=0;
  input=sources.slice(0,500);
  const exact=await buildLibraryTree({},library);
  assert.equal(visited,500);
  assert.equal(exact.truncated,false);
});
