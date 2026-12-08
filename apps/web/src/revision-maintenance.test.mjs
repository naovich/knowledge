import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMaintenancePlan } from './revision-maintenance.ts';

const row=(id,dueOn)=>({notion:{id,title:id},priority:'normal',dueOn,reason:{kind:'new-notion',label:'Première échéance'}});
const group=(id,dueSuggestions,upcomingSuggestions)=>({id,name:id,domainName:'domaine',dueSuggestions,upcomingSuggestions});

test('picks no more than five from one course and computes seven civil days across months',()=>{
  const selected=group('chosen',[row('late','2026-01-28'),row('today','2026-01-31')],
    [row('today','2026-01-31'),row('a','2026-02-01'),row('b','2026-02-02'),row('boundary','2026-02-07'),row('excluded','2026-02-08'),row('bad','2026-01-99')]);
  const result=buildMaintenancePlan({referenceDate:'2026-01-31',courses:[selected,group('other',[row('foreign','2026-01-21')],[])]},'chosen');
  assert.equal(result.ok,true);
  assert.equal(result.plan.windowEnd,'2026-02-07');
  assert.deepEqual(result.plan.items.map(item=>item.notion.id),['late','today','a','b','boundary']);
});

test('requires a valid reference date and a selected course',()=>{
  const courses=[group('chosen',[],[])];
  assert.equal(buildMaintenancePlan({referenceDate:'2026-01-31',courses},''),null);
  assert.equal(buildMaintenancePlan({referenceDate:'2026-02-31',courses},'chosen').ok,false);
  assert.equal(buildMaintenancePlan({referenceDate:'2026-01-31',courses},'missing').ok,false);
});
