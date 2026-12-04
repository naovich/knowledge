import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import { makeDomainStore } from '../src/domains.ts';
import { makeWorkspaceStore, type Workspace } from '../src/workspace.ts';
import { ApiError } from '../src/model.ts';

const expectError = (status: number, code: string) =>
  (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root=await mkdtemp(join(tmpdir(),'knowledge-workspace-test-'));
  try { await fn(root); }
  finally { await rm(root,{force:true,recursive:true}); }
}

test('first read exposes useful defaults; valid onboarding persists only in the private workspace',async()=>{
  await tempRoot(async root=>{
    const domains=await makeDomainStore(root);
    const store=await makeWorkspaceStore(root,domains.list);
    const initial=await store.read();
    assert.deepEqual(initial.workspace,{name:'Mon espace',onboardingCompleted:false,startingLevel:null,
      goals:[],formats:[],pace:'flexible',language:'fr',detail:'balanced',feedback:'immediate',initialDomainIds:[],
      revision:0,createdAt:null,updatedAt:null});
    assert.equal(initial.suggestion.kind,'create_domain');
    assert.deepEqual(await readdir(join(root,'workspace')),[]);
    const a=await domains.create({name:'Langues'});
    const b=await domains.create({name:'Sciences'});
    assert.equal((await store.read()).suggestion.kind,'select_domain');
    const activated=await store.update({expectedRevision:0,name:' Mon espace personnel '});
    assert.equal(activated.workspace.revision,1);
    assert.equal(activated.workspace.name,'Mon espace personnel');
    assert(activated.workspace.createdAt);
    const started=await store.update({expectedRevision:1,initialDomainIds:[b.id,a.id]});
    assert.equal(started.suggestion.kind,'choose_goal');
    const saved=await store.update({expectedRevision:2,goals:['exam','culture'],formats:['text','exercises'],
      startingLevel:'intermediate',pace:'regular',language:'es',detail:'detailed',feedback:'summary',onboardingCompleted:true});
    assert.equal(saved.workspace.revision,3);
    assert.equal(saved.workspace.createdAt,activated.workspace.createdAt);
    assert.equal(saved.workspace.onboardingCompleted,true);
    assert.equal(saved.workspace.startingLevel,'intermediate');
    assert.deepEqual(saved.workspace.initialDomainIds,[b.id,a.id]);
    assert.match(saved.suggestion.message,/examen/);
    assert.match(saved.suggestion.message,/écrites/);
    const restarted=await makeWorkspaceStore(root,domains.list);
    assert.deepEqual(await restarted.read(),saved);
    assert.equal((await lstat(join(root,'workspace'))).mode & 0o777,0o700);
    assert.equal((await lstat(join(root,'workspace','settings.json'))).mode & 0o777,0o600);
    const reoriented=await restarted.update({expectedRevision:3,goals:['maintenance'],formats:['audio']});
    assert.match(reoriented.suggestion.message,/de mémoire/);
    assert.match(reoriented.suggestion.message,/voix haute/);
  });
});

test('rejects invalid workspace choices and prevents stale concurrent writes',async()=>{
  await tempRoot(async root=>{
    const domains=await makeDomainStore(root);
    const store=await makeWorkspaceStore(root,domains.list);
    const peer=await makeWorkspaceStore(root,domains.list);
    const initial=await store.read();
    for(const invalid of [{name:''},{name:'x'.repeat(121)},{goals:['culture','culture']},
      {startingLevel:'unknown'},{language:'en-US'},{feedback:null},{ownerId:randomUUID()}]) {
      await assert.rejects(store.update({expectedRevision:0,...invalid}),expectError(400,'INVALID_WORKSPACE_FIELDS'));
    }
    await assert.rejects(store.update({name:'Pas de révision'}),expectError(400,'INVALID_WORKSPACE_FIELDS'));
    await assert.rejects(store.update({expectedRevision:0,initialDomainIds:[randomUUID()]}),
      expectError(400,'UNKNOWN_WORKSPACE_DOMAIN'));
    assert.deepEqual(await store.read(),initial);
    const concurrent=await Promise.allSettled([
      store.update({expectedRevision:0,name:'Option A'}),
      peer.update({expectedRevision:0,name:'Option B'}),
    ]);
    const applied=concurrent.find(v=>v.status==='fulfilled');
    const rejected=concurrent.find(v=>v.status==='rejected');
    assert(applied&&rejected&&expectError(409,'STALE_REVISION')(rejected.reason));
    assert.deepEqual(await peer.read(),applied.value);
    const unchanged=await peer.update({expectedRevision:1,name:applied.value.workspace.name});
    assert.deepEqual(unchanged,applied.value);
  });
});

test('the real local HTTP API serves workspace settings and rejects cross-site writes',async()=>{
  await tempRoot(async root=>{
    const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    try {
      const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
      const path='/api/workspace';
      const original=await fetch(base+path);
      assert.equal(original.status,200);
      assert.equal(original.headers.get('cache-control'),'no-store');
      const {workspace}=await original.json() as {workspace:Workspace};
      assert.equal(workspace.revision,0);
      const change=(value:unknown,origin?:string)=>fetch(base+path,{method:'PATCH',
        headers:{'content-type':'application/json',...(origin?{origin}:{})},body:JSON.stringify(value)});
      const forbidden=await change({expectedRevision:0,name:'Tiers'},'https://example.test');
      assert.equal(forbidden.status,403);
      assert.equal((await change({expectedRevision:0,name:'x'.repeat(16*1024)})).status,413);
      const initialized=await change({expectedRevision:0,name:'Moi'});
      assert.equal(initialized.status,200);
      assert.equal((await initialized.json() as {workspace:Workspace}).workspace.name,'Moi');
      const stale=await change({expectedRevision:0,name:'Écrasement'});
      assert.equal(stale.status,409);
      assert.equal((await stale.json() as {error:{code:string}}).error.code,'STALE_REVISION');
      assert.equal((await fetch(base+path,{method:'POST'})).status,404);
      const after=await fetch(base+path);
      assert.equal((await after.json() as {workspace:Workspace}).workspace.name,'Moi');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    }
  });
});
