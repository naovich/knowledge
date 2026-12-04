import assert from 'node:assert/strict';
import test from 'node:test';
import { courseErrors,createCourse,listCourses,targetLevels } from './course-model.ts';

test('le cours exige un nom et un niveau cible valide',()=>{
  const base={name:'  ',level:'',description:'',goal:''};
  assert.ok(courseErrors(base).name);
  assert.ok(courseErrors(base).level);
  assert.ok(courseErrors({...base,name:'N'.repeat(161),level:'unknown'}).name);
  for(const key of Object.keys(targetLevels))assert.deepEqual(courseErrors({...base,name:'Probabilités',level:key}),{name:'',level:''});
});

test('la création est liée au domaine et un cours peut rester vide',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push({path,body:options.body?JSON.parse(options.body):undefined,method:options.method});
    return Response.json(options.method==='POST'?{course:{id:'course'}}:{courses:[]});
  });
  const signal=new AbortController().signal;
  assert.deepEqual(await listCourses('domain/1',signal),[]);
  assert.equal((await createCourse('domain/1',{name:' Probabilités ',level:'beginner',description:'',goal:' '},signal)).id,'course');
  assert.deepEqual(calls,[
    {path:'/api/domains/domain%2F1/courses',method:'GET',body:undefined},
    {path:'/api/domains/domain%2F1/courses',method:'POST',body:{name:'Probabilités',level:'beginner'}},
  ]);
});
