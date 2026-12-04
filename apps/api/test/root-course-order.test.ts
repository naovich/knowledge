import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,readFile,rm,stat,writeFile } from 'node:fs/promises';
import { request,type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Domain } from '../src/domains.ts';
import type { Course } from '../src/courses.ts';
import { makeApi } from '../src/server.ts';

const id=(n:number)=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789012';
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'knowledge-root-course-order-'));
  let server:Server|undefined,port=0;
  async function stop(){
    if(server?.listening){
      const current=server;
      await new Promise<void>(resolve=>{current.close(()=>resolve());current.closeAllConnections();});
    }
  }
  async function restart(){
    await stop();
    server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    port=(server.address() as AddressInfo).port;
  }
  async function cleanup(){await stop();await rm(root,{force:true,recursive:true});}
  try{
    await restart();
    const call=(method:string,path:string,body?:unknown)=>fetch('http://127.0.0.1:'+port+path,{
      method,...(body===undefined?{}:{headers:{'content-type':'application/json; charset=utf-8'},body:JSON.stringify(body)}),
    });
    async function post<T={id:string}>(path:string,body:unknown,field:string){
      const result=await call('POST',path,body);
      assert.equal(result.status,201);
      return (await result.json() as Record<string,T>)[field]!;
    }
    const addDomain=(name:string)=>post<Domain>('/api/domains',{name,description:'Contexte de '+name},'domain');
    const [a,b,c]=await (async()=>[await addDomain('Sciences'),await addDomain('Mathématiques'),await addDomain('Art')])();
    const courses='/api/domains/'+a!.id+'/courses',foreignCourses='/api/domains/'+b!.id+'/courses';
    const add=(name:string)=>post<Course>(courses,{name,level:'beginner',goal:'But de '+name},'course');
    const [one,two,three]=[await add('Acoustique'),await add('Lumière'),await add('Astronomie')] as const;
    const foreign=await post<Course>(foreignCourses,{name:'Algèbre',level:'beginner'},'course');
    const structure=courses+'/'+one.id+'/structure';
    const module=await post(structure,{kind:'module',parentId:one.id,name:'Ondes'},'node');
    await post(structure,{kind:'chapter',parentId:module.id,name:'Fréquences'},'node');
    return {root,port,call,post,cleanup,restart,a:a!,b:b!,c:c!,one,two,three,foreign,courses,foreignCourses,structure};
  }catch(error){await cleanup();throw error;}
}
const rows=async<T>(response:Response,field:string)=>{
  assert.equal(response.status,200);
  return (await response.json() as Record<string,T[]>)[field]!;
};
async function error(response:Response,status:number,code:string){
  assert.equal(response.status,status);
  assert.equal((await response.json() as {error:{code:string}}).error.code,code);
}

test('reorders domains at root and courses in one existing domain, preserving snapshots and identities after restart',async()=>{
  const f=await fixture();
  try{
    const domainFile=join(f.root,'domains','index.json'),courseFile=join(f.root,'courses',f.a.id+'.json');
    const domains=[f.c,f.b,f.a],courses=[f.three,f.two,f.one];
    const domainIds=domains.map(row=>row.id),courseIds=courses.map(row=>row.id);
    // Real historical file format may omit revision; moving it must not materialize that field.
    const {revision:_historicalDefault,...legacy}=f.two;
    await writeFile(courseFile,JSON.stringify({schemaVersion:1,courses:[f.three,legacy,f.one]}));
    const structure=await (await f.call('GET',f.structure)).json();
    const domainBytes=await readFile(domainFile),courseBytes=await readFile(courseFile);
    const beforeDomainInode=(await stat(domainFile)).ino,beforeCourseInode=(await stat(courseFile)).ino;
    assert.deepEqual(await rows<Domain>(await f.call('PATCH','/api/domains/order',{expectedOrder:domainIds,orderedIds:domainIds}),'domains'),domains);
    assert.deepEqual(await rows<Course>(await f.call('PATCH',f.courses+'/order',{expectedOrder:courseIds,orderedIds:courseIds}),'courses'),courses);
    assert.deepEqual(await readFile(domainFile),domainBytes);
    assert.deepEqual(await readFile(courseFile),courseBytes);
    assert.equal((await stat(domainFile)).ino,beforeDomainInode);
    assert.equal((await stat(courseFile)).ino,beforeCourseInode);

    const rootOrder=[f.a,f.c,f.b],courseOrder=[f.two,f.one,f.three];
    assert.deepEqual(await rows<Domain>(await f.call('PATCH','/api/domains/order',{expectedOrder:domainIds,orderedIds:rootOrder.map(row=>row.id)}),'domains'),rootOrder);
    assert.deepEqual(await rows<Course>(await f.call('PATCH',f.courses+'/order',{expectedOrder:courseIds,orderedIds:courseOrder.map(row=>row.id)}),'courses'),courseOrder);
    assert.deepEqual(JSON.parse(await readFile(courseFile,'utf8')).courses,[legacy,f.one,f.three]);
    await f.restart();
    assert.deepEqual(await rows<Domain>(await f.call('GET','/api/domains'),'domains'),rootOrder);
    assert.deepEqual(await rows<Course>(await f.call('GET',f.courses),'courses'),courseOrder);
    assert.deepEqual(await rows<Course>(await f.call('GET',f.foreignCourses),'courses'),[f.foreign]);
    assert.deepEqual(await (await f.call('GET',f.structure)).json(),structure);
  }finally{await f.cleanup();}
});

test('rejects invalid permutations, foreign courses, missing parents and stale concurrent requests on both routes',async()=>{
  const f=await fixture();
  try{
    const groups=[
      {path:'/api/domains/order',field:'domains',scope:'DOMAIN',items:[f.c,f.b,f.a],foreign:id(500)},
      {path:f.courses+'/order',field:'courses',scope:'COURSE',items:[f.three,f.two,f.one],foreign:f.foreign.id},
    ];
    await error(await f.call('PATCH','/api/domains/'+id(123)+'/courses/order',{expectedOrder:[],orderedIds:[]}),404,'DOMAIN_NOT_FOUND');
    for(const {path,field,scope,items,foreign} of groups){
      const base=items.map(row=>row.id);
      for(const orderedIds of [[foreign,...base.slice(1)],[base[0],base[0],base[2]],base.slice(1)]){
        await error(await f.call('PATCH',path,{expectedOrder:base,orderedIds}),400,'INVALID_'+scope+'_ORDER');
      }
      const wrong=[foreign,...base.slice(1)];
      await error(await f.call('PATCH',path,{expectedOrder:wrong,orderedIds:wrong}),409,'STALE_'+scope+'_ORDER');
      await error(await f.call('PATCH',path,{expectedOrder:base,orderedIds:base,transferTo:f.b.id}),400,'INVALID_'+scope+'_ORDER');
      await error(await f.call('PATCH',path,{orderedIds:'x'.repeat(49*1024)}),413,scope+'_ORDER_BODY_TOO_LARGE');
      await error(await f.call('GET',path),404,'NOT_FOUND');
      const attempts=await Promise.all([[base[1],base[0],base[2]],[base[2],base[1],base[0]]].map(
        orderedIds=>f.call('PATCH',path,{expectedOrder:base,orderedIds}),
      ));
      const winners=attempts.filter(response=>response.status===200),losers=attempts.filter(response=>response.status===409);
      assert.equal(winners.length,1);assert.equal(losers.length,1);
      await error(losers[0]!,409,'STALE_'+scope+'_ORDER');
      const winner=await rows<{id:string}>(winners[0]!,field);
      assert.deepEqual(await rows(await f.call('GET',path.slice(0,-6)),field),winner);
      assert.deepEqual([...winner].sort((a,b)=>a.id.localeCompare(b.id)),[...items].sort((a,b)=>a.id.localeCompare(b.id)));
    }
  }finally{await f.cleanup();}
});

test('accepts 500 exact records, rejects over-capacity and bounds chunked UTF-8 before parsing',async()=>{
  const f=await fixture();
  try{
    const courseFile=join(f.root,'courses',f.a.id+'.json');
    const many=Array.from({length:501},(_,n)=>({...f.one,id:id(n+1),name:'Cours '+n}));
    const path=f.courses+'/order',ids=many.slice(0,500).map(row=>row.id);
    await writeFile(courseFile,JSON.stringify({schemaVersion:1,courses:many.slice(0,500)}));
    assert.deepEqual((await rows<Course>(await f.call('PATCH',path,{expectedOrder:ids,orderedIds:[...ids].reverse()}),'courses')).map(row=>row.id),
      [...ids].reverse());
    const bytes=Buffer.from(JSON.stringify({schemaVersion:1,courses:many}));
    await writeFile(courseFile,bytes);
    await error(await f.call('PATCH',path,{expectedOrder:ids,orderedIds:ids}),409,'COURSE_ORDER_CAPACITY');
    async function chunked(chunks:Buffer[]){
      return await new Promise<{status?:number;body:{error:{code:string}}}>((resolve,reject)=>{
        const req=request({host:'127.0.0.1',port:f.port,path,method:'PATCH',headers:{'content-type':'application/json'}},response=>{
          const parts:Buffer[]=[];
          response.on('data',(part:Buffer)=>parts.push(part));response.on('error',reject);
          response.on('end',()=>resolve({status:response.statusCode,body:JSON.parse(Buffer.concat(parts).toString())}));
        });
        req.on('error',reject);
        for(const chunk of chunks)req.write(chunk);
        req.end();
      });
    }
    const invalid=await chunked([Buffer.from([0x22,0xff]),Buffer.from([0x22])]);
    assert.equal(invalid.status,400);
    assert.equal(invalid.body.error.code,'INVALID_COURSE_ORDER');
    const oversized=await chunked([Buffer.alloc(32*1024,0x20),Buffer.alloc(17*1024,0x20)]);
    assert.equal(oversized.status,413);
    assert.equal(oversized.body.error.code,'COURSE_ORDER_BODY_TOO_LARGE');
    assert.deepEqual(await readFile(courseFile),bytes);
  }finally{await f.cleanup();}
});
