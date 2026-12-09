import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {makeDetectionDecisionStore} from '../src/detection-decisions.ts';

test('a learner decision is durable, scoped to a candidate, and not overwritten by a stale tab',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-detection-decisions-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=await makeDetectionDecisionStore(dir);
  const a='a'.repeat(64),b='b'.repeat(64);
  assert.deepEqual(await store.read(a),{status:'undecided',revision:0});
  assert.deepEqual(await store.set(a,'pending',0),{status:'pending',revision:1});
  await assert.rejects(()=>store.set(a,'ignored',0),{code:'DETECTION_DECISION_CHANGED'});
  assert.deepEqual(await store.read(b),{status:'undecided',revision:0});
  const reopened=await makeDetectionDecisionStore(dir);
  assert.deepEqual(await reopened.read(a),{status:'pending',revision:1});
  assert.deepEqual(await reopened.set(a,'ignored',1),{status:'ignored',revision:2});
  assert.deepEqual(await reopened.set(a,'undecided',2),{status:'undecided',revision:3});
  await assert.rejects(()=>reopened.set('../file','pending',0),{code:'INVALID_DETECTION_DECISION'});
  await assert.rejects(()=>reopened.set(a,'adopted',3),{code:'INVALID_DETECTION_DECISION'});
});
