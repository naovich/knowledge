import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import { resolveTagContents, type TagContents, type TagLibrary } from '../src/tag-contents.ts';
import type { Tag } from '../src/tags.ts';

async function start(root:string){
  // No S2/S3 ports configured and S1 unreachable: the filter must answer from local stores only.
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

test('GET /api/tags/:tagId/contents filters by exact tag and target IDs, never by label',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-tag-contents-test-'));
  const api=await start(root);
  const post=async<T={id:string;name:string}>(path:string,data:unknown,key:string)=>{
    const r=await api.call('POST',path,data);
    assert.equal(r.status,201,path);
    return (await r.json() as Record<string,T>)[key]!;
  };
  const contents=async(tagId:string)=>{
    const r=await api.call('GET','/api/tags/'+tagId+'/contents');
    assert.equal(r.status,200);
    return await r.json() as TagContents;
  };
  const error=async(r:Response,status:number,code:string)=>{
    assert.equal(r.status,status);
    assert.equal((await r.json() as {error:{code:string}}).error.code,code);
  };
  const tagIt=async(target:string,tagId:string)=>assert.equal((await api.call('PUT','/api/tag-associations/'+target.replace('?','/'+tagId+'?'))).status,200);
  try{
    // Two homonym domains, courses, sections and notions in distinct branches.
    const d1=await post('/api/domains',{name:'Sciences'},'domain');
    const d2=await post('/api/domains',{name:'Sciences bis'},'domain');
    const c1=await post('/api/domains/'+d1.id+'/courses',{name:'Physique',level:'beginner'},'course');
    const c2=await post('/api/domains/'+d2.id+'/courses',{name:'Physique',level:'beginner'},'course');
    const tree=async(d:string,c:string)=>{
      const s='/api/domains/'+d+'/courses/'+c+'/structure';
      const mod=await post(s,{kind:'module',name:'Forces',parentId:c},'node');
      const chap=await post(s,{kind:'chapter',name:'Mouvement',parentId:mod.id},'node');
      const sec=await post(s,{kind:'section',name:'Vecteurs',parentId:chap.id},'node');
      const notion=await post('/api/domains/'+d+'/courses/'+c+'/sections/'+sec.id+'/notions',{name:'Force'},'notion');
      return {mod,chap,sec,notion};
    };
    const t1=await tree(d1.id,c1.id),t2=await tree(d2.id,c2.id);
    const q=(d:string,c:string,s?:string)=>'?domainId='+d+'&courseId='+c+(s?'&sectionId='+s:'');

    // Homonym tags: same label, distinct identity.
    const a=await post<Tag>('/api/tags',{label:'À revoir',scope:{kind:'global'}},'tag');
    const b=await post<Tag>('/api/tags',{label:'À revoir',scope:{kind:'global'},description:'Examen'},'tag');
    const empty=await post<Tag>('/api/tags',{label:'À revoir',scope:{kind:'domain',domainId:d1.id}},'tag');

    await tagIt('notion/'+t1.notion.id+q(d1.id,c1.id,t1.sec.id),a.id);
    await tagIt('module/'+t1.mod.id+q(d1.id,c1.id),a.id);
    await tagIt('course/'+c1.id+'?domainId='+d1.id,a.id);
    await tagIt('notion/'+t2.notion.id+q(d2.id,c2.id,t2.sec.id),b.id);
    await tagIt('domain/'+d2.id+'?',b.id);
    await tagIt('section/'+t2.sec.id+q(d2.id,c2.id),b.id);
    // Multi-tag: the first notion is also tagged with b.
    await tagIt('notion/'+t1.notion.id+q(d1.id,c1.id,t1.sec.id),b.id);

    // Stale associations: unknown notion ID, and a real module ID stored under the wrong kind.
    const file=join(root,'tags','library.json');
    const snapshot=JSON.parse(await readFile(file,'utf8')) as {associations:unknown[]};
    snapshot.associations.push({kind:'notion',targetId:randomUUID(),tagId:a.id},{kind:'chapter',targetId:t1.mod.id,tagId:a.id});
    await writeFile(file,JSON.stringify(snapshot),{mode:0o600});
    const before=await readFile(file,'utf8');

    const ra=await contents(a.id);
    assert.deepEqual(Object.keys(ra).sort(),['complete','items','limitation','tag','total']);
    assert.equal(JSON.stringify(ra).includes('mastery'),false);
    assert.equal(ra.tag.id,a.id);
    assert.equal(ra.complete,true);
    assert.equal(ra.limitation,null);
    assert.equal(ra.total,3);
    const d1Ctx={kind:'domain',id:d1.id,name:'Sciences'},c1Ctx={kind:'course',id:c1.id,name:'Physique'};
    assert.deepEqual(ra.items,[
      {target:{kind:'course',id:c1.id,domainId:d1.id},name:'Physique',context:[d1Ctx]},
      {target:{kind:'module',id:t1.mod.id,domainId:d1.id,courseId:c1.id},name:'Forces',context:[d1Ctx,c1Ctx]},
      {target:{kind:'notion',id:t1.notion.id,domainId:d1.id,courseId:c1.id,sectionId:t1.sec.id},name:'Force',context:[
        d1Ctx,c1Ctx,{kind:'module',id:t1.mod.id,name:'Forces'},{kind:'chapter',id:t1.chap.id,name:'Mouvement'},
        {kind:'section',id:t1.sec.id,name:'Vecteurs'}]},
    ]);

    const rb=await contents(b.id);
    assert.equal(rb.tag.id,b.id);
    assert.deepEqual(new Set(rb.items.map(i=>i.target.kind+':'+i.target.id)),new Set([
      'notion:'+t1.notion.id,'domain:'+d2.id,'section:'+t2.sec.id,'notion:'+t2.notion.id,
    ]));
    assert.deepEqual(rb.items.find(i=>i.target.kind==='domain')!.context,[]);
    assert.equal(rb.total,4);
    // Homonym notion from the other branch never leaks into tag a.
    assert.equal(ra.items.some(i=>i.target.id===t2.notion.id),false);

    const re=await contents(empty.id);
    assert.deepEqual({...re,tag:re.tag.id},{tag:empty.id,items:[],total:0,complete:true,limitation:null});

    // Strictly read-only.
    assert.equal(await readFile(file,'utf8'),before);

    await error(await api.call('GET','/api/tags/'+randomUUID()+'/contents'),404,'TAG_NOT_FOUND');
    await error(await api.call('GET','/api/tags/'+a.id+'/contents?label=À%20revoir'),400,'INVALID_TAG_FIELDS');
    assert.equal((await api.call('DELETE','/api/tags/'+a.id+'?expectedRevision=1')).status,200);
    await error(await api.call('GET','/api/tags/'+a.id+'/contents'),404,'TAG_NOT_FOUND');
    // Deleting the homonym does not affect the other tag's result.
    assert.deepEqual((await contents(b.id)).items.map(i=>i.target.id),rb.items.map(i=>i.target.id));
  }finally{await api.close();await rm(root,{force:true,recursive:true});}
});

function fakeLibrary(domains:number,coursesPer:number,sectionsPer:number){
  const reads:string[]=[];
  const ids=new Map<string,string>();
  const id=(key:string)=>{if(!ids.has(key))ids.set(key,randomUUID());return ids.get(key)!;};
  const library:TagLibrary={
    domains:{async list(){reads.push('domains');return Array.from({length:domains},(_,i)=>({id:id('d'+i),name:'Même nom'}));}},
    courses:{async list(d){reads.push('courses:'+d);
      const di=[...ids].find(([,v])=>v===d)![0];
      return Array.from({length:coursesPer},(_,i)=>({id:id(di+'c'+i),name:'Même nom'}));}},
    structure:{async list(_d,c){reads.push('structure:'+c);
      const ci=[...ids].find(([,v])=>v===c)![0];
      return Array.from({length:sectionsPer},(_,i)=>({id:id(ci+'s'+i),parentId:c,kind:'section' as const,name:'Même nom',position:i}));}},
    notions:{async list(_d,_c,s){reads.push('notions:'+s);
      const si=[...ids].find(([,v])=>v===s)![0];
      return [{id:id(si+'n'),name:'Même nom'}];}},
  };
  return {library,reads,id};
}
const tag={id:randomUUID(),label:'t',description:'',color:null,scope:{kind:'global'},revision:1,createdAt:'',updatedAt:''} as Tag;

test('resolver stops reading once every associated ID is found and skips unneeded levels',async()=>{
  const {library,reads,id}=fakeLibrary(3,3,3);
  await library.domains.list();
  for(const d of [0,1,2])for(const c of [0,1,2])for(const s of [0,1,2])id('d'+d+'c'+c+'s'+s+'n');
  reads.length=0;
  const onlyDomain=await resolveTagContents(library,tag,[{kind:'domain',targetId:id('d1')}]);
  assert.deepEqual(onlyDomain.items.map(i=>i.target),[{kind:'domain',id:id('d1')}]);
  assert.deepEqual(reads,['domains']);
  reads.length=0;
  const first=await resolveTagContents(library,tag,[{kind:'notion',targetId:id('d0c0s0n')}]);
  assert.equal(first.total,1);
  assert.deepEqual(reads,['domains','courses:'+id('d0'),'structure:'+id('d0c0'),'notions:'+id('d0c0s0')]);
  reads.length=0;
  const none=await resolveTagContents(library,tag,[]);
  assert.deepEqual([none.items,none.complete,reads],[[],true,[]]);
});

test('resolver exposes caps instead of silently truncating',async()=>{
  const {library,id}=fakeLibrary(2,2,2);
  await library.domains.list();
  const refs=[0,1].flatMap(d=>[0,1].map(c=>({kind:'course' as const,targetId:id('d'+d+'c'+c)})));
  const capped=await resolveTagContents(library,tag,refs,{maxItems:3,maxStoreReads:100});
  assert.equal(capped.complete,false);
  assert.equal(capped.limitation?.code,'TAG_CONTENTS_ITEM_LIMIT');
  assert.equal(capped.total,3);
  const exact=await resolveTagContents(library,tag,refs,{maxItems:4,maxStoreReads:100});
  assert.deepEqual([exact.complete,exact.total],[true,4]);
  const scan=await resolveTagContents(library,tag,[...refs,{kind:'notion',targetId:randomUUID()}],{maxItems:100,maxStoreReads:2});
  assert.equal(scan.complete,false);
  assert.equal(scan.limitation?.code,'TAG_CONTENTS_SCAN_LIMIT');
  // domains + first domain's courses fit the budget; the cap is hit before the first course's structure.
  assert.deepEqual(scan.items.map(i=>i.target.id),[id('d0c0')]);
});
