import assert from 'node:assert/strict';
import test from 'node:test';
import {affectedText,descendants} from './delete-model.ts';

test('counts the descendants of a structure node by kind',()=>{
  const nodes=[
    {id:'m',parentId:'c',kind:'module'},{id:'a',parentId:'m',kind:'chapter'},{id:'b',parentId:'m',kind:'chapter'},
    {id:'s1',parentId:'a',kind:'section'},{id:'s2',parentId:'b',kind:'section'},{id:'s3',parentId:'b',kind:'section'},
  ];
  assert.deepEqual(descendants(nodes,'m'),{modules:0,chapters:2,sections:3});
  assert.deepEqual(descendants(nodes,'b'),{modules:0,chapters:0,sections:2});
  assert.deepEqual(descendants(nodes,'s1'),{modules:0,chapters:0,sections:0});
  assert.deepEqual(descendants(nodes,'c'),{modules:1,chapters:2,sections:3});
});

test('describes the affected contents in French',()=>{
  assert.equal(affectedText({chapters:2,sections:3},true),'2 chapitres et 3 sections avec leurs notions');
  assert.equal(affectedText({sections:1},true),'1 section avec leurs notions');
  assert.equal(affectedText({},true),'ses notions');
  assert.equal(affectedText({courses:3},false),'3 cours');
  assert.equal(affectedText({modules:1,chapters:2,sections:3},true),'1 module, 2 chapitres et 3 sections avec leurs notions');
});
