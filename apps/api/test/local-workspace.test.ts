import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readdir,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeLocalWorkspace} from '../src/local-workspace.ts';

test('workspace requires explicit creation, is durable, and concurrent names cannot overwrite',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-workspace-test-'));
  try{
    const stores=[await makeLocalWorkspace(root),await makeLocalWorkspace(root)];
    const file=join(root,'local-workspace','workspace.json');
    assert.equal(await stores[0]!.get(),null);
    assert.deepEqual(await readdir(join(root,'local-workspace')),[]);
    for(const name of ['', 'a'.repeat(81), 'Deux\nlignes','\u0000'])await assert.rejects(stores[0]!.save({name,expectedRevision:0}),{code:'INVALID_WORKSPACE'});
    const created=await stores[0]!.save({name:'  Études ',expectedRevision:0});
    assert.equal(created.name,'Études');assert.equal(created.revision,1);
    assert.deepEqual(await stores[1]!.save({name:'Études',expectedRevision:1}),created);
    const results=await Promise.allSettled(stores.map((store,index)=>store.save({name:'Espace '+index,expectedRevision:1})));
    assert.deepEqual(results.map(x=>x.status).sort(),['fulfilled','rejected']);
    const winner=await (await makeLocalWorkspace(root)).get();
    assert.equal(winner?.revision,2);assert.equal(winner?.createdAt,created.createdAt);
    await writeFile(file,'illisible');
    await assert.rejects(stores[0]!.save({name:'Jamais écrasé',expectedRevision:2}),{code:'WORKSPACE_UNREADABLE'});
    assert.equal(await readFile(file,'utf8'),'illisible');
  }finally{await rm(root,{recursive:true,force:true});}
});
