import assert from 'node:assert/strict';
import test from 'node:test';
import {DomainApiError} from './domain-model.ts';
import {inspectPrerequisiteEvidence,prerequisiteEvidenceLimit} from './prerequisite-evidence.ts';

const link=(id,relation='prerequisite')=>({id:'link-'+id,relation,target:{domainId:'d',courseId:'c',sectionId:'s',notionId:id,name:id}});
const data=(id,outcome)=>({courseId:'c',notionId:id,recall:{nature:'self-assessed-flashcard',total:outcome?1:0,
  recent:outcome?[{occurredAt:'2026-01-01T10:00:00Z',outcome}]:[]},reading:{status:'read'},mastery:{score:null}});

test('shows only exact declared prerequisites and separates self-report, missing and unknown',async()=>{
  const links=[link('A'),link('B'),link('C'),link('D'),link('E'),link('F'),link('G','related'),link('H','prerequisite_for'),link('B')];
  const loaded=[];
  const report=await inspectPrerequisiteEvidence(links,async target=>{
    loaded.push(target.notionId);
    switch(target.notionId){
      case 'A':return data('A','remembered');
      case 'B':return data('B','missed');
      case 'C':throw new DomainApiError('NOTION_NOT_FOUND','not found');
      case 'D':throw new Error('offline');
      case 'E':return data('E');
      case 'F':return data('different','hesitated');
    }
  },new AbortController().signal);
  assert.deepEqual(loaded,['A','B','C','D','E','F']);
  assert.deepEqual(report.rows.map(row=>[row.link.target.notionId,row.signal]),[
    ['C','unavailable-target'],['B','missed'],['D','unknown'],['F','unknown'],['E','no-recall'],['A','remembered'],
  ]);
});

test('bounds reads and abort does not look like missing evidence',async()=>{
  const links=Array.from({length:20},(_,i)=>link('n'+i));
  let reads=0;
  const report=await inspectPrerequisiteEvidence(links,async value=>{reads++;return data(value.notionId);},new AbortController().signal);
  assert.equal(report.total,20);
  assert.equal(reads,prerequisiteEvidenceLimit);
  const c=new AbortController();
  await assert.rejects(inspectPrerequisiteEvidence(links,async value=>{c.abort();return data(value.notionId);},c.signal),{name:'AbortError'});
});
