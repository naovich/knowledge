import assert from 'node:assert/strict';
import test from 'node:test';
import {badges,dailyQuests} from './gamification-model.ts';

const streak=(best)=>({current:best,best,activeToday:true,keepBy:null,lastActive:null});

test('les badges suivent leur règle visible et montrent la progression',()=>{
  const list=badges({exercise:1,success:30,read:3,mastered:0,boss:1},streak(7));
  const by=Object.fromEntries(list.map(badge=>[badge.id,badge]));
  assert.equal(by['first-step'].earned,true);
  assert.deepEqual([by.diligent.earned,by.diligent.value,by.diligent.target],[false,1,50]);
  assert.deepEqual([by.sharp.earned,by.sharp.value],[true,25],'progress is capped at the target');
  assert.equal(by.regular.earned,true);
  assert.deepEqual([by['boss-slayer'].earned,by['boss-hunter'].value],[true,1]);
  assert.ok(list.every(badge=>badge.rule.length>0));
});

test('les quêtes du jour ne comptent que les actions du jour local',()=>{
  const now=new Date(2026,11,10,18);
  const at=(day,hour)=>new Date(2026,11,day,hour).toISOString();
  const quests=dailyQuests([
    {at:at(10,9),kind:'success'},{at:at(10,10),kind:'answer'},{at:at(10,11),kind:'read',notionId:'a'},{at:at(10,12),kind:'read',notionId:'a'},{at:at(9,23),kind:'success'},
  ],now);
  const by=Object.fromEntries(quests.map(quest=>[quest.id,quest]));
  assert.deepEqual([by.revise.value,by.revise.done],[2,false]);
  assert.equal(by.succeed.value,1,'yesterday does not count');
  assert.deepEqual([by.read.done,by.read.value],[true,1],'the same notion counts once');
});
