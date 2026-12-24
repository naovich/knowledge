import test from 'node:test';
import assert from 'node:assert/strict';
import {duePhrase,pickQuickSession,quickSessionLimit,summarizeSession} from './revision-quick.ts';

const due=(id,priority='normal',kind='reminder-needed')=>({notion:{id,title:id},priority,timing:'due',reason:{kind}});
test('E16-US08: one click picks the course with the most due notions, in the planning order',()=>{
  const planning={courses:[
    {id:'a',dueSuggestions:[due('a1')]},
    {id:'b',dueSuggestions:[due('b1'),due('b2','high','new-notion'),due('gone')]},
    {id:'c',dueSuggestions:[due('c1'),due('c2'),due('c3')]},
  ]};
  const catalog=[{id:'a',name:'A',notions:[{id:'a1'}]},{id:'b',name:'B',notions:[{id:'b1'},{id:'b2'}]}];
  assert.deepEqual(pickQuickSession(planning,catalog),{courseId:'b',courseName:'B',notionIds:['b1','b2'],newCount:1,totalDue:3,courses:2});
});
test('E16-US08: a one-click session stays short',()=>{
  const ids=Array.from({length:30},(_,i)=>'n'+i);
  const quick=pickQuickSession({courses:[{id:'a',dueSuggestions:ids.map(id=>due(id))}]},[{id:'a',name:'A',notions:ids.map(id=>({id}))}]);
  assert.equal(quick.notionIds.length,quickSessionLimit);assert.equal(quick.totalDue,30);
});
test('E16-US08: nothing due gives no quick session',()=>{
  assert.equal(pickQuickSession({courses:[{id:'a',dueSuggestions:[]}]},[{id:'a',name:'A',notions:[{id:'a1'}]}]),null);
});
test('a notion never practised is announced as new, not as one to see again',()=>{
  assert.equal(duePhrase(1,0),'1 notion à revoir');
  assert.equal(duePhrase(3,3),'3 notions à découvrir');
  assert.equal(duePhrase(5,3),'2 notions à revoir et 3 à découvrir');
});
test('a verdict given by the AI on a written answer decides its side of the summary',()=>{
  const summary=summarizeSession([
    {notionId:'n1',notionName:'Un',outcome:'submitted',aiVerdict:'complete'},
    {notionId:'n2',notionName:'Deux',outcome:'submitted',aiVerdict:'partial'},
  ]);
  assert.deepEqual(summary.succeeded.map(item=>item.id),['n1']);
  assert.deepEqual(summary.toReview.map(item=>item.id),['n2']);
  assert.equal(summary.written,0);
});
test('E16-US08: the end of session separates successes and notions to review',()=>{
  const summary=summarizeSession([
    {notionId:'n1',notionName:'Un',outcome:'remembered'},
    {notionId:'n2',notionName:'Deux',outcome:'incorrect'},
    {notionId:'n2',notionName:'Deux',outcome:'correct'},
    {notionId:'n3',notionName:'Trois',outcome:'submitted'},
    {notionId:'n4',notionName:'Quatre',outcome:'hesitated'},
  ]);
  assert.deepEqual(summary.succeeded,[{id:'n1',name:'Un'}]);
  assert.deepEqual(summary.toReview,[{id:'n2',name:'Deux'},{id:'n4',name:'Quatre'}]);
  assert.equal(summary.written,1);assert.equal(summary.total,5);
});
