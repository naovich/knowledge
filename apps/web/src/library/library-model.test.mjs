import test from 'node:test';
import assert from 'node:assert/strict';
import {coursesWithTag,matchesSearch} from './library-model.ts';

const course={name:'Optique géométrique',domainName:'Physique',chapters:[{name:'Réfraction',notions:[{title:'Loi de Snell'}]}]};
test('E16-US06: search matches course, domain, chapter and notion, without accents or case',()=>{
  assert.equal(matchesSearch(course,''),true);
  assert.equal(matchesSearch(course,'optique'),true);
  assert.equal(matchesSearch(course,'PHYSIQUE geometrique'),true);
  assert.equal(matchesSearch(course,'refraction'),true);
  assert.equal(matchesSearch(course,'snell'),true);
  assert.equal(matchesSearch(course,'snell chimie'),false);
});
test('E16-US06: a tag reaches a course through itself, its parts or its domain',()=>{
  const courses=[{courseId:'c1',domainId:'d1'},{courseId:'c2',domainId:'d1'},{courseId:'c3',domainId:'d2'}];
  const ids=coursesWithTag({tag:{id:'t'},items:[
    {target:{kind:'course',id:'c3'}},
    {target:{kind:'notion',id:'n',domainId:'d1',courseId:'c1'}},
  ]},courses);
  assert.deepEqual([...ids].sort(),['c1','c3']);
  assert.deepEqual([...coursesWithTag({tag:{id:'t'},items:[{target:{kind:'domain',id:'d1'}}]},courses)].sort(),['c1','c2']);
});
test('E16-US06: notions outside a chapter are searched too',()=>{
  assert.equal(matchesSearch({...course,looseNotions:[{title:'Dioptre plan'}]},'dioptre'),true);
});
