import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import type { TagLibrary } from '../src/tag-contents.ts';
import { makeTagStore, type Tag, type TagMerge, type TagMergePreview } from '../src/tags.ts';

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
      await new Promise<void>((resolve,reject)=>{server.close(err=>err?reject(err):resolve());server.closeAllConnections();});
    },
  };
}
type Api=Awaited<ReturnType<typeof start>>;
type Snapshot={schemaVersion:1;tags:Tag[];associations:{kind:string;targetId:string;tagId:string}[];merges?:TagMerge[]};

async function expectError(r:Response,status:number,code:string){
  const body=await r.json() as {error:{code:string;message:string;mergedInto?:{mergeId:string;tagId:string;label:string}}};
  assert.equal(r.status,status,JSON.stringify(body));
  assert.equal(body.error.code,code);
  return body.error;
}

test('tag merge: preview is read-only, commit unions exact associations, history survives a reopen',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tag-merge-test-'));
  // Snapshot written before E1-US13 (no `merges` key) must still load.
  await mkdir(join(root,'tags'),{mode:0o700});
  await writeFile(join(root,'tags','library.json'),JSON.stringify({schemaVersion:1,tags:[],associations:[]}),{mode:0o600});
  let api:Api=await start(root);
  const file=join(root,'tags','library.json');
  const snapshot=async()=>JSON.parse(await readFile(file,'utf8')) as Snapshot;
  const post=async<T>(path:string,data:unknown,key:string)=>{
    const r=await api.call('POST',path,data);
    assert.equal(r.status,201,path+' '+await r.clone().text());
    return (await r.json() as Record<string,T>)[key]!;
  };
  const tagIt=async(target:string,tagId:string)=>
    assert.equal((await api.call('PUT','/api/tag-associations/'+target.replace('?','/'+tagId+'?'))).status,200);
  const preview=async(sourceTagIds:string[],targetTagId:string)=>{
    const r=await api.call('POST','/api/tag-merges/preview',{sourceTagIds,targetTagId});
    assert.equal(r.status,200,await r.clone().text());
    return await r.json() as TagMergePreview;
  };
  try{
    assert.equal((await api.call('GET','/api/tags')).status,200);
    const d1=await post<{id:string}>('/api/domains',{name:'Maths'},'domain');
    const d2=await post<{id:string}>('/api/domains',{name:'Physique'},'domain');
    const c1=await post<{id:string}>('/api/domains/'+d1.id+'/courses',{name:'Analyse',level:'beginner'},'course');
    const s='/api/domains/'+d1.id+'/courses/'+c1.id+'/structure';
    const mod=await post<{id:string}>(s,{kind:'module',name:'Fonctions',parentId:c1.id},'node');
    const chap=await post<{id:string}>(s,{kind:'chapter',name:'Limites',parentId:mod.id},'node');
    const sec=await post<{id:string}>(s,{kind:'section',name:'Calcul',parentId:chap.id},'node');
    const notion=await post<{id:string}>('/api/domains/'+d1.id+'/courses/'+c1.id+'/sections/'+sec.id+'/notions',{name:'Dérivée'},'notion');
    const q='?domainId='+d1.id+'&courseId='+c1.id;
    const notionPath='notion/'+notion.id+q+'&sectionId='+sec.id;

    const target=await post<Tag>('/api/tags',{label:'Dérivée',scope:{kind:'global'}},'tag');
    const s1=await post<Tag>('/api/tags',{label:'Derivee',scope:{kind:'global'}},'tag');
    const s2=await post<Tag>('/api/tags',{label:'Dérivées',scope:{kind:'global'}},'tag');
    // Homonym of the target with another meaning: never selected, never touched.
    const homonym=await post<Tag>('/api/tags',{label:'Dérivée',description:'Finance',scope:{kind:'global'}},'tag');
    const scoped=await post<Tag>('/api/tags',{label:'Dérivée',scope:{kind:'domain',domainId:d1.id}},'tag');

    await tagIt(notionPath,s1.id);
    await tagIt('course/'+c1.id+'?domainId='+d1.id,s1.id);
    await tagIt(notionPath,s2.id); // same content on two merged tags
    await tagIt('module/'+mod.id+q,s2.id);
    await tagIt('course/'+c1.id+'?domainId='+d1.id,target.id); // already on the target
    await tagIt('module/'+mod.id+q,homonym.id);

    // Preview: complete impact resolved from the active library, no write.
    const before=await readFile(file,'utf8');
    const p=await preview([s2.id,s1.id],target.id);
    assert.equal(await readFile(file,'utf8'),before);
    assert.match(p.token,/^[a-f0-9]{64}$/);
    assert.equal(p.targetTag.id,target.id);
    assert.deepEqual(p.sourceTags.map(t=>t.id),[s2.id,s1.id]);
    assert.equal(p.affectedCount,3);
    assert.deepEqual(p.items.map(i=>i.name).sort(),['Analyse','Dérivée','Fonctions']);
    assert.deepEqual(p.items.find(i=>i.target.kind==='notion')!.context.map(c=>c.name),['Maths','Analyse','Fonctions','Limites','Calcul']);
    // Token does not depend on selection order.
    assert.equal((await preview([s1.id,s2.id],target.id)).token,p.token);

    // Strict selection bounds and same scope only.
    const bad=(body:unknown)=>api.call('POST','/api/tag-merges/preview',body);
    await expectError(await bad({sourceTagIds:[],targetTagId:target.id}),400,'INVALID_TAG_MERGE');
    await expectError(await bad({sourceTagIds:[target.id,s1.id],targetTagId:target.id}),400,'INVALID_TAG_MERGE');
    await expectError(await bad({sourceTagIds:[s1.id,s1.id],targetTagId:target.id}),400,'INVALID_TAG_MERGE');
    await expectError(await bad({sourceTagIds:Array.from({length:20},()=>randomUUID()),targetTagId:target.id}),400,'INVALID_TAG_MERGE');
    await expectError(await bad({sourceTagIds:[s1.id],targetTagId:target.id,label:'Dérivée'}),400,'INVALID_TAG_MERGE');
    await expectError(await bad({sourceTagIds:['Derivee'],targetTagId:target.id}),400,'INVALID_TAG_MERGE');
    await expectError(await bad({sourceTagIds:[randomUUID()],targetTagId:target.id}),404,'TAG_NOT_FOUND');
    await expectError(await bad({sourceTagIds:[scoped.id],targetTagId:target.id}),409,'TAG_MERGE_SCOPE_MISMATCH');
    await expectError(await bad({sourceTagIds:[s1.id],targetTagId:scoped.id}),409,'TAG_MERGE_SCOPE_MISMATCH');

    const commit=(token:string,extra:Record<string,unknown>={})=>
      api.call('POST','/api/tag-merges',{sourceTagIds:[s1.id,s2.id],targetTagId:target.id,token,confirm:true,...extra});
    await expectError(await commit(p.token,{confirm:false}),400,'INVALID_TAG_MERGE');
    await expectError(await api.call('POST','/api/tag-merges',{sourceTagIds:[s1.id,s2.id],targetTagId:target.id,confirm:true}),400,'INVALID_TAG_MERGE');
    // A different selection with the same token is refused.
    await expectError(await api.call('POST','/api/tag-merges',{sourceTagIds:[s1.id],targetTagId:target.id,token:p.token,confirm:true}),409,'TAG_MERGE_STALE');

    // Stale token: association change, then revision change.
    await tagIt('domain/'+d2.id+'?',s1.id);
    await expectError(await commit(p.token),409,'TAG_MERGE_STALE');
    const p2=await preview([s1.id,s2.id],target.id);
    assert.equal(p2.affectedCount,4);
    assert.equal((await api.call('PATCH','/api/tags/'+s2.id,{color:'#ff0000',expectedRevision:1})).status,200);
    await expectError(await commit(p2.token),409,'TAG_MERGE_STALE');
    assert.equal((await snapshot()).tags.length,5);
    assert.equal(((await snapshot()).merges??[]).length,0);

    const p3=await preview([s1.id,s2.id],target.id);
    const r=await commit(p3.token);
    assert.equal(r.status,201,await r.clone().text());
    const {merge}=await r.json() as {merge:TagMerge};
    assert.deepEqual(Object.keys(merge).sort(),['affectedCount','id','mergedAt','sourceTags','targetTag']);
    assert.equal(merge.affectedCount,4);
    assert.equal(merge.targetTag.id,target.id);
    assert.deepEqual(merge.sourceTags.map(t=>[t.id,t.revision,t.color]),[[s1.id,1,null],[s2.id,2,'#ff0000']]);
    // Replaying the same confirmation cannot merge twice.
    await expectError(await commit(p3.token),410,'TAG_MERGED');

    // Old tags no longer active; associations unioned once onto the survivor; homonym untouched; no content deleted.
    const tags=(await (await api.call('GET','/api/tags')).json() as {tags:Tag[]}).tags;
    assert.deepEqual(tags.map(t=>t.id).sort(),[target.id,homonym.id,scoped.id].sort());
    const saved=await snapshot();
    assert.equal(saved.associations.some(a=>a.tagId===s1.id||a.tagId===s2.id),false);
    assert.deepEqual(saved.associations.filter(a=>a.tagId===target.id).map(a=>a.kind+':'+a.targetId).sort(),
      ['course:'+c1.id,'domain:'+d2.id,'module:'+mod.id,'notion:'+notion.id].sort());
    assert.deepEqual(saved.associations.filter(a=>a.tagId===homonym.id).map(a=>a.targetId),[mod.id]);
    const contents=await (await api.call('GET','/api/tags/'+target.id+'/contents')).json() as {total:number};
    assert.equal(contents.total,4);
    assert.equal((await api.call('GET','/api/domains/'+d1.id+'/courses/'+c1.id+'/sections/'+sec.id+'/notions/'+notion.id)).status,200);
    assert.equal((await api.call('GET','/api/domains/'+d2.id)).status,200);

    // A filter on a removed source explains where it went.
    const gone=await expectError(await api.call('GET','/api/tags/'+s1.id+'/contents'),410,'TAG_MERGED');
    assert.deepEqual(gone.mergedInto,{mergeId:merge.id,tagId:target.id,label:'Dérivée'});
    assert.match(gone.message,/Derivee.*Dérivée/);
    await expectError(await api.call('GET','/api/tags/'+s2.id),410,'TAG_MERGED');
    await expectError(await api.call('PATCH','/api/tags/'+s2.id,{label:'x',expectedRevision:2}),410,'TAG_MERGED');
    await expectError(await api.call('PUT','/api/tag-associations/'+notionPath.replace('?','/'+s1.id+'?')),410,'TAG_MERGED');
    await expectError(await bad({sourceTagIds:[s1.id],targetTagId:homonym.id}),410,'TAG_MERGED');
    // Existing tag routes keep working.
    assert.equal((await api.call('PATCH','/api/tags/'+target.id,{description:'Analyse',expectedRevision:1})).status,200);

    // History survives a reopen and keeps the target as saved at merge time.
    await api.close();
    api=await start(root);
    const history=(await (await api.call('GET','/api/tag-merges')).json() as {merges:TagMerge[]}).merges;
    assert.deepEqual(history,[merge]);
    assert.equal(history[0]!.targetTag.description,'');
    await expectError(await api.call('GET','/api/tags/'+s1.id+'/contents'),410,'TAG_MERGED');

    // A later merge of the survivor: the consumed ID points to the current active tag.
    const p4=await preview([target.id],homonym.id);
    assert.equal((await api.call('POST','/api/tag-merges',{sourceTagIds:[target.id],targetTagId:homonym.id,token:p4.token,confirm:true})).status,201);
    const chained=await expectError(await api.call('GET','/api/tags/'+s1.id+'/contents'),410,'TAG_MERGED');
    assert.deepEqual(chained.mergedInto,{mergeId:merge.id,tagId:homonym.id,label:'Dérivée'});
    const later=(await (await api.call('GET','/api/tag-merges')).json() as {merges:TagMerge[]}).merges;
    assert.deepEqual(later.map(m=>m.targetTag.id),[homonym.id,target.id]);
  }finally{await api.close();await rm(root,{force:true,recursive:true});}
});

test('tag merge refuses an incomplete impact preview and corrupted history',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tag-merge-limit-'));
  try{
    const domains=[randomUUID(),randomUUID()];
    let renamed=false,removed=false;
    const library:TagLibrary={
      domains:{async list(){return domains.filter((_,i)=>!removed||i===0).map((id,i)=>({id,name:(renamed?'Renommé ':'D')+i}));}},
      courses:{async list(){return [];}},structure:{async list(){return [];}},notions:{async list(){return [];}},
    };
    const now=new Date().toISOString();
    const tag=(label:string):Tag=>({id:randomUUID(),label,description:'',color:null,scope:{kind:'global'},revision:1,createdAt:now,updatedAt:now});
    const a=tag('A'),b=tag('B');
    await mkdir(join(root,'tags'),{mode:0o700});
    const file=join(root,'tags','library.json');
    await writeFile(file,JSON.stringify({schemaVersion:1,tags:[a,b],
      associations:domains.map(id=>({kind:'domain',targetId:id,tagId:a.id}))}),{mode:0o600});
    const store=await makeTagStore(root,async()=>undefined,library,{maxItems:1,maxStoreReads:10});
    await assert.rejects(store.previewMerge({sourceTagIds:[a.id],targetTagId:b.id}),{code:'TAG_MERGE_PREVIEW_INCOMPLETE'});
    const full=await makeTagStore(root,async()=>undefined,library);
    const p=await full.previewMerge({sourceTagIds:[a.id],targetTagId:b.id});
    assert.equal(p.affectedCount,2);
    await assert.rejects(store.merge({sourceTagIds:[a.id],targetTagId:b.id,token:p.token,confirm:true}),{code:'TAG_MERGE_PREVIEW_INCOMPLETE'});
    assert.equal((await full.list()).length,2);
    renamed=true;
    await assert.rejects(full.merge({sourceTagIds:[a.id],targetTagId:b.id,token:p.token,confirm:true}),{code:'TAG_MERGE_STALE'});
    removed=true;
    await assert.rejects(full.previewMerge({sourceTagIds:[a.id],targetTagId:b.id}),{code:'TAG_MERGE_PREVIEW_INCOMPLETE'});
    assert.equal((await full.list()).length,2);

    // A consumed ID that reappears as an active tag makes the snapshot unreadable rather than ambiguous.
    await writeFile(file,JSON.stringify({schemaVersion:1,tags:[a,b],associations:[],
      merges:[{id:randomUUID(),targetTag:b,sourceTags:[a],affectedCount:0,mergedAt:now}]}),{mode:0o600});
    await assert.rejects(full.list(),{code:'TAGS_UNREADABLE'});
  }finally{await rm(root,{force:true,recursive:true});}
});
