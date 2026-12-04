import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat, mkdtemp, rename, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { ApiError } from '../src/model.ts';
import { makeApi } from '../src/server.ts';
import type { TaggedContent } from '../src/tag-catalog.ts';
import { makeTagStore, type Tag } from '../src/tags.ts';

async function start(root:string){
  const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  return {
    call:(method:string,path:string,body?:unknown)=>fetch(base+path,{
      method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
    }),
    close:async()=>{
      await new Promise<void>((resolve,reject)=>{
        server.close(err=>err?reject(err):resolve());
        server.closeAllConnections();
      });
    },
  };
}

test('real API tags every available entity, distinguishes homonyms, preserves content and restores private storage',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tags-api-test-'));
  let api=await start(root);
  const post=async<T={id:string}>(path:string,data:unknown,key:string)=>{
    const r=await api.call('POST',path,data);
    assert.equal(r.status,201,path);
    return (await r.json() as Record<string,T>)[key]!;
  };
  const error=async(r:Response,status:number,code:string)=>{
    assert.equal(r.status,status);
    assert.equal((await r.json() as {error:{code:string}}).error.code,code);
  };
  const tags='/api/tags';
  const assoc='/api/tag-associations';
  try{
    const domain=await post('/api/domains',{name:'Sciences'},'domain');
    const other=await post('/api/domains',{name:'Langues'},'domain');
    const courseFamily='/api/domains/'+domain.id+'/courses';
    const course=await post(courseFamily,{name:'Physique',level:'beginner'},'course');
    const otherCourse=await post('/api/domains/'+other.id+'/courses',{name:'Espagnol',level:'beginner'},'course');
    const coursePath=courseFamily+'/'+course.id;
    const structure=coursePath+'/structure';
    const mod=await post(structure,{kind:'module',name:'Forces',parentId:course.id},'node');
    const chap=await post(structure,{kind:'chapter',name:'Mouvement',parentId:mod.id},'node');
    const section=await post(structure,{kind:'section',name:'Vecteurs',parentId:chap.id},'node');
    const notionPath=coursePath+'/sections/'+section.id+'/notions';
    const notion=await post(notionPath,{name:'Force',definition:'Grandeur vectorielle'},'notion');
    const global=await post<Tag>(tags,{label:'  À revoir ',scope:{kind:'global'},color:'#AB12C3'},'tag');
    assert.equal(global.color,'#ab12c3');
    assert.equal(global.label,'À revoir');
    const domainTag=await post(tags,{label:'À revoir',scope:{kind:'domain',domainId:domain.id}},'tag');
    const courseTag=await post(tags,{label:'À revoir',scope:{kind:'course',domainId:domain.id,courseId:course.id}},'tag');
    const described=await post(tags,{label:'À revoir',scope:{kind:'global'},description:'Avant un examen'},'tag');
    assert.equal(new Set([global.id,domainTag.id,courseTag.id,described.id]).size,4);
    await error(await api.call('POST',tags,{label:'à  REVOIR',scope:{kind:'global'}}),409,'DUPLICATE_TAG');
    await error(await api.call('POST',tags,{label:'  ',scope:{kind:'global'}}),400,'TAG_LABEL_REQUIRED');
    await error(await api.call('POST',tags,{label:'Croisé',scope:{kind:'course',domainId:domain.id,courseId:otherCourse.id}}),404,'COURSE_NOT_FOUND');
    const contexts=[
      ['domain',domain.id,''],
      ['course',course.id,'?domainId='+domain.id],
      ...[['module',mod.id],['chapter',chap.id],['section',section.id],['notion',notion.id]].map(([kind,id])=>[
        kind,id,'?domainId='+domain.id+'&courseId='+course.id+(kind==='notion'?'&sectionId='+section.id:''),
      ]),
    ];
    for(const [kind,id,query] of contexts){
      const target=assoc+'/'+kind+'/'+id;
      const data=await (await api.call('GET',target+query)).json() as { tags:Tag[]; availableTags:Tag[] };
      assert.deepEqual(data.tags,[]);
      assert.equal(data.availableTags.some((tag:{id:string})=>tag.id===courseTag.id),kind!=='domain');
      for(const tag of [global,domainTag,described]){
        assert.equal((await api.call('PUT',target+'/'+tag.id+query)).status,200);
        assert.equal((await api.call('PUT',target+'/'+tag.id+query)).status,200);
      }
      const assigned=await (await api.call('GET',target+query)).json() as { tags:Tag[] };
      assert.deepEqual(assigned.tags.map((tag:{id:string})=>tag.id),[global.id,domainTag.id,described.id]);
    }
    const filter=async(id:string)=>{
      const r=await api.call('GET',tags+'/'+id+'/contents');
      assert.equal(r.status,200);
      return await r.json() as {tag:Tag;contents:TaggedContent[]};
    };
    const catalog=async()=>{
      const r=await api.call('GET',tags);
      assert.equal(r.status,200);
      return await r.json() as {tags:Tag[];usage:Record<string,{count:number;examples:TaggedContent[]}>};
    };
    assert.deepEqual((await filter(courseTag.id)).contents,[]);
    const query='?domainId='+domain.id+'&courseId='+course.id+'&sectionId='+section.id;
    assert.equal((await api.call('PUT',assoc+'/notion/'+notion.id+'/'+courseTag.id+query)).status,200);
    const globalFilter=await filter(global.id);
    assert.deepEqual(globalFilter.contents.map(content=>content.kind),['domain','course','module','chapter','section','notion']);
    assert.equal(globalFilter.tag.id,global.id);
    const scopedFilter=await filter(courseTag.id);
    assert.equal(scopedFilter.tag.id,courseTag.id);
    assert.deepEqual(scopedFilter.contents.map(content=>content.id),[notion.id]);
    assert.deepEqual(scopedFilter.contents[0]?.context,{
      domain:{id:domain.id,name:'Sciences'},course:{id:course.id,name:'Physique'},
      module:{id:mod.id,name:'Forces'},chapter:{id:chap.id,name:'Mouvement'},
      section:{id:section.id,name:'Vecteurs'},
    });
    const usage=await catalog();
    assert.equal(usage.usage[global.id]?.count,6);
    assert.equal(usage.usage[global.id]?.examples.length,3);
    assert.equal(usage.usage[courseTag.id]?.count,1);
    assert.equal(usage.usage[courseTag.id]?.examples[0]?.id,notion.id);
    await error(await api.call('GET',assoc+'/chapter/'+mod.id+'?domainId='+domain.id+'&courseId='+course.id),404,'TAG_TARGET_NOT_FOUND');
    await error(await api.call('PUT',assoc+'/domain/'+other.id+'/'+domainTag.id),409,'TAG_SCOPE_MISMATCH');
    await error(await api.call('GET',assoc+'/domain/'+domain.id+'?courseId='+course.id),400,'INVALID_TAG_TARGET');
    const updates=await Promise.all([
      api.call('PATCH',tags+'/'+global.id,{expectedRevision:1,label:'Pour réviser'}),
      api.call('PATCH',tags+'/'+global.id,{expectedRevision:1,description:'Écriture concurrente'}),
    ]);
    assert.deepEqual(updates.map(r=>r.status).sort(),[200,409]);
    await error(await api.call('DELETE',tags+'/'+global.id+'?expectedRevision=1'),409,'STALE_REVISION');
    const edited=await api.call('PATCH',tags+'/'+global.id,{expectedRevision:2,label:'Pour réviser',description:'Relecture',color:null});
    assert.equal(edited.status,200);
    const {tag}=await edited.json() as {tag:Tag};
    assert.equal(tag.id,global.id);
    assert.equal(tag.description,'Relecture');
    const [notionKind,notionId,notionQuery]=contexts.at(-1)!;
    const notionTarget=assoc+'/'+notionKind+'/'+notionId;
    assert.equal((await api.call('DELETE',notionTarget+'/'+domainTag.id+notionQuery)).status,200);
    assert.equal((await api.call('DELETE',notionTarget+'/'+domainTag.id+notionQuery)).status,200);
    assert.equal((await api.call('GET',tags+'/'+domainTag.id)).status,200);
    assert.equal((await api.call('DELETE',tags+'/'+global.id+'?expectedRevision='+tag.revision)).status,200);
    assert.equal((await api.call('GET',tags+'/'+global.id)).status,404);
    await error(await api.call('GET',tags+'/'+global.id+'/contents'),404,'TAG_NOT_FOUND');
    assert.equal((await api.call('GET',notionPath+'/'+notion.id)).status,200);
    const path=join(root,'tags','library.json');
    assert.equal((await lstat(path)).mode&0o777,0o600);

    await api.close();
    api=await start(root);
    for(const [kind,id,query] of contexts){
      const target=await (await api.call('GET',assoc+'/'+kind+'/'+id+query)).json() as {tags:Tag[]};
      assert.deepEqual(target.tags.map((tag:{id:string})=>tag.id),kind==='notion'?[courseTag.id,described.id]:[domainTag.id,described.id]);
    }
    // Simulate content no longer active without a product notion-deletion route.
    const snapshot=join(root,'notions',domain.id+'-'+course.id+'-'+section.id+'.json');
    await rename(snapshot,snapshot+'.retired');
    assert.deepEqual((await filter(courseTag.id)).contents,[]);
    assert.deepEqual((await catalog()).usage[courseTag.id],{count:0,examples:[]});
    assert.equal((await api.call('GET',notionPath+'/'+notion.id)).status,404);
    assert.equal((await api.call('POST',tags,{label:'x'.repeat(33*1024)})).status,413);
  }finally{await api.close();await rm(root,{force:true,recursive:true});}
});

test('tag relation uses persistent notion identity, not its current hierarchy path',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tags-move-test-'));
  try{
    const id=randomUUID(),domainId=randomUUID(),courseId=randomUUID();
    let sectionId=randomUUID(),visible=true;
    const store=await makeTagStore(root,async t=>{
      if(!visible||(t.kind==='notion'&&(t.id!==id||t.sectionId!==sectionId)))
        throw new ApiError(404,'NOTION_NOT_FOUND','Notion absente.');
    });
    const first={kind:'notion' as const,id,domainId,courseId,sectionId};
    const tag=await store.create({label:'Notions à réviser',scope:{kind:'global'}});
    await store.associate(first,tag.id,true);
    sectionId=randomUUID();
    const moved={...first,sectionId};
    await assert.rejects(store.forTarget(first),(e:unknown)=>e instanceof ApiError&&e.status===404);
    assert.deepEqual((await store.forTarget(moved)).tags,[tag]);
    visible=false;
    await assert.rejects(store.forTarget(moved),(e:unknown)=>e instanceof ApiError&&e.status===404);
    assert.deepEqual(await store.list(),[tag]);
  }finally{await rm(root,{force:true,recursive:true});}
});
