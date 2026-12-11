import test from 'node:test';
import assert from 'node:assert/strict';
import {documentKind,filterDocuments,presentKinds} from './documents-model.ts';

const source=(id,kind,createdAt)=>({id,kind,createdAt});
test('E16-US10: documents filter by type and course, newest first',()=>{
  const list=[source('a','pdf','2026-12-01'),source('b','audio','2026-12-03'),source('c','video','2026-12-02'),source('d','web','2026-12-04')];
  assert.deepEqual(presentKinds(list),['pdf','web','media']);
  assert.equal(documentKind({kind:'video'}),'media');
  assert.equal(documentKind({}),'pdf');
  assert.deepEqual(filterDocuments(list,{}).map(item=>item.id),['d','b','c','a']);
  assert.deepEqual(filterDocuments(list,{kind:'media'}).map(item=>item.id),['b','c']);
  assert.deepEqual(filterDocuments(list,{courseSources:new Set(['a','d'])}).map(item=>item.id),['d','a']);
  assert.deepEqual(filterDocuments(list,{kind:'pdf',courseSources:new Set(['d'])}),[]);
});
