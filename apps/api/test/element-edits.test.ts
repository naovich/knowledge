import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Course } from '../src/courses.ts';
import type { StructureNode } from '../src/course-structure.ts';
import { makeApi } from '../src/server.ts';

async function errorCode(response: Response) {
  return (await response.json() as {error:{code:string}}).error.code;
}

async function apiFixture(run: (root:string, call: (method:string,path:string,body?:unknown)=>Promise<Response>)=>Promise<void>) {
  const root=await mkdtemp(join(tmpdir(),'knowledge-edit-test-'));
  const api=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  api.listen(0,'127.0.0.1');
  await once(api,'listening');
  try {
    const base='http://127.0.0.1:'+(api.address() as AddressInfo).port;
    await run(root,(method,path,data)=>fetch(base+path,{method,
      ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
    }));
  } finally {
    api.closeAllConnections();
    await new Promise<void>((resolve,reject)=>api.close(error=>error?reject(error):resolve()));
    await rm(root,{force:true,recursive:true});
  }
}

test('existing course details are versioned, validated and domain-scoped at the HTTP entrypoint',async()=>{
  await apiFixture(async(root,call)=>{
    const {domain}=await (await call('POST','/api/domains',{name:'Sciences'})).json() as {domain:{id:string}};
    const {domain:other}=await (await call('POST','/api/domains',{name:'Lettres'})).json() as {domain:{id:string}};
    const path='/api/domains/'+domain.id+'/courses';
    const {course}=await (await call('POST',path,{name:'Optique',level:'beginner',description:'Détails',goal:'Comprendre'})).json() as {course:Course};
    await call('POST',path,{name:'Chimie',level:'beginner'});
    const item=path+'/'+course.id;

    const snapshot=join(root,'courses',domain.id+'.json');
    const old=JSON.parse(await readFile(snapshot,'utf8')) as {schemaVersion:number;courses:(Omit<Course,'revision'>&{revision?:number})[]};
    for(const c of old.courses)delete c.revision;
    await writeFile(snapshot,JSON.stringify(old));
    assert.deepEqual(await (await call('GET',item)).json(),{course});

    const blank=await call('PATCH',item,{name:'   ',description:'Non enregistré',expectedRevision:1});
    assert.equal(blank.status,400);
    assert.equal(await errorCode(blank),'COURSE_NAME_REQUIRED');
    assert.equal((await call('PATCH',item,{name:'Optique nouvelle'})).status,400);
    const duplicate=await call('PATCH',item,{name:' CHIMIE ',expectedRevision:1});
    assert.equal(duplicate.status,409);
    assert.equal(await errorCode(duplicate),'DUPLICATE_COURSE');
    assert.equal((await call('PATCH',item,{level:'connu',expectedRevision:1})).status,400);
    assert.deepEqual(await (await call('GET',item)).json(),{course});

    const changes=await Promise.all([
      call('PATCH',item,{name:'Optique géométrique',level:'expert',description:'',goal:'',expectedRevision:1}),
      call('PATCH',item,{name:'Optique moderne',level:'advanced',description:'',goal:'',expectedRevision:1}),
    ]);
    assert.deepEqual(changes.map(r=>r.status).sort(),[200,409]);
    const winner=changes.find(r=>r.status===200)!;
    const loser=changes.find(r=>r.status===409)!;
    assert.equal(await errorCode(loser),'STALE_REVISION');
    const {course:updated}=await winner.json() as {course:Course};
    assert.equal(updated.revision,2);
    assert.equal(updated.id,course.id);
    assert.equal(updated.createdAt,course.createdAt);
    assert.equal(updated.description,'');
    assert.equal(updated.goal,'');
    assert.equal(updated.level,updated.name==='Optique moderne'?'advanced':'expert');
    assert.deepEqual(await (await call('GET',item)).json(),{course:updated});
    assert.equal((await call('GET',item.replace(domain.id,other.id))).status,404);
    assert.equal((await call('PATCH',item,{domainId:other.id,expectedRevision:2})).status,400);
  });
});

test('module, chapter and section metadata autosave without overwriting concurrent order or scopes',async()=>{
  await apiFixture(async(root,call)=>{
    const {domain}=await (await call('POST','/api/domains',{name:'Sciences'})).json() as {domain:{id:string}};
    const path='/api/domains/'+domain.id+'/courses';
    const createCourse=async(name:string)=>{
      const {course}=await (await call('POST',path,{name,level:'beginner'})).json() as {course:Course};
      return course;
    };
    const [course,other]=await Promise.all([createCourse('Optique'),createCourse('Mécanique')]);
    const prefix=path+'/'+course.id+'/structure';
    const create=async(kind:StructureNode['kind'],parentId:string)=>{
      const res=await call('POST',prefix,{kind,parentId,name:'Élément'});
      assert.equal(res.status,201);
      return (await res.json() as {node:StructureNode}).node;
    };
    const module=await create('module',course.id);
    const sibling=await create('module',course.id);
    const chapter=await create('chapter',module.id);
    const section=await create('section',chapter.id);
    const snapshot=join(root,'course-structure',domain.id+'-'+course.id+'.json');
    const old=JSON.parse(await readFile(snapshot,'utf8')) as {schemaVersion:number;nodes:(Omit<StructureNode,'revision'>&{revision?:number})[]};
    for(const node of old.nodes)delete node.revision;
    await writeFile(snapshot,JSON.stringify(old));
    assert.deepEqual(await (await call('GET',prefix+'/'+module.id)).json(),{node:module});

    const reorder=await call('PATCH',prefix+'/order',{parentId:course.id,order:[sibling.id,module.id],expectedOrder:[module.id,sibling.id]});
    assert.equal(reorder.status,200);
    for(const n of [module,chapter,section]){
      const item=prefix+'/'+n.id;
      const response=await call('PATCH',item,{name:'Renommé',description:'Description',expectedRevision:1,
        ...(n.kind==='section'?{}:{goal:'Objectif'})});
      assert.equal(response.status,200);
      const {node}=await response.json() as {node:StructureNode};
      assert.equal(node.revision,2);
      assert.equal(node.position,n.id===module.id?1:n.position);
      assert.equal(node.parentId,n.parentId);
      assert.equal(node.kind,n.kind);
      assert.equal(node.name,'Renommé');
      assert.equal(node.goal,n.kind==='section'?'':'Objectif');
      const stale=await call('PATCH',item,{description:'Périmée',expectedRevision:1});
      assert.equal(stale.status,409);
      assert.equal(await errorCode(stale),'STALE_REVISION');
      assert.equal((await call('PATCH',item,{name:' ',expectedRevision:2})).status,400);
      assert.deepEqual(await (await call('GET',item)).json(),{node});
    }
    const blocked=await call('PATCH',prefix+'/'+section.id,{goal:'Interdit',expectedRevision:2});
    assert.equal(blocked.status,400);
    assert.equal((await call('PATCH',prefix+'/'+module.id,{parentId:other.id,expectedRevision:2})).status,400);
    const wrong=await call('GET',prefix.replace(course.id,other.id)+'/'+section.id);
    assert.equal(wrong.status,404);
    assert.equal(await errorCode(wrong),'STRUCTURE_NODE_NOT_FOUND');
  });
});
