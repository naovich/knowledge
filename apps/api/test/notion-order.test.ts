import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,readFile,rm,stat,writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeNotionStore,type Notion } from '../src/notions.ts';
import { makeApi } from '../src/server.ts';

const fakeId=(n:number)=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789012';
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'knowledge-notion-order-'));
  const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  const cleanup=async()=>{
    if(server.listening)await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
    await rm(root,{force:true,recursive:true});
  };
  try{
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const port=(server.address() as AddressInfo).port;
    const call=(method:string,path:string,body?:unknown)=>fetch('http://127.0.0.1:'+port+path,{
      method,...(body===undefined?{}:{headers:{'content-type':'application/json; charset=utf-8'},body:JSON.stringify(body)}),
    });
    async function post<T={id:string}>(path:string,body:unknown,key:string){
      const res=await call('POST',path,body);
      assert.equal(res.status,201);
      return (await res.json() as Record<string,T>)[key]!;
    }
    const {id:domainId}=await post('/api/domains',{name:'Physique'},'domain');
    const domain='/api/domains/'+domainId;
    const {id:courseId}=await post(domain+'/courses',{name:'Mécanique',level:'beginner'},'course');
    const course=domain+'/courses/'+courseId,structure=course+'/structure';
    const module=await post(structure,{kind:'module',parentId:courseId,name:'Énergie'},'node');
    const chapter=await post(structure,{kind:'chapter',parentId:module.id,name:'Forces'},'node');
    const {id:sectionId}=await post(structure,{kind:'section',parentId:chapter.id,name:'Dynamique'},'node');
    const other=await post(structure,{kind:'section',parentId:chapter.id,name:'Ondes'},'node');
    const path=(id:string)=>course+'/sections/'+id+'/notions';
    const collection=path(sectionId),otherCollection=path(other.id);
    const snapshot=join(root,'notions',[domainId,courseId,sectionId].join('-')+'.json');
    return {root,port,call,post,cleanup,collection,otherCollection,domainId,courseId,sectionId,snapshot};
  }catch(error){await cleanup();throw error;}
}
const notions=async(response:Response)=>{
  assert.equal(response.status,200);
  return ((await response.json()) as {notions:Notion[]}).notions;
};
async function error(response:Response,status:number,code:string){
  assert.equal(response.status,status);
  assert.equal((await response.json() as {error:{code:string}}).error.code,code);
}

test('reorders only the addressed section on real API, retaining exact notions, tags, links and book origins',async()=>{
  const f=await fixture();
  try{
    const origin={sourceId:fakeId(100),version:'a'.repeat(64),segmentId:'p3',label:'Chapitre de test',page:3};
    // Seed a synthetic already-verified book origin using the ordinary storage interface.
    const store=await makeNotionStore(f.root,async()=>{});
    const fromBook=await store.createFromBook(f.domainId,f.courseId,f.sectionId,
      {name:'Notion du livre',sources:[{kind:'book',label:'Livre fictif',locator:'p. 3'}]},async()=>origin);
    const text=await f.post<Notion>(f.collection,{name:'Notion textuelle',blocks:[{kind:'paragraph',text:'Texte fictif'}]},'notion');
    const foreign=await f.post<Notion>(f.otherCollection,{name:'Notion séparée'},'notion');
    const edit=await f.call('PATCH',f.collection+'/'+text.id,{expectedRevision:1,definition:'Une définition'});
    assert.equal(edit.status,200);
    const edited=(await edit.json() as {notion:Notion}).notion;
    const linkPath=f.collection+'/'+text.id+'/links';
    const target={domainId:f.domainId,courseId:f.courseId,sectionId:f.sectionId,notionId:fromBook.id};
    assert.equal((await f.call('POST',linkPath,{target,note:'Lien fictif'})).status,201);
    const tag=await f.post('/api/tags',{label:'À relire',scope:{kind:'global'}},'tag');
    const query=new URLSearchParams({domainId:f.domainId,courseId:f.courseId,sectionId:f.sectionId});
    const tagged='/api/tag-associations/notion/'+fromBook.id;
    assert.equal((await f.call('PUT',tagged+'/'+tag.id+'?'+query)).status,200);

    const previous=await notions(await f.call('GET',f.collection));
    assert.deepEqual(previous,[edited,fromBook]);
    const links=(await (await f.call('GET',linkPath)).json());
    const tags=(await (await f.call('GET',tagged+'?'+query)).json());
    const oldOrder=previous.map(item=>item.id),newOrder=[...oldOrder].reverse();
    const beforeStat=await stat(f.snapshot),beforeBytes=await readFile(f.snapshot);
    const noOp=await f.call('PATCH',f.collection+'/order',{expectedOrder:oldOrder,orderedIds:oldOrder});
    assert.deepEqual(await notions(noOp),previous);
    assert.deepEqual(await readFile(f.snapshot),beforeBytes);
    assert.equal((await stat(f.snapshot)).ino,beforeStat.ino);

    const reordered=await f.call('PATCH',f.collection+'/order',{expectedOrder:oldOrder,orderedIds:newOrder});
    assert.deepEqual(await notions(reordered),[fromBook,edited]);
    assert.deepEqual(await notions(await f.call('GET',f.collection)),[fromBook,edited]);
    assert.deepEqual(await notions(await f.call('GET',f.otherCollection)),[foreign]);
    assert.deepEqual(await (await f.call('GET',linkPath)).json(),links);
    assert.deepEqual(await (await f.call('GET',tagged+'?'+query)).json(),tags);
    assert.deepEqual(await store.list(f.domainId,f.courseId,f.sectionId),[fromBook,edited]);
  }finally{await f.cleanup();}
});

test('rejects invalid/notions outside the section, stale concurrent order and oversized input without mutating content',async()=>{
  const f=await fixture();
  try{
    const a=await f.post<Notion>(f.collection,{name:'A'},'notion');
    const b=await f.post<Notion>(f.collection,{name:'B'},'notion');
    const c=await f.post<Notion>(f.collection,{name:'C'},'notion');
    const other=await f.post<Notion>(f.otherCollection,{name:'Ailleurs'},'notion');
    const base=[c.id,b.id,a.id],first=[a.id,b.id,c.id],second=[b.id,c.id,a.id];
    const path=f.collection+'/order';
    const before=await readFile(f.snapshot);
    for(const orderedIds of [[other.id,b.id,a.id],[a.id,a.id,c.id],['gone',b.id,a.id],[a.id,b.id]]){
      await error(await f.call('PATCH',path,{expectedOrder:base,orderedIds}),400,'INVALID_NOTION_ORDER');
    }
    await error(await f.call('PATCH',path,{expectedOrder:base,orderedIds:first,applyTo:f.otherCollection}),400,'INVALID_NOTION_ORDER');
    await error(await f.call('PATCH',path,{expectedOrder:[other.id,b.id,a.id],orderedIds:[a.id,b.id,other.id]}),409,'STALE_NOTION_ORDER');
    await error(await f.call('PATCH',path,{expectedOrder:base,orderedIds:'a'.repeat(49*1024)}),413,'NOTION_ORDER_BODY_TOO_LARGE');
    const malformed=await new Promise<{status?:number;body:unknown}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:f.port,path,method:'PATCH',headers:{'content-type':'application/json'}},res=>{
        const parts:Buffer[]=[];
        res.on('data',(part:Buffer)=>parts.push(part));res.on('error',reject);
        res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(parts).toString())}));
      });
      req.on('error',reject);req.write(Buffer.from([0x22,0xff]));req.end(Buffer.from([0x22]));
    });
    assert.equal(malformed.status,400);
    assert.equal((malformed.body as {error:{code:string}}).error.code,'INVALID_NOTION_ORDER');
    assert.deepEqual(await readFile(f.snapshot),before);
    const replies=await Promise.all([first,second].map(orderedIds=>f.call('PATCH',path,{expectedOrder:base,orderedIds})));
    const winners=replies.filter(response=>response.status===200),losers=replies.filter(response=>response.status===409);
    assert.equal(winners.length,1);assert.equal(losers.length,1);
    await error(losers[0]!,409,'STALE_NOTION_ORDER');
    const winner=await notions(winners[0]!);
    assert.deepEqual(await notions(await f.call('GET',f.collection)),winner);
    assert.deepEqual([...winner].sort((a,b)=>a.name.localeCompare(b.name)),[a,b,c]);
  }finally{await f.cleanup();}
});

test('at most 500 section notions are eligible, and an over-capacity section is untouched',async()=>{
  const f=await fixture();
  try{
    const sample=await f.post<Notion>(f.collection,{name:'Modèle fictif'},'notion');
    const rows=Array.from({length:501},(_,index)=>({...sample,id:fakeId(index+1),name:'Notion '+index}));
    const path=f.collection+'/order',ids=rows.slice(0,500).map(row=>row.id);
    await writeFile(f.snapshot,JSON.stringify({schemaVersion:1,notions:rows.slice(0,500)}));
    const accepted=await notions(await f.call('PATCH',path,{expectedOrder:ids,orderedIds:[...ids].reverse()}));
    assert.equal(accepted.length,500);
    assert.equal(accepted[0]?.id,ids.at(-1));
    const bytes=Buffer.from(JSON.stringify({schemaVersion:1,notions:rows}));
    await writeFile(f.snapshot,bytes);
    await error(await f.call('PATCH',path,{expectedOrder:ids,orderedIds:[...ids].reverse()}),409,'NOTION_ORDER_CAPACITY');
    assert.deepEqual(await readFile(f.snapshot),bytes);
  }finally{await f.cleanup();}
});
