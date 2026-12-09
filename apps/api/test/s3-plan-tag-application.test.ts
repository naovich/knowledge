import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {comparePlanTag} from '../src/s3-plan-tag-preview.ts';
import {makeTagStore} from '../src/tags.ts';

const domainId='10000000-0000-0000-0000-000000000001',courseId='10000000-0000-0000-0000-000000000002';
const target={kind:'notion' as const,domainId,courseId,sectionId:'10000000-0000-0000-0000-000000000003',id:'10000000-0000-0000-0000-000000000004'};
const proposal={label:'Pression',context:'Mesure dans un fluide.'};
const guard=async()=>{};

test('applies only the confirmed tag decision and atomically creates a course tag and its association',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-plan-tags-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=await makeTagStore(dir,async()=>({}));
  const frozen=()=>store.list().then(tags=>comparePlanTag(proposal,tags,domainId,courseId).version);
  const old=await frozen();
  const homonym=await store.create({label:'Pression',description:'Pression d’un groupe.',scope:{kind:'global'}});
  await assert.rejects(store.applySuggestedToNotion(target,proposal,'create',old,guard),{code:'S3_PLAN_TAG_CHANGED'});
  const current=await frozen();
  await assert.rejects(store.applySuggestedToNotion(target,proposal,'reuse',current,guard),{code:'S3_PLAN_TAG_CHOICE_REQUIRED'});
  await assert.rejects(store.applySuggestedToNotion(target,proposal,'create',current,async()=>{throw new Error('notion périmée');}),/notion périmée/);
  assert.deepEqual((await store.forTarget(target)).tags,[]);
  assert.deepEqual(await store.list(),[homonym]);
  const created=await store.applySuggestedToNotion(target,proposal,'create',current,guard);
  assert.equal(created.created,true);
  assert.deepEqual(created.tag.scope,{kind:'course',domainId,courseId});
  assert.deepEqual((await store.forTarget(target)).tags,[created.tag]);
  await assert.rejects(store.applySuggestedToNotion(target,proposal,'create',current,guard),{code:'S3_PLAN_TAG_CHANGED'});
  const reused=await store.applySuggestedToNotion(target,proposal,'reuse',await frozen(),guard);
  assert.equal(reused.created,false);
  assert.equal(reused.replayed,true);
  assert.equal(reused.tag.id,created.tag.id);
  assert.deepEqual(await store.list(),[homonym,created.tag]);
});
