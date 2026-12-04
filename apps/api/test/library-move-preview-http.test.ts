import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer,request } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { makeLibraryMovePreviewHandler } from '../src/library-move-preview-http.ts';
import { previewLibraryMove } from '../src/library-move-preview.ts';
import type { LibraryTree } from '../src/library-tree.ts';
import { LibraryReadBudgetError } from '../src/library-read-budget.ts';

const id=(n:number)=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789012';
const choice={source:{kind:'course' as const,id:id(3)},destination:{kind:'domain' as const,id:id(2)}};
const tree:LibraryTree={parentScope:null,truncated:false,roots:[
  {kind:'domain',id:id(1),domainId:id(1),name:'Sciences',children:[
    {kind:'course',id:id(3),domainId:id(1),courseId:id(3),name:'Lumière',children:[]},
  ]},
  {kind:'domain',id:id(2),domainId:id(2),name:'Mathématiques',children:[]},
]};
type Dependencies=Parameters<typeof makeLibraryMovePreviewHandler>[0];
const endpoint='/api/library-move-preview';

async function fixture(deps:Partial<Dependencies>={}){
  const fake={reads:0,generation:1 as number|null};
  const handle=makeLibraryMovePreviewHandler({
    clock:{observeIdle:()=>fake.generation},
    async buildTree(){fake.reads++;return tree;},
    ...deps,
  });
  const server=createServer((req,res)=>{
    req.on('error',()=>{});
    void handle(req,res).then(matched=>{
      if(!matched)res.writeHead(404).end();
    },error=>res.destroy(error));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=(server.address() as AddressInfo).port;
  const call=(body:unknown=choice)=>fetch('http://127.0.0.1:'+port+endpoint,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {port,call,fake,choices:()=>fetch('http://127.0.0.1:'+port+endpoint),async close(){
    await new Promise<void>((resolve,reject)=>{
      server.close(error=>error?reject(error):resolve());
      server.closeAllConnections();
    });
  }};
}

async function expectError(response:Response,status:number,code:string){
  assert.equal(response.status,status);
  const data=await response.json() as {error:{code:string;message:string}};
  assert.equal(data.error.code,code);
  assert.deepEqual(Object.keys(data),['error']);
  assert.deepEqual(Object.keys(data.error),['code','message']);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert(!JSON.stringify(data).includes('DO_NOT_LEAK'));
}

function chunked(port:number,pieces:Buffer[],headers:Record<string,string>={'content-type':'application/json'}){
  return new Promise<{status:number;value:{error:{code:string}}}>((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,method:'POST',path:endpoint,headers},res=>{
      const raw:Buffer[]=[];
      res.on('data',(chunk:Buffer)=>raw.push(chunk));
      res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode!,value:JSON.parse(Buffer.concat(raw).toString())}));
    });
    req.on('error',reject);
    for(const piece of pieces)req.write(piece);
    req.end();
  });
}

test('mounts the exact POST and returns the pure advisory output from a complete stable tree',async()=>{
  const f=await fixture();
  try{
    assert.equal((await fetch('http://127.0.0.1:'+f.port+endpoint,{method:'HEAD'})).status,404);
    assert.equal((await fetch('http://127.0.0.1:'+f.port+endpoint+'?ignored=1')).status,404);
    assert.equal((await fetch('http://127.0.0.1:'+f.port+endpoint+'?apply=true',{method:'POST'})).status,404);
    const response=await f.call();
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),previewLibraryMove({before:1,after:1,tree},choice));
    await expectError(await f.call({...choice,source:{kind:'course',id:id(4)}}),404,'MOVE_PREVIEW_TARGET_NOT_FOUND');
    await expectError(await f.call({...choice,destination:null}),409,'MOVE_PREVIEW_CONFLICT');
    assert.equal(f.fake.reads,3);
  }finally{await f.close();}
});

test('enforces exact request shape and byte size for both Content-Length and chunked input before any tree collection',async()=>{
  const f=await fixture();
  try{
    for(const body of [
      {...choice,apply:true},{...choice,index:-1},{...choice,index:1.5},{...choice,rename:'\nExemple'},
      {...choice,rename:'a'.repeat(161)},{...choice,source:{...choice.source,name:'inventé'}},{source:choice.source},[],
    ])await expectError(await f.call(body),400,'MOVE_PREVIEW_INVALID_REQUEST');
    const invalid=await chunked(f.port,[Buffer.from([0x22,0xff,0x22])]);
    assert.equal(invalid.status,400);
    assert.equal(invalid.value.error.code,'MOVE_PREVIEW_INVALID_REQUEST');
    const type=await chunked(f.port,[Buffer.from(JSON.stringify(choice))],{'content-type':'text/plain'});
    assert.equal(type.status,415);
    assert.equal(type.value.error.code,'MOVE_PREVIEW_JSON_REQUIRED');
    await expectError(await f.call({...choice,rename:'a'.repeat(4200)}),413,'MOVE_PREVIEW_REQUEST_TOO_LARGE');
    const padded=Buffer.from(JSON.stringify(choice).padEnd(4097));
    const extra=await chunked(f.port,[padded.subarray(0,2000),padded.subarray(2000)]);
    assert.equal(extra.status,413);
    assert.equal(extra.value.error.code,'MOVE_PREVIEW_REQUEST_TOO_LARGE');
    assert.equal(f.fake.reads,0);
    assert.equal((await chunked(f.port,[padded.subarray(0,4096)])).status,200);
    assert.equal(f.fake.reads,1);
  }finally{await f.close();}
});

test('serializes preview requests, rejects changed observations and releases the slot',async()=>{
  let generation:number|null=10,entered!:()=>void,release!:()=>void,calls=0;
  const inTree=new Promise<void>(resolve=>{entered=resolve;});
  const pause=new Promise<void>(resolve=>{release=resolve;});
  const f=await fixture({clock:{observeIdle:()=>generation},async buildTree(){
    if(++calls===1){entered();await pause;}
    return tree;
  }});
  try{
    const first=f.call();
    await inTree;
    await expectError(await f.call(),503,'MOVE_PREVIEW_BUSY');
    await expectError(await f.choices(),503,'MOVE_PREVIEW_BUSY');
    generation=11;release();
    await expectError(await first,409,'MOVE_PREVIEW_CHANGED');
    generation=null;
    await expectError(await f.call(),409,'MOVE_PREVIEW_CHANGED');
    assert.equal(calls,1);
    generation=12;
    assert.equal((await f.call()).status,200);
    assert.equal(calls,2);
  }finally{release();await f.close();}
});

test('fails closed on tree size, byte budget, and unreadable snapshots without sending paths or system errors',async()=>{
  let state:'truncated'|'byte-limit'|'total'|'changed'|'io'|'corrupt'|'oversized'='truncated';
  const f=await fixture({async buildTree(budget){
    if(state==='truncated')return {...tree,truncated:true};
    if(state==='corrupt')return {...tree,parentScope:{}};
    if(state==='oversized')return {...tree,roots:Array.from({length:501},()=>tree.roots[0]!)};
    if(state==='byte-limit'){
      await budget.readUtf8({
        async stat(){return {isFile:()=>true,size:4*1024*1024+1,mode:0o600,uid:process.getuid?.()??0,dev:1,ino:2,mtimeMs:0,ctimeMs:0};},
        async read(){throw new Error('DO_NOT_LEAK');},
      });
      assert.fail('Budget must reject at stat.');
    }
    if(state==='total')throw new LibraryReadBudgetError('total_byte_limit');
    if(state==='changed')throw new LibraryReadBudgetError('snapshot_changed');
    throw new Error('DO_NOT_LEAK');
  }});
  try{
    for(const mode of ['truncated','byte-limit','total','oversized'] as const){
      state=mode;
      await expectError(await f.call(),413,'MOVE_PREVIEW_TREE_LIMIT');
      await expectError(await f.choices(),413,'MOVE_PREVIEW_TREE_LIMIT');
    }
    for(const mode of ['io','corrupt'] as const){
      state=mode;
      await expectError(await f.call(),503,'MOVE_PREVIEW_UNAVAILABLE');
      await expectError(await f.choices(),503,'MOVE_PREVIEW_UNAVAILABLE');
    }
    state='changed';
    await expectError(await f.call(),409,'MOVE_PREVIEW_CHANGED');
  }finally{await f.close();}
});

test('GET returns only a valid complete tree, supports empty choices and rejects a generation change',async()=>{
  let generation=1,selected=tree,change=false,reads=0;
  const f=await fixture({
    clock:{observeIdle:()=>generation},
    async buildTree(){reads++;if(change)generation++;return selected;},
  });
  try{
    const reply=await f.choices();
    assert.equal(reply.status,200);
    assert.equal(reply.headers.get('cache-control'),'no-store');
    assert.deepEqual(await reply.json(),tree);

    change=true;
    await expectError(await f.choices(),409,'MOVE_PREVIEW_CHANGED');
    change=false;
    selected={...tree,roots:[]};
    const empty=await f.choices();
    assert.equal(empty.status,200);
    assert.deepEqual(await empty.json(),selected);
    assert.equal(reads,3);
  }finally{await f.close();}
});
