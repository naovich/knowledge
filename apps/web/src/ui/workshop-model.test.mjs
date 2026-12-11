import test from 'node:test';
import assert from 'node:assert/strict';
import {nextTab,readTab} from './workshop-model.ts';

test('E16-US14: tabs move with the arrows, wrap around and jump with Home and End',()=>{
  const ids=['plan','sources','ia'];
  assert.equal(nextTab(ids,'plan','ArrowRight'),'sources');
  assert.equal(nextTab(ids,'ia','ArrowRight'),'plan');
  assert.equal(nextTab(ids,'plan','ArrowLeft'),'ia');
  assert.equal(nextTab(ids,'sources','Home'),'plan');
  assert.equal(nextTab(ids,'plan','End'),'ia');
  assert.equal(nextTab(ids,'plan','a'),null);
  assert.equal(nextTab(ids,'gone','Tab'),null,'an unknown current tab never traps Tab');
  assert.equal(nextTab(ids,'gone','ArrowRight'),'plan');
  assert.equal(readTab(ids,'ia'),'ia');
  assert.equal(readTab(ids,'nope'),'plan');
  assert.equal(readTab(ids,undefined),'plan');
});
