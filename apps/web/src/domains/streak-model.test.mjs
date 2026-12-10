import assert from 'node:assert/strict';
import test from 'node:test';
import {softStreak} from './streak-model.ts';

const at=(day,hour=10)=>new Date(2026,11,day,hour).toISOString();
const now=new Date(2026,11,10,18);

test('la série souple compte les jours actifs et tolère un jour de pause',()=>{
  assert.deepEqual(softStreak([],now),{current:0,best:0,activeToday:false,keepBy:null,lastActive:null});
  // 6, 7, (8 off), 9, 10: one pause tolerated, four active days.
  const s=softStreak([at(6),at(7),at(7,20),at(9),at(10)],now);
  assert.equal(s.current,4);assert.equal(s.activeToday,true);assert.equal(s.keepBy,null);
  // Two days off in a row end the series.
  const broken=softStreak([at(1),at(2),at(3),at(6)],now);
  assert.equal(broken.best,3);assert.equal(broken.current,0,'last active the 6th: 7, 8, 9 off');
});

test('la série indique jusqu’à quand agir pour la garder',()=>{
  assert.equal(softStreak([at(9)],now).keepBy,'tomorrow','active yesterday: one day off is still allowed');
  assert.equal(softStreak([at(8)],now).keepBy,'today','active two days ago: today is the last day');
  assert.equal(softStreak([at(8)],now).current,1);
  assert.equal(softStreak([at(7)],now).current,0);
  assert.equal(softStreak(['pas une date',at(11)],now).current,0,'invalid and future dates are ignored');
  const ahead=softStreak([new Date(now.getTime()+120_000).toISOString()],now);
  assert.deepEqual([ahead.current,ahead.activeToday],[1,true],'a clock slightly ahead still counts for today');
});
