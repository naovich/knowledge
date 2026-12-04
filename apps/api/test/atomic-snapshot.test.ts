import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeAtomicSnapshot, SnapshotError } from '../src/atomic-snapshot.ts';

type Payload = { names: string[] };
function decode(input: unknown): Payload {
  if (typeof input !== 'object' || input === null || !('names' in input) ||
    !Array.isArray(input.names) || !input.names.every(name => typeof name === 'string'))
    throw new Error('Invalid payload');
  return { names: input.names };
}
const empty: Payload = { names: [] };
const options = { decode, initial: empty };
const snapshotError = (code: SnapshotError['code']) => (error: unknown) =>
  error instanceof SnapshotError && error.code === code;

async function workspace(run: (dir: string) => Promise<void>) {
  const root = await fs.mkdtemp(join(tmpdir(), 'knowledge-snapshot-fixture-'));
  try { await run(await fs.realpath(root)); }
  finally { await fs.rm(root, { force: true, recursive: true }); }
}

test('CAS serializes concurrent callers, isolates read objects and permits retry with the current generation', async () => {
  await workspace(async root => {
    const a=await makeAtomicSnapshot(root,options);
    const b=await makeAtomicSnapshot(join(root,'.'),options);
    const initial=await a.read();
    assert.deepEqual(initial,{generation:0,payload:empty});
    initial.payload.names.push('Not saved');
    assert.deepEqual(await b.read(),{generation:0,payload:empty});

    const [first,second]=await Promise.all([
      a.commit(0,{names:['A']}),b.commit(0,{names:['B']}),
    ]);
    assert.equal(first.status,'committed');
    assert.deepEqual(second,{status:'conflict',currentGeneration:1});
    if(first.status!=='committed')throw new Error('Unexpected outcome');
    assert(['synced','unsupported','failed'].includes(first.directorySync));
    assert.deepEqual(await b.read(),{generation:1,payload:{names:['A']}});
    const retried=await b.commit(1,{names:['A','B']});
    assert.equal(retried.status,'committed');
    const restarted=await makeAtomicSnapshot(root,options);
    assert.deepEqual(await restarted.read(),{generation:2,payload:{names:['A','B']}});
    assert.equal((await fs.lstat(join(root,'snapshot.json'))).mode & 0o777,0o600);
    assert.deepEqual(await fs.readdir(root),['snapshot.json']);
  });
});

test('rejects invalid prior state, symlinks, public permissions and oversized snapshots without replacing them', async () => {
  await workspace(async root => {
    const store=await makeAtomicSnapshot(root,{...options,maxBytes:180});
    const path=join(root,'snapshot.json');
    await assert.rejects(store.commit(0,{names:[1]} as unknown as Payload),snapshotError('INVALID_PAYLOAD'));
    assert.equal((await store.read()).generation,0);
    const malformed='{"schemaVersion":1,"generation":1,"payload":{"names":[false]}}';
    await fs.writeFile(path,malformed,{mode:0o600});
    await assert.rejects(store.commit(1,{names:['Would overwrite corrupt state']}),snapshotError('INVALID_SNAPSHOT'));
    assert.equal(await fs.readFile(path,'utf8'),malformed);
    await fs.writeFile(path,'x'.repeat(181));
    await assert.rejects(store.read(),snapshotError('SNAPSHOT_TOO_LARGE'));
    await fs.chmod(path,0o644);
    await assert.rejects(store.read(),snapshotError('UNSAFE_PATH'));
    await fs.rm(path);
    const external=join(root,'separate.json');
    await fs.writeFile(external,'external',{mode:0o600});
    await fs.symlink(external,path);
    await assert.rejects(store.commit(0,empty),snapshotError('UNSAFE_PATH'));
    assert.equal(await fs.readFile(external,'utf8'),'external');

    await fs.rm(path);
    const outside=join(root,'directory-alias');
    await fs.symlink(root,outside);
    await assert.rejects(makeAtomicSnapshot(outside,options),snapshotError('UNSAFE_PATH'));
    await assert.rejects(store.commit(0,{names:['x'.repeat(181)]}),snapshotError('SNAPSHOT_TOO_LARGE'));
    assert.equal((await store.read()).generation,0);
  });
});

test('failure at the atomic rename leaves old bytes visible, cleans the staged file and allows an actual retry',async t=>{
  await workspace(async root=>{
    const store=await makeAtomicSnapshot(root,options);
    assert.equal((await store.commit(0,{names:['Prior']})).status,'committed');
    const path=join(root,'snapshot.json');
    const prior=await fs.readFile(path);
    const original=fs.rename;
    const fault=t.mock.method(fs,'rename',async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1])=>{
      if(to!==path)return await original(from,to);
      // The new private temp file exists and the commit has completed writing it when publication fails.
      assert.equal((await fs.lstat(from)).mode & 0o777,0o600);
      assert.match(await fs.readFile(from,'utf8'),/Next/);
      assert.deepEqual(await fs.readFile(path),prior);
      throw Object.assign(new Error('Injected I/O error at rename'),{code:'EIO'});
    });
    try { await assert.rejects(store.commit(1,{names:['Next']}),{code:'EIO'}); }
    finally { fault.mock.restore(); }
    assert.deepEqual(await fs.readFile(path),prior);
    assert.deepEqual(await fs.readdir(root),['snapshot.json']);
    const retry=await store.commit(1,{names:['Next']});
    assert.equal(retry.status,'committed');
    assert.deepEqual(await store.read(),{generation:2,payload:{names:['Next']}});
  });
});

test('a process killed at the publication boundary leaves an entire old or new snapshot',async()=>{
  await workspace(async root=>{
    const store=await makeAtomicSnapshot(root,options);
    await store.commit(0,{names:['Old']});
    const moduleUrl=new URL('../src/atomic-snapshot.ts',import.meta.url).href;
    for(const boundary of ['before','after'] as const){
      const child=spawn(process.execPath,['--input-type=module','--eval',[
        "import fs from 'node:fs/promises';",
        "import { makeAtomicSnapshot } from "+JSON.stringify(moduleUrl)+";",
        "const root="+JSON.stringify(root)+";",
        "const boundary="+JSON.stringify(boundary)+";",
        "const real=fs.rename;",
        "const store=await makeAtomicSnapshot(root,{initial:{names:[]},decode:value=>value});",
        "fs.rename=async(a,b)=>{if(boundary==='after')await real(a,b);process.stdout.write(boundary+'\\n');",
        "  await new Promise(()=>setInterval(()=>{},1000));};",
        "await store.commit(1,{names:['New']});",
      ].join('\n')],{stdio:['ignore','pipe','inherit']});
      const exit=once(child,'exit');
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const observed=await Promise.race([
          once(child.stdout,'data').then(([data])=>String(data).trim()),
          exit.then(([code])=>{throw new Error('Child exited before pausing at publication: '+code);}),
          new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Child publication timed out')),5000);}),
        ]);
        assert.equal(observed,boundary);
      } finally {
        if(timer)clearTimeout(timer);
        child.kill('SIGKILL');
        await exit;
      }
      const current=await store.read();
      const names=boundary==='before'?['Old']:['New'];
      assert.deepEqual(current,{generation:boundary==='before'?1:2,payload:{names}});
    }
    assert.deepEqual(await store.commit(1,{names:['Wrong retry']}),{status:'conflict',currentGeneration:2});
    assert.equal((await store.commit(2,{names:['New','Retry']})).status,'committed');
    assert.deepEqual(await store.read(),{generation:3,payload:{names:['New','Retry']}});
  });
});
