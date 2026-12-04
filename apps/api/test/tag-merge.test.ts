import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import type { TaggedContent } from '../src/tag-catalog.ts';
import type { Tag, TagMerge } from '../src/tags.ts';

async function start(root:string){
  const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  return {
    call:(method:string,path:string,body?:unknown)=>fetch(base+path,{
      method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
    }),
    close:async()=>await new Promise<void>((resolve,reject)=>{
      server.close(error=>error?reject(error):resolve());
      server.closeAllConnections();
    }),
  };
}
type Preview={target:Tag;sources:Tag[];targetLabel:string;affectedCount:number;duplicateCount:number;contents:TaggedContent[];token:string};
async function value<T>(res:Response,status:number):Promise<T>{
  const body=await res.json();
  assert.equal(res.status,status,JSON.stringify(body));return body as T;
}
async function error(res:Response,status:number,code:string){assert.equal((await value<{error:{code:string}}>(res,status)).error.code,code);}
const tags='/api/tags';
const previewPath=tags+'/merge/preview';
const mergePath=tags+'/merge';
const historyPath=tags+'/merges';
const global={kind:'global'} as const;

test('previews exact identities, confirms atomically, preserves contents, and resolves retired filters through persisted history',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tag-merge-http-'));
  let api=await start(root);
  const domain=async(name:string)=>(await value<{domain:{id:string;name:string}}>(
    await api.call('POST','/api/domains',{name}),201)).domain;
  const makeTag=async(label:string,description:string)=>(await value<{tag:Tag}>(
    await api.call('POST',tags,{label,description,scope:global}),201)).tag;
  const link=async(d:string,t:string)=>value(await api.call('PUT','/api/tag-associations/domain/'+d+'/'+t),200);
  const getFilter=async(t:string)=>value<{tag:Tag;contents:TaggedContent[];mergedFrom?:{id:string;label:string}}>(
    await api.call('GET',tags+'/'+t+'/contents'),200);
  const count=async()=>value<{tags:Tag[];usage:Record<string,{count:number}>}>(await api.call('GET',tags),200);
  const getPreview=async(body:unknown)=>(await value<{preview:Preview}>(await api.call('POST',previewPath,body),200)).preview;
  try{
    const first=await domain('Informatique'),second=await domain('Bases de données');
    const third=await domain('Géographie');
    const target=await makeTag('Java','Langage');
    const old=await makeTag('Java','Langage JVM');
    const synonym=await makeTag('Langage Java','Langage de programmation');
    const excluded=await makeTag('Java','Île indonésienne');
    await link(first.id,target.id);await link(first.id,old.id);await link(first.id,synonym.id);
    await link(second.id,old.id);await link(third.id,excluded.id);
    const choice={targetId:target.id,sourceIds:[old.id,synonym.id],targetLabel:'Java/JVM'};
    const preview=await getPreview(choice);
    assert.equal(preview.target.id,target.id);
    assert.deepEqual(new Set(preview.sources.map(t=>t.id)),new Set(choice.sourceIds));
    assert.deepEqual(new Set(preview.contents.map(c=>c.id)),new Set([first.id,second.id]));
    assert.equal(preview.affectedCount,2);
    assert.equal(preview.duplicateCount,2);
    assert.equal((await count()).tags.length,4); // Cancelling leaves the live library untouched.
    assert.deepEqual(await value(await api.call('GET',historyPath),200),{merges:[]});
    await error(await api.call('POST',mergePath,{...choice,token:preview.token,confirm:false}),400,'INVALID_TAG_FIELDS');
    await error(await api.call('POST',mergePath,{...choice,token:'a'.repeat(64),confirm:true}),409,'STALE_TAG_MERGE');

    const results=await Promise.all([
      api.call('POST',mergePath,{...choice,token:preview.token,confirm:true}),
      api.call('POST',mergePath,{...choice,token:preview.token,confirm:true}),
    ]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const accepted=await value<{tag:Tag;merge:TagMerge}>(results.find(r=>r.ok)!,200);
    assert.equal(accepted.tag.id,target.id);
    assert.equal(accepted.tag.revision,2);
    assert.equal(accepted.tag.scope.kind,'global');
    assert.equal(accepted.tag.label,'Java/JVM');
    assert.equal(accepted.tag.description,target.description);
    assert.equal(accepted.merge.duplicateCount,2);
    const list=await count();
    assert.deepEqual(list.tags.map(t=>t.id),[target.id,excluded.id]);
    assert.equal(list.usage[target.id]?.count,2);
    assert.deepEqual((await getFilter(excluded.id)).contents.map(c=>c.id),[third.id]);
    assert.deepEqual((await getFilter(old.id)).mergedFrom,{id:old.id,label:old.label});
    assert.equal((await getFilter(old.id)).tag.id,target.id);
    await value(await api.call('GET','/api/domains/'+first.id),200);
    await value(await api.call('GET','/api/domains/'+second.id),200);

    await api.close();api=await start(root);
    assert.equal((await lstat(join(root,'tags','library.json'))).mode&0o777,0o600);
    const history=await value<{merges:TagMerge[]}>(await api.call('GET',historyPath),200);
    assert.deepEqual(history.merges,[accepted.merge]);
    assert.equal((await getFilter(synonym.id)).tag.id,target.id);

    const latest=await makeTag('JVM','Final révisé');
    const next={targetId:latest.id,sourceIds:[target.id]};
    const p2=await getPreview(next);
    await value(await api.call('POST',mergePath,{...next,confirm:true,token:p2.token}),200);
    assert.equal((await getFilter(old.id)).tag.id,latest.id);
    await value(await api.call('DELETE',tags+'/'+latest.id+'?expectedRevision=2'),200);
    await error(await api.call('GET',tags+'/'+old.id+'/contents'),410,'TAG_MERGED');
    const finalHistory=await value<{merges:TagMerge[]}>(await api.call('GET',historyPath),200);
    assert.equal(finalHistory.merges.length,2);
  }finally{await api.close();await rm(root,{force:true,recursive:true});}
});

test('rejects stale previews, identity conflicts and incompatible scopes without altering the library',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tag-merge-guard-'));
  let api=await start(root);
  try{
    const createDomain=async(name:string)=>(await value<{domain:{id:string}}>(
      await api.call('POST','/api/domains',{name}),201)).domain.id;
    const d1=await createDomain('Informatique'),d2=await createDomain('Géographie');
    const post=async(label:string,scope:Tag['scope'])=>(await value<{tag:Tag}>(
      await api.call('POST',tags,{label,scope}),201)).tag.id;
    const t1=await post('Cible',global),s1=await post('Source',{kind:'domain',domainId:d1});
    const s2=await post('Source',{kind:'domain',domainId:d2});
    const choice={targetId:t1,sourceIds:[s1,s2]};
    await error(await api.call('POST',previewPath,{targetId:s1,sourceIds:[s2]}),409,'TAG_MERGE_SCOPE_MISMATCH');
    await error(await api.call('POST',previewPath,{targetId:s1,sourceIds:[t1]}),409,'TAG_MERGE_SCOPE_MISMATCH');
    await error(await api.call('POST',previewPath,{targetId:t1,sourceIds:[t1]}),400,'INVALID_TAG_FIELDS');
    await error(await api.call('POST',previewPath,{targetId:t1,sourceIds:[s1,s1]}),400,'INVALID_TAG_FIELDS');
    const conflict=await post('Conflictuel',global);
    await error(await api.call('POST',previewPath,{...choice,targetLabel:'Conflictuel'}),409,'DUPLICATE_TAG');
    const getToken=async()=>(await value<{preview:Preview}>(await api.call('POST',previewPath,choice),200)).preview.token;
    let token=await getToken();
    await value(await api.call('PUT','/api/tag-associations/domain/'+d1+'/'+s1),200);
    await error(await api.call('POST',mergePath,{...choice,confirm:true,token}),409,'STALE_TAG_MERGE');
    token=await getToken();
    await value(await api.call('PATCH','/api/domains/'+d1,{expectedRevision:1,name:'Informatique renommée'}),200);
    await error(await api.call('POST',mergePath,{...choice,confirm:true,token}),409,'STALE_TAG_MERGE');
    token=await getToken();
    await value(await api.call('PATCH',tags+'/'+t1,{expectedRevision:1,color:'#335577'}),200);
    await error(await api.call('POST',mergePath,{...choice,confirm:true,token}),409,'STALE_TAG_MERGE');
    token=await getToken();
    await api.close();api=await start(root);
    await error(await api.call('POST',mergePath,{...choice,confirm:true,token}),409,'STALE_TAG_MERGE');
    assert.deepEqual(await value(await api.call('GET',historyPath),200),{merges:[]});
    const list=await value<{tags:Tag[]}>(await api.call('GET',tags),200);
    assert.deepEqual(list.tags.map(tag=>tag.id),[t1,s1,s2,conflict]);
  }finally{await api.close();await rm(root,{force:true,recursive:true});}
});
