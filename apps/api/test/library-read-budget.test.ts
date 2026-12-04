import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { mkdtemp,open,rm,writeFile,chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LibraryReadBudgetError,makeLibraryReadBudget,type LibraryReadHandle } from '../src/library-read-budget.ts';

const expect=(code:LibraryReadBudgetError['code'])=>(err:unknown)=>err instanceof LibraryReadBudgetError&&err.code===code;

test('reads exact private bytes and shares remaining budget across actual opened handles',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-budget-test-'));
  try{
    const one=join(dir,'unicode'),two=join(dir,'ascii');
    await writeFile(one,'é🎼',{mode:0o600});
    await writeFile(two,'ok',{mode:0o600});
    const budget=makeLibraryReadBudget({maxSnapshotBytes:6,maxTotalBytes:8});
    const a=await open(one,constants.O_RDONLY|constants.O_NOFOLLOW);
    const b=await open(two,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      assert.equal(await budget.readUtf8(a),'é🎼');
      assert.equal(await budget.readUtf8(b),'ok');
      await assert.rejects(budget.readUtf8(b),expect('total_byte_limit'));
      await assert.rejects(makeLibraryReadBudget({maxSnapshotBytes:5,maxTotalBytes:20}).readUtf8(a),expect('snapshot_byte_limit'));
      await chmod(two,0o644);
      await assert.rejects(makeLibraryReadBudget({maxSnapshotBytes:5,maxTotalBytes:20}).readUtf8(b),expect('snapshot_unreadable'));
    }finally{await a.close();await b.close();}
  }finally{await rm(dir,{recursive:true,force:true});}
});

function fake(data:Buffer,claimedSize=data.length,options:{maxRead?:number;changed?:boolean;broken?:boolean;regular?:boolean}={}){
  const stats={isFile:()=>options.regular!==false,size:claimedSize,mode:0o600,uid:process.getuid?.()??0,
    dev:1,ino:2,mtimeMs:10,ctimeMs:11};
  const calls:{position:number;length:number}[]=[];
  let statsCount=0;
  const file:LibraryReadHandle={
    async stat(){return {...stats,mtimeMs:options.changed&&statsCount++>0?12:10};},
    async read(buffer,offset,length,position){
      calls.push({position,length});
      if(options.broken)throw new Error('IO failure');
      const end=Math.min(data.length,position+length,position+(options.maxRead??length));
      return {bytesRead:position>=data.length?0:data.copy(buffer,offset,position,end)};
    },
  };
  return {file,calls};
}

test('reads in bounded chunks, handles short reads and verifies the exact EOF with a one-byte probe',async()=>{
  const text='a'.repeat(65_535)+'é🙂';
  const data=Buffer.from(text),f=fake(data,data.length,{maxRead:19_000});
  const budget=makeLibraryReadBudget({maxSnapshotBytes:data.length,maxTotalBytes:data.length});
  assert.equal(await budget.readUtf8(f.file),text);
  assert(f.calls.every(call=>call.length<=65_536));
  assert.deepEqual(f.calls.at(-1),{position:data.length,length:1});
  assert.equal(await budget.readUtf8(fake(Buffer.alloc(0)).file),'');
});

test('rejects truncation, growth, metadata changes, invalid UTF-8 and IO without silently accepting prefixes',async()=>{
  const newBudget=()=>makeLibraryReadBudget({maxSnapshotBytes:8,maxTotalBytes:12});
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from('a'),2).file),expect('snapshot_changed'));
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from('aa'),1).file),expect('snapshot_changed'));
  const grown=fake(Buffer.from('a'.repeat(50)),8);
  await assert.rejects(newBudget().readUtf8(grown.file),expect('snapshot_byte_limit'));
  assert.deepEqual(grown.calls,[{position:0,length:8},{position:8,length:1}]);
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from('ok'),2,{changed:true}).file),expect('snapshot_changed'));
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from([0xf0,0x9f])).file),expect('snapshot_invalid_utf8'));
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from([0xff])).file),expect('snapshot_invalid_utf8'));
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from('ok'),2,{broken:true}).file),expect('snapshot_unreadable'));
  await assert.rejects(newBudget().readUtf8(fake(Buffer.from('ok'),2,{regular:false}).file),expect('snapshot_unreadable'));
  const oversized=fake(Buffer.alloc(8),9);
  await assert.rejects(newBudget().readUtf8(oversized.file),expect('snapshot_byte_limit'));
  assert.deepEqual(oversized.calls,[]);
});

test('charges bytes from failed attempts and does not allow overlapping reads to share stat-time allowance',async()=>{
  const budget=makeLibraryReadBudget({maxSnapshotBytes:4,maxTotalBytes:5});
  const {file}=fake(Buffer.from('one'));
  const inFlight=budget.readUtf8(file);
  await assert.rejects(budget.readUtf8(file),expect('read_in_progress'));
  assert.equal(await inFlight,'one');
  await assert.rejects(budget.readUtf8(fake(Buffer.from([0xff])).file),expect('snapshot_invalid_utf8'));
  await assert.rejects(budget.readUtf8(fake(Buffer.from('ab')).file),expect('total_byte_limit'));
  const overflow=fake(Buffer.from('ab'),1);
  await assert.rejects(budget.readUtf8(overflow.file),expect('total_byte_limit'));
  assert.deepEqual(overflow.calls,[{position:0,length:1},{position:1,length:1}]);
  const remaining=fake(Buffer.alloc(0));
  await assert.rejects(budget.readUtf8(remaining.file),expect('total_byte_limit'));
  assert.deepEqual(remaining.calls,[]);
});
