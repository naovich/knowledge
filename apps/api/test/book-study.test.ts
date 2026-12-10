import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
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

test('bookmark tracks resume separately from completed passages and uses the same revision guard',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-book-resume-test-'));
  const id='00000000-0000-0000-0000-000000000001';
  const preparedVersion='c'.repeat(64);
  const sources={preparedSnapshot:async()=>({source:{id,filename:'repères.pdf',kind:'pdf' as const,context:'Livre',
    createdAt:'2026-03-01T10:00:00.000Z',status:'ready' as const},prepared:outline,preparedVersion})};
  try{
    const study=await makeBookStudy(root,sources);
    const initial=await study.read(id);
    const partId=initial.parts[0]!.id;
    assert.equal(initial.resumePartId,null);
    const keep=await study.update(id,{preparedVersion,partId,expectedRevision:0,bookmark:true});
    assert.equal(keep.resumePartId,partId);
    assert.deepEqual(keep.completedIds,[]);
    const checked=await study.update(id,{preparedVersion,partId,expectedRevision:1,completed:true});
    assert.equal(checked.resumePartId,partId);
    assert.deepEqual(checked.completedIds,[partId]);
    const reopened=await makeBookStudy(root,sources);
    assert.equal((await reopened.read(id)).resumePartId,partId);
    await assert.rejects(reopened.update(id,{preparedVersion,partId,expectedRevision:1,bookmark:false}),{code:'BOOK_STUDY_CHANGED'});
    const cleared=await reopened.update(id,{preparedVersion,partId,expectedRevision:2,bookmark:false});
    assert.equal(cleared.resumePartId,null);
    assert.deepEqual(cleared.completedIds,[partId]);
  }finally{await rm(root,{recursive:true,force:true});}
});


test('legacy progress is retained, invalid bookmark IDs are refused, and moving the bookmark is independent',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-book-resume-legacy-'));
  const id='00000000-0000-0000-0000-000000000001',preparedVersion='d'.repeat(64);
  const prepared={...outline,tableOfContents:[...outline.tableOfContents!,{kind:'chapter_title',title:'Deuxième chapitre',sourceRef:{page:12}}]};
  const sources={preparedSnapshot:async()=>({source:{id,filename:'ancien.pdf',kind:'pdf' as const,context:'Livre',
    createdAt:'2026-03-01T10:00:00.000Z',status:'ready' as const},prepared,preparedVersion})};
  try{
    const study=await makeBookStudy(root,sources);
    const initial=await study.read(id);
    const [first,second]=initial.parts;
    const path=join(root,'book-study',createHash('sha256').update(JSON.stringify([id,preparedVersion])).digest('hex')+'.json');
    await writeFile(path,JSON.stringify({sourceId:id,preparedVersion,revision:1,completedIds:[first!.id]}),{mode:0o600});
    // Ids of an older reading of the outline (page markers before S1 chapters were recognised) are dropped, not fatal.
    await writeFile(path,JSON.stringify({sourceId:id,preparedVersion,revision:1,completedIds:['page-1',first!.id],resumePartId:'page-6',selection:['page-1']}),{mode:0o600});
    const stale=await study.read(id);
    assert.deepEqual([stale.completedIds,stale.resumePartId,stale.selection,stale.revision],[[first!.id],null,null,1]);
    await writeFile(path,JSON.stringify({sourceId:id,preparedVersion,revision:1,completedIds:[],selection:[]}),{mode:0o600});
    assert.deepEqual((await study.read(id)).selection,[],'an empty selection chosen by the learner is kept');
    await writeFile(path,JSON.stringify({sourceId:id,preparedVersion,revision:1,completedIds:[first!.id]}),{mode:0o600});
    const legacy=await study.read(id);
    assert.equal(legacy.resumePartId,null);
    assert.deepEqual(legacy.completedIds,[first!.id]);
    await assert.rejects(study.update(id,{preparedVersion,expectedRevision:1,partId:'introuvable',bookmark:true}),{code:'INVALID_BOOK_STUDY'});
    await assert.rejects(study.update(id,{preparedVersion,expectedRevision:1,partId:first!.id,completed:true,bookmark:true}),{code:'INVALID_BOOK_STUDY'});
    await assert.rejects(study.update(id,{preparedVersion,expectedRevision:1,partId:first!.id,unknown:true}),{code:'INVALID_BOOK_STUDY'});
    const firstBookmark=await study.update(id,{preparedVersion,expectedRevision:1,partId:first!.id,bookmark:true});
    assert.equal(firstBookmark.resumePartId,first!.id);
    const moved=await study.update(id,{preparedVersion,expectedRevision:2,partId:second!.id,bookmark:true});
    assert.equal(moved.resumePartId,second!.id);
    assert.deepEqual(moved.completedIds,[first!.id]);
    assert.deepEqual(await study.update(id,{preparedVersion,expectedRevision:3,partId:first!.id,bookmark:false}),moved);
    assert.deepEqual(await study.read(id),moved);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('manual study selection is revisioned and never overwrites a bookmark or checked progress',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-book-selection-'));
  const id='00000000-0000-0000-0000-000000000001',preparedVersion='e'.repeat(64);
  const prepared={...outline,tableOfContents:[...outline.tableOfContents!,{kind:'chapter_title',title:'À laisser de côté',sourceRef:{page:15}}]};
  const sources={preparedSnapshot:async()=>({source:{id,filename:'selection.pdf',kind:'pdf' as const,context:'Livre',
    createdAt:'2026-03-01T10:00:00.000Z',status:'ready' as const},prepared,preparedVersion})};
  try{
    const study=await makeBookStudy(root,sources);
    const initial=await study.read(id);
    const [first,second]=initial.parts;
    assert.equal(initial.selection,null);
    await study.update(id,{preparedVersion,expectedRevision:0,partId:first!.id,completed:true});
    await study.update(id,{preparedVersion,expectedRevision:1,partId:first!.id,bookmark:true});
    await assert.rejects(study.update(id,{preparedVersion,expectedRevision:2,selection:['introuvable']}),{code:'INVALID_BOOK_STUDY'});
    await assert.rejects(study.update(id,{preparedVersion,expectedRevision:2,selection:[second!.id,second!.id]}),{code:'INVALID_BOOK_STUDY'});
    const selected=await study.update(id,{preparedVersion,expectedRevision:2,selection:[second!.id]});
    assert.deepEqual(selected.selection,[second!.id]);
    assert.deepEqual(selected.completedIds,[first!.id]);
    assert.equal(selected.resumePartId,first!.id);
    await assert.rejects(study.update(id,{preparedVersion,expectedRevision:2,selection:[]}),{code:'BOOK_STUDY_CHANGED'});
    const reopened=await makeBookStudy(root,sources);
    assert.deepEqual(await reopened.read(id),selected);
    const reset=await reopened.update(id,{preparedVersion,expectedRevision:3,selection:null});
    assert.equal(reset.selection,null);
    assert.deepEqual(reset.completedIds,[first!.id]);
    assert.equal(reset.resumePartId,first!.id);
  }finally{await rm(root,{recursive:true,force:true});}
});
