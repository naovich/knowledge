import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExamRevisionPlan, toExamSessionSelection, validateExamDate } from './exam-revision.ts';

const today='2026-02-11';
const mk=(id,dueOn,outcome)=>({
  kind:'revision-suggestion',notion:{id,title:id},priority:'normal',timing:'upcoming',dueOn,
  reason:{kind:'spaced-after-validated-attempt',label:'Échéance de test'},
  ...(outcome?{result:{kind:'validated-attempt-result',occurredOn:today,outcome}}:{}),
  nextAction:{kind:'open-review',label:'Préparer'},
});
const course=(id,notions)=>({id,name:id,domainName:'domaine '+id,dueSuggestions:[],upcomingSuggestions:notions});
function dashboard(courses){return {referenceDate:today,courses};}

test('invalid civil date, past exam and unselected courses are rejected',()=>{
  assert.equal(validateExamDate('2026-02-30',today).ok,false);
  assert.equal(validateExamDate('2026-02-10',today).code,'past-date');
  assert.equal(validateExamDate(today,today).ok,true);
  assert.equal(buildExamRevisionPlan(dashboard([]),'other',today).code,'course-not-found');
});

test('isolates the course, prioritizes observed recall problems, caps at eight and excludes future',()=>{
  const selected=course('selected',[...Array.from({length:10},(_,i)=>mk('n'+i,'2026-02-12')),
    mk('weak','2026-02-13','missed'),mk('too-late','2026-02-22'),mk('invalid','2026-02-99')]);
  const excluded=course('excluded',[mk('do-not-mix',today,'missed')]);
  const result=buildExamRevisionPlan(dashboard([selected,excluded]),'selected','2026-02-14');
  assert.equal(result.ok,true);
  assert.equal(result.plan.items.length,8);
  assert.equal(result.plan.items[0].notion.id,'weak');
  assert.equal(result.plan.afterExamCount,1);
  assert.equal(result.plan.notSelectedBeforeExamCount,3);
  assert.equal(result.plan.items.some(item=>['do-not-mix','too-late','invalid'].includes(item.notion.id)),false);
  assert.equal(toExamSessionSelection(result.plan).courseId,'selected');
  assert.equal(toExamSessionSelection(result.plan).notionIds.length,8);
});
