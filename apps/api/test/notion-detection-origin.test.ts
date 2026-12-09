import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeNotionStore, type NotionDetectionOrigin } from '../src/notions.ts';

test('a detected notion and its versioned origin survive restart, edits and repeated confirmation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-detection-origin-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const domain=randomUUID(),course=randomUUID(),section=randomUUID();
  const origin:NotionDetectionOrigin={kind:'s2-detection',mode:'mock',sourceId:randomUUID(),
    candidateKey:'a'.repeat(64),preparedVersion:'b'.repeat(64),blockIds:['b0001']};
  const store=await makeNotionStore(dir,async()=>{});
  await assert.rejects(()=>store.create(domain,course,section,{name:'Fausse origine',detectionOrigin:origin}),{code:'INVALID_NOTION_FIELDS'});
  await assert.rejects(()=>store.createFromDetection(domain,course,section,{name:'Version non vérifiable'},{...origin,preparedVersion:'bad'}),{code:'INVALID_NOTION_FIELDS'});
  const results=await Promise.all([0,1].map(()=>store.createFromDetection(domain,course,section,{name:'Notion détectée'},origin)));
  assert.equal(new Set(results.map(r=>r.notion.id)).size,1);
  assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
  const id=results[0]!.notion.id;
  const restarted=await makeNotionStore(dir,async()=>{});
  const loaded=await restarted.get(domain,course,section,id);
  assert.deepEqual(loaded.detectionOrigin,origin);
  await assert.rejects(()=>restarted.update(domain,course,section,id,{expectedRevision:loaded.revision,detectionOrigin:null}),{code:'INVALID_NOTION_FIELDS'});
  const edited=await restarted.update(domain,course,section,id,{expectedRevision:loaded.revision,name:'Notion relue'});
  assert.deepEqual(edited.detectionOrigin,origin);
  const retry=await restarted.createFromDetection(domain,course,section,{name:'Notion détectée'},origin);
  assert.equal(retry.notion.name,'Notion relue');
  assert.equal((await restarted.list(domain,course,section)).length,1);
});
