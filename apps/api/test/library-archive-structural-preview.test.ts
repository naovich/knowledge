import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp,readFile,readdir,rm,writeFile } from 'node:fs/promises';
import { createServer,type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join,relative } from 'node:path';
import test from 'node:test';

import { archivePreviewPath } from '../src/library-archive-structural-preview.ts';
import { makeLibraryMovePreviewHandler } from '../src/library-move-preview-http.ts';
import { createLibraryStructuralClock } from '../src/library-structural-clock.ts';
import type { LibraryTree } from '../src/library-tree.ts';
import { makeApi } from '../src/server.ts';

const id=(n:number)=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789012';
const kinds=['domain','course','module','chapter','section','notion'] as const;
type Kind=typeof kinds[number];
type Row={id:string;kind:Kind;name:string};
type Item=Row&{path:Row[]};
type Preview={status:string;target:Item;descendants:Item[];counts:Record<Kind,number>};
const listen=async(s:Server)=>{s.listen(0,'127.0.0.1');await once(s,'listening');return s;};
const close=async(s:Server)=>await new Promise<void>((resolve,reject)=>{
  s.close(error=>error?reject(error):resolve());
  s.closeAllConnections();
});
const client=(s:Server)=>(path:string,method='GET',body?:unknown,headers?:Record<string,string>)=>
  fetch('http://127.0.0.1:'+(s.address() as AddressInfo).port+path,{method,signal:AbortSignal.timeout(5000),redirect:'error',
    headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
const json=async<T>(response:Response,status:number)=>{
  const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data as T;
};
const failure=async(response:Response,status:number,code:string)=>{
  assert.equal((await json<{error:{code:string}}>(response,status)).error.code,code);
};
const pathOf=(kind:Kind,uuid:string)=>archivePreviewPath+'?'+new URLSearchParams({kind,id:uuid});
async function digestTree(directory:string){
  const files=(await readdir(directory,{recursive:true,withFileTypes:true})).map(file=>({
    file,absolute:join(file.parentPath,file.name),
  })).sort((a,b)=>a.absolute.localeCompare(b.absolute));
  return Promise.all(files.map(async({file,absolute})=>[relative(directory,absolute),file.isFile()
    ?createHash('sha256').update(await readFile(absolute)).digest('hex'):'directory']));
}

test('real local API previews all six scoped kinds, treats homonyms separately, and never writes',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'knowledge-archive-impact-'));
  let server:Server|undefined;
  try {
    server=await listen(await makeApi({dataDir:directory,webPort:5173,s1Port:4331}));
    const call=client(server);
    async function hierarchy(domainName:string){
      const {domain}=await json<{domain:Row}>(await call('/api/domains','POST',{name:domainName}),201);
      const courseBase='/api/domains/'+domain.id+'/courses';
      const {course}=await json<{course:Row}>(await call(courseBase,'POST',{name:'Cours homonyme',level:'beginner'}),201);
      const base=courseBase+'/'+course.id;
      const createNode=async(kind:Kind,parentId:string)=>(await json<{node:Row}>(await call(base+'/structure','POST',{kind,name:'Nom homonyme',parentId}),201)).node;
      const module=await createNode('module',course.id);
      const chapter=await createNode('chapter',module.id);
      const section=await createNode('section',chapter.id);
      const {notion}=await json<{notion:Row}>(await call(base+'/sections/'+section.id+'/notions','POST',{name:'Notion homonyme',definition:'Texte non exposé'}),201);
      return [domain,course,module,chapter,section,notion].map(({id,name},index)=>({id,name,kind:kinds[index]!}));
    }
    const selected=await hierarchy('Domaine A'),foreign=await hierarchy('Domaine B');
    const before=await digestTree(directory);
    for(const [index,target] of selected.entries()){
      const response=await call(pathOf(target.kind,target.id));
      assert.equal(response.headers.get('cache-control'),'no-store');
      const body=await json<Preview>(response,200);
      assert.deepEqual(Object.keys(body).sort(),['counts','descendants','status','target']);
      assert.equal(body.status,'structural_preview');
      assert.deepEqual(body.target,{...target,path:selected.slice(0,index+1)});
      assert.deepEqual(body.descendants,selected.slice(index+1).map((child,n)=>({...child,path:selected.slice(0,index+n+2)})));
      assert.deepEqual(body.counts,Object.fromEntries(kinds.map((kind,k)=>[kind,k>index?1:0])));
      assert(body.descendants.every(child=>!foreign.some(row=>row.id===child.id)));
      assert(!JSON.stringify(body).includes('Texte non exposé'));
    }
    const preview=pathOf('notion',foreign[5]!.id);
    assert.deepEqual((await json<Preview>(await call(preview),200)).target.path,foreign);
    await failure(await call(pathOf('notion',selected[1]!.id)),404,'ARCHIVE_PREVIEW_TARGET_NOT_FOUND');
    for(const path of [archivePreviewPath,preview+'&id='+id(88),preview+'&confirm=true',pathOf('course','bad-id')])
      await failure(await call(path),400,'ARCHIVE_PREVIEW_INVALID_REQUEST');
    await failure(await call(preview,'GET',undefined,{origin:'https://synthetic.invalid'}),403,'ORIGIN_DENIED');
    for(const method of ['POST','PATCH','DELETE'])
      assert.equal((await call(preview,method,{confirm:true})).status,404);
    assert.deepEqual(await digestTree(directory),before);

    const domainPath=join(directory,'domains','index.json');
    const good=await readFile(domainPath);
    // A valid (but over 500-node) hierarchy must not yield even a partial branch preview.
    const decoded=JSON.parse(good.toString()) as {schemaVersion:number;domains:Record<string,unknown>[]};
    const template=decoded.domains[0]!;
    await writeFile(domainPath,JSON.stringify({...decoded,domains:[...decoded.domains,...Array.from({length:501},(_,n)=>({
      ...template,id:id(n+1000),name:'Autre domaine '+n,
    }))]}));
    await failure(await call(preview),413,'ARCHIVE_PREVIEW_TREE_LIMIT');
    // A private oversized snapshot rejects before decoding. A duplicate identity also rejects rather than choosing an arbitrary occurrence.
    await writeFile(domainPath,Buffer.alloc(4*1024*1024+1,0x20));
    await failure(await call(preview),413,'ARCHIVE_PREVIEW_TREE_LIMIT');
    await writeFile(domainPath,JSON.stringify({...decoded,domains:[...decoded.domains,template]}));
    await failure(await call(preview),503,'ARCHIVE_PREVIEW_UNAVAILABLE');
    await writeFile(domainPath,good);
    assert.deepEqual(await digestTree(directory),before);
  }finally{
    if(server)await close(server);
    await rm(directory,{recursive:true,force:true});
  }
});

test('loopback handler refuses an idle generation change and ambiguity across the full observed tree',async()=>{
  const clock=createLibraryStructuralClock();
  const base:LibraryTree={parentScope:null,truncated:false,roots:[{id:id(1),kind:'domain',name:'Domaine',domainId:id(1),children:[]}]};
  let alter=true,duplicate=false;
  const handler=makeLibraryMovePreviewHandler({clock,async buildTree(){
    if(alter){const end=clock.beginWrite();end();}
    if(duplicate)return {...base,roots:[base.roots[0]!,base.roots[0]!]};
    return base;
  }});
  const server=await listen(createServer((req,res)=>{
    void handler(req,res).then(ok=>{if(!ok)res.writeHead(404).end();},error=>res.destroy(error));
  }));
  try {
    const call=client(server),path=pathOf('domain',id(1));
    await failure(await call(path),409,'ARCHIVE_PREVIEW_CHANGED');
    alter=false;duplicate=true;
    await failure(await call(path),503,'ARCHIVE_PREVIEW_UNAVAILABLE');
    duplicate=false;
    assert.equal((await json<Preview>(await call(path),200)).target.id,id(1));
  }finally{await close(server);}
});
