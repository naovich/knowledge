import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {bookParts,makeBookStudy} from '../src/book-study.ts';
import type {Prepared} from '../src/model.ts';

const outline:Prepared={tableOfContents:[
  {kind:'chapter_title',title:'Chapitre invisible',blockId:'absent'},
  {kind:'chapter_title',title:'Chapitre attesté',blockId:'b0001'},
  {kind:'section_title',title:'Section',sourceRef:{page:9}},
],blocks:[{blockId:'b0001',text:'Fictif',sourceRef:{page:5}}]};
test('book study keeps verifiable chapters and uses explicit page or block landmarks as fallback',()=>{
  assert.deepEqual(bookParts(outline),{mode:'chapters',parts:[{id:'outline-1',title:'Chapitre attesté',page:5,blockId:'b0001'}],truncated:false});
  assert.equal(bookParts({tableOfContents:[{kind:'section_title',title:'Section',sourceRef:{page:9}}]}).mode,'sections');
  assert.deepEqual(bookParts({blocks:outline.blocks}),{mode:'pages',parts:[{id:'page-5',title:'Repère page 5',page:5,blockId:'b0001'}],truncated:false});
  assert.equal(bookParts({blocks:[{blockId:'b0001',text:'Word sans pages'}]}).mode,'blocks');
  assert.equal(bookParts({}).mode,'unavailable');
});

test('book progress uses the exact source and prepared version, persists, and prevents stale writes',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-book-study-test-'));
  const id='00000000-0000-0000-0000-000000000001',otherId='00000000-0000-0000-0000-000000000002';
  let version='a'.repeat(64);
  const sources={preparedSnapshot:async(sourceId:string)=>({source:{id:sourceId,filename:'livre.pdf',kind:'pdf' as const,
    context:'Étude',createdAt:'2026-03-01T10:00:00.000Z',status:'ready' as const},prepared:outline,preparedVersion:version})};
  try{
    const study=await makeBookStudy(root,sources);
    const first=await study.read(id);
    assert.deepEqual(first.completedIds,[]);
    const fields={expectedRevision:0,preparedVersion:version,partId:first.parts[0]!.id,completed:true};
    await assert.rejects(study.update(id,{...fields,partId:'introuvable'}),{code:'INVALID_BOOK_STUDY'});
    const saved=await study.update(id,fields);
    assert.equal(saved.revision,1);
    assert.deepEqual(saved.completedIds,['outline-1']);
    await assert.rejects(study.update(id,fields),{code:'BOOK_STUDY_CHANGED'});
    assert.deepEqual((await study.read(otherId)).completedIds,[]);
    const reopened=await makeBookStudy(root,sources);
    assert.equal((await reopened.read(id)).revision,1);
    version='b'.repeat(64);
    assert.equal((await reopened.read(id)).revision,0);
    await assert.rejects(reopened.update(id,{...fields,expectedRevision:1}),{code:'BOOK_STUDY_CHANGED'});
    version='a'.repeat(64);
    assert.deepEqual((await reopened.read(id)).completedIds,['outline-1']);
  }finally{await rm(root,{recursive:true,force:true});}
});
