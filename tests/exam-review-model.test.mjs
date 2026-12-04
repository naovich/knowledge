import assert from 'node:assert/strict';
import test from 'node:test';
import {buildExamReviewPlan,isExamDate} from '../apps/web/src/study-reviews/exam-review-model.ts';

const id=n=>'11111111-2222-4333-8444-'+String(n).padStart(12,'0');
const domainId=id(1),courseId=id(2);
const course=Object.freeze({id:courseId,domainId,level:'intermediate'});
const input=Object.freeze({domainId,courseId,examDate:'2028-02-29',expectedLevel:'intermediate'});
function plan(n,dueDate,reason='echeance',scope={},available=true){
  return Object.freeze({id:id(n),target:Object.freeze({domainId,courseId,sectionId:id(3),notionId:id(n+50),...scope}),
    notionName:'Homonyme',domainName:'Same domain label',courseName:'Same course label',sectionName:'Section',
    dueDate,reason,revision:1,createdAt:'2026-01-01T10:00:00.000Z',sessions:Object.freeze([]),available});
}

test('calendar gate includes real leap day, rejects impossible and timezone-bearing dates',()=>{
  assert.equal(isExamDate(input.examDate),true);
  assert.equal(isExamDate('2000-02-29'),true);
  for(const date of ['','0000-01-01','1900-02-29','2027-02-29','2028-04-31','2028-2-29','2028-02-29T00:00:00Z',' 2028-02-29','2028-02-29Z']){
    assert.equal(isExamDate(date),false,date);
    assert.deepEqual(buildExamReviewPlan({...input,examDate:date},course,[]),{status:'invalid_date',plans:[]});
  }
});

test('selection must match both real course IDs and its real recorded level',()=>{
  assert.deepEqual(buildExamReviewPlan({...input,expectedLevel:'expert'},course,[]),
    {status:'level_mismatch',actualLevel:'intermediate',plans:[]});
  for(const [request,scope] of [
    [input,null],
    [{...input,domainId:''},course],
    [{...input,courseId:'other'},course],
    [{...input,expectedLevel:'made-up'},course],
    [input,{...course,id:id(88)}],
    [input,{...course,domainId:id(99)}],
    [input,{...course,level:''}],
  ])assert.deepEqual(buildExamReviewPlan(request,scope,[]),{status:'invalid_scope',plans:[]});
});

test('plans only active exact-scope entries due no later than exam, with stable deliberate ties',()=>{
  const existing=Object.freeze([
    plan(17,'2028-02-29','entretien'),
    plan(11,'2028-02-29','objectif'),
    plan(16,'2028-02-29','echeance'),
    plan(10,'2028-02-29','echeance'),
    plan(15,'2028-02-28','entretien'),
    plan(12,'2028-03-01'),
    plan(13,'2028-02-28','echeance',{},false),
    plan(14,'2028-02-26','echeance',{courseId:id(999)}),
    plan(18,'2028-02-26','echeance',{domainId:id(998)}),
    plan(19,'2028-02-30'),
  ]);
  const expected=[15,10,16,11,17].map(id);
  const result=buildExamReviewPlan(input,course,existing);
  assert.equal(result.status,'ready');
  assert.deepEqual(result.plans.map(row=>row.id),expected);
  assert.deepEqual(buildExamReviewPlan(input,course,[...existing].reverse()).plans.map(row=>row.id),expected);
  assert.equal(existing[0].id,id(17));
  assert.equal(result.plans[0],existing[4]);
  assert.deepEqual(buildExamReviewPlan({...input,examDate:'2028-02-25'},course,existing),{status:'ready',plans:[]});
});
