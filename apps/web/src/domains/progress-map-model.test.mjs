import assert from 'node:assert/strict';
import test from 'node:test';
import {mapStateOrder,progressShare,readMapFocus} from './progress-map-model.ts';

const a='0b9f1f0e-1111-4c4c-8888-000000000001',b='0b9f1f0e-1111-4c4c-8888-000000000002',c='0b9f1f0e-1111-4c4c-8888-000000000003';

test('la place ouverte sur la carte se relit depuis l’adresse, du domaine au chapitre',()=>{
  assert.deepEqual(readMapFocus({domainId:a,courseId:b,chapterId:c}),{domainId:a,courseId:b,chapterId:c});
  assert.deepEqual(readMapFocus({courseId:b,chapterId:c}),{domainId:undefined,courseId:undefined,chapterId:undefined});
  assert.deepEqual(readMapFocus({domainId:a,chapterId:c}),{domainId:a,courseId:undefined,chapterId:undefined});
  assert.deepEqual(readMapFocus({domainId:'../x',courseId:b}),{domainId:undefined,courseId:undefined,chapterId:undefined});
});

test('la jauge montre la part de notions maîtrisées et la légende suit la progression',()=>{
  assert.equal(progressShare({score:null,coverage:null,notions:0,mastered:0,fragile:0}),0);
  assert.equal(progressShare({score:70,coverage:100,notions:3,mastered:2,fragile:0}),67);
  assert.deepEqual(mapStateOrder,['not-started','discovery','fragile','in-progress','mastered','advanced']);
});
