import assert from 'node:assert/strict';
import test from 'node:test';
import {addCivilDays,suggestMaintenanceReview} from '../apps/web/src/study-reviews/maintenance-review-model.ts';

const today='2028-02-28';
const attempts=assessments=>assessments.map((assessment,index)=>({
  id:String(index),occurredAt:'2028-02-26T14:00:00.000Z',assessment,nextDueDate:'2028-02-27',
}));
const maintenance=history=>({reason:'entretien',sessions:attempts(history)});
const suggestion=(history,current='recalled')=>suggestMaintenanceReview(maintenance(history),current,today);

test('maintenance is opt-in to a current assessment and never applied to other review reasons',()=>{
  assert.equal(suggestMaintenanceReview(maintenance([]),null,today),null);
  assert.equal(suggestMaintenanceReview(maintenance([]),undefined,today),null);
  for(const reason of ['echeance','objectif']){
    assert.equal(suggestMaintenanceReview({reason,sessions:[]},'recalled',today),null);
  }
  assert.equal(suggestMaintenanceReview(maintenance([]),'unknown',today),null);
});

test('one to four consecutive reported recalls suggest 7, 14, 30 and capped 60 days',()=>{
  assert.deepEqual(suggestion([]),{days:7,recalledStreak:1,dueDate:'2028-03-06'});
  assert.deepEqual(suggestion(['recalled']),{days:14,recalledStreak:2,dueDate:'2028-03-13'});
  assert.deepEqual(suggestion(['recalled','recalled']),{days:30,recalledStreak:3,dueDate:'2028-03-29'});
  assert.deepEqual(suggestion(['recalled','recalled','recalled']),{days:60,recalledStreak:4,dueDate:'2028-04-28'});
  assert.deepEqual(suggestion(Array(1000).fill('recalled')),{days:60,recalledStreak:4,dueDate:'2028-04-28'});
});

test('an explicit again is one day and stops the streak even when timestamps tie',()=>{
  assert.deepEqual(suggestion(['recalled','recalled'],'again'),{days:1,recalledStreak:0,dueDate:'2028-02-29'});
  assert.equal(suggestion(['recalled','recalled','again']).days,7);
  assert.equal(suggestion(['recalled','again','recalled']).days,14);
  assert.equal(suggestion(['again','recalled','recalled']).days,30);
  const plan=maintenance(['recalled','again','recalled']);
  plan.sessions[2].occurredAt='2028-01-01T04:00:00.000Z';
  assert.equal(suggestMaintenanceReview(plan,'recalled',today).days,14,'server append order survives wall-clock corrections');
});

test('calendar arithmetic preserves the given civil day across DST, year and leap boundaries',()=>{
  assert.equal(addCivilDays('2026-03-28',2),'2026-03-30');
  assert.equal(addCivilDays('2026-10-24',2),'2026-10-26');
  assert.equal(addCivilDays('2026-03-07',2),'2026-03-09');
  assert.equal(addCivilDays('2028-02-28',1),'2028-02-29');
  assert.equal(addCivilDays('2100-02-28',1),'2100-03-01');
  assert.equal(addCivilDays('2026-12-31',1),'2027-01-01');
  assert.equal(addCivilDays('0099-12-31',1),'0100-01-01');
  assert.equal(addCivilDays('0001-01-01',0),'0001-01-01');
});

test('reject invalid, unrepresentable or ambiguous civil dates and offsets',()=>{
  for(const date of ['0000-01-01','2026-02-29','2028-02-30','2026-4-05','2026-00-05','2026-01-00',
    '2026-01-32','2026-13-05','2026-04-31','2026-01-01Z','2026-01-01T00:00:00+01:00',' 2026-01-01','2026-01-01\n']){
    assert.equal(addCivilDays(date,1),null,date);
  }
  assert.equal(addCivilDays('9999-12-31',1),null);
  for(const offset of [1.5,-1,Infinity,Number.NaN,Number.MAX_SAFE_INTEGER])assert.equal(addCivilDays(today,offset),null);
  assert.equal(suggestMaintenanceReview(maintenance([]),'again','2027-02-29'),null);
});
