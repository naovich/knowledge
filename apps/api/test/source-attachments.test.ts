import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ApiError } from '../src/model.ts';
import { makeSourceAttachmentStore, type AttachmentTarget } from '../src/source-attachments.ts';

test('persists one link in both directions, validates role and passages and keeps original page/version', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-attach-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const sourceId=randomUUID(),courseId=randomUUID(),domainId=randomUUID(),notionId=randomUUID(),sectionId=randomUUID();
  const course:AttachmentTarget={kind:'course',id:courseId,domainId};
  const notion:AttachmentTarget={kind:'notion',id:notionId,domainId,courseId,sectionId};
  const preparedVersion='a'.repeat(64);
  const deps={
    async requireSource(id:string){if(id!==sourceId)throw new ApiError(404,'SOURCE_NOT_FOUND','Source introuvable.');return {id};},
    async requireTarget(target:AttachmentTarget){if(target.domainId!==domainId||(target.id!==courseId&&target.id!==notionId))
      throw new ApiError(404,'TARGET_NOT_FOUND','Cible introuvable.');return {id:target.id};},
    async preparedReferences(_id:string,ids:readonly string[]){return {
      preparedVersion, blocks:ids.includes('b0001')?[{blockId:'b0001',sourceRef:{page:2}}]:[],
    };},
  };
  const store=await makeSourceAttachmentStore(dir,deps);
  const input={sourceId,target:course,role:'reference',blockIds:['b0001']};
  const first=await store.attach(input);
  assert.deepEqual(first.attachment.references,[{blockId:'b0001',preparedVersion,page:2}]);
  const check=(code:string)=>(error:unknown)=>error instanceof ApiError&&error.code===code;
  await assert.rejects(store.attach(input),check('DUPLICATE_ATTACHMENT'));
  await assert.rejects(store.attach({...input,role:'remove'}),check('INVALID_ATTACHMENT_FIELDS'));
  await assert.rejects(store.attach({...input,role:'support',blockIds:['b0002']}),check('INVALID_SOURCE_REFERENCE'));
  await assert.rejects(store.attach({...input,role:'support',target:{...course,domainId:randomUUID()}}),check('TARGET_NOT_FOUND'));
  await assert.rejects(store.attach({...input,role:'support',blockIds:['b0001','b0001']}),check('INVALID_ATTACHMENT_FIELDS'));
  const second=await store.attach({sourceId,target:notion,role:'example'});
  const reopened=await makeSourceAttachmentStore(dir,deps);
  assert.deepEqual((await reopened.listBySource(sourceId)).items.map(item=>item.id),[first.attachment.id,second.attachment.id]);
  assert.deepEqual((await reopened.listByTarget(course)).items,[first.attachment]);
  assert.deepEqual((await reopened.listByTarget(notion)).items,[second.attachment]);
  assert.equal((await reopened.listBySource(sourceId)).revision,2);
  assert.equal((await stat(join(dir,'source-attachments','attachments.json'))).mode&0o777,0o600);
});
