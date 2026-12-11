import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeProposals,proposalCourse,proposalPlace,proposalSource} from './proposals-model.ts';

const addition=(id,status,at,target={kind:'course',domainId:'d',courseId:'c'})=>({id,status,createdAt:at,target,sources:[{domain:'mdn.org',title:' MDN '}]});
const annotation=(id,status,at,target={kind:'notion',domainId:'d',courseId:'c',sectionId:'s',notionId:'n'})=>({id,status,createdAt:at,target,sources:[]});
test('E16-US11: enrichments and annotations waiting for a decision, newest first',()=>{
  const list=mergeProposals([addition('a1','proposed','2026-12-01'),addition('a2','rejected','2026-12-09')],[annotation('n1','proposed','2026-12-05'),annotation('n2','validated','2026-12-06')]);
  assert.deepEqual(list.map(item=>[item.kind,item.id]),[['annotation','n1'],['enrichment','a1']]);
});
test('E16-US11: each proposal says its course and its source',()=>{
  const names={domains:{d:'Web'},courses:{c:'CSS'},sources:{s:'Manuel'}};
  const [course,book,domain]=mergeProposals([addition('a','proposed','3'),addition('b','proposed','1',{kind:'domain',domainId:'d'})],
    [annotation('k','proposed','2',{kind:'book',sourceId:'s',partId:'p',preparedVersion:'v'})]);
  assert.equal(proposalPlace(course,names),'Web › CSS');
  assert.equal(proposalPlace(book,names),'Livre « Manuel »');
  assert.equal(proposalPlace(domain,names),'Web');
  assert.deepEqual(proposalCourse(course),{domainId:'d',courseId:'c'});
  assert.equal(proposalCourse(book),null);
  assert.equal(proposalSource(course),'MDN');
  assert.equal(proposalSource(book),null);
});
test('E16-US11: proposals of a deleted course or book are left out',async()=>{
  const {liveProposals}=await import('./proposals-model.ts');
  const list=mergeProposals([addition('a','proposed','2'),addition('gone','proposed','1',{kind:'course',domainId:'d',courseId:'x'})],
    [annotation('k','proposed','3',{kind:'book',sourceId:'s',partId:'p',preparedVersion:'v'}),annotation('old','proposed','4',{kind:'book',sourceId:'deleted',partId:'p',preparedVersion:'v'})]);
  assert.deepEqual(liveProposals(list,{domains:{d:'Web'},courses:{c:'CSS'},sources:{s:'Manuel'}}).map(item=>item.id),['k','a']);
});
