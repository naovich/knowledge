import assert from 'node:assert/strict';
import test from 'node:test';
import { addStructureNode,applyCoursePlanDraft,listStructure,neighboringOrder,orderedChildren,readStructureSnapshot,saveStructureOrder,structureNameError } from './structure-model.ts';

test('ordre explicite des frères, doublons distingués par id et position',()=>{
  const moduleA={id:'a',kind:'module',parentId:'course',name:'Intro',position:1};
  const moduleB={id:'b',kind:'module',parentId:'course',name:'Intro',position:2};
  const child={id:'c',kind:'chapter',parentId:'a',name:'Chapitre',position:1};
  const initial=[moduleB,child,moduleA];
  assert.deepEqual(orderedChildren(initial,'course'),[moduleA,moduleB]);
  assert.deepEqual(neighboringOrder(initial,'course','b',-1),{order:['b','a'],expectedOrder:['a','b']});
  assert.equal(neighboringOrder(initial,'course','a',-1),null);
  assert.ok(structureNameError(' \n '));
});

test('URL, parent et comparaison optimiste correspondent au contrat, pas d’objectif pour la section',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push({path,body:options.body?JSON.parse(options.body):undefined,method:options.method});
    if(String(path).endsWith('/apply-draft'))return Response.json({nodes:[],structureRevision:3,replayed:false});
    return Response.json(options.method==='POST'?{node:{id:'section'}}:{nodes:[],structureRevision:2});
  });
  const signal=new AbortController().signal;
  assert.deepEqual(await listStructure('domain/1','course/1',signal),[]);
  assert.equal((await readStructureSnapshot('domain/1','course/1',signal)).structureRevision,2);
  assert.equal((await addStructureNode('domain/1','course/1','section','chapter',{name:' Exemple ',description:'  ',goal:'ignoré'},signal)).id,'section');
  await saveStructureOrder('domain/1','course/1','course/1',{order:['b','a'],expectedOrder:['a','b']},signal);
  const draft={schemaVersion:1,draftId:'draft',courseId:'course/1',title:'Plan',targetLevel:'beginner',sourceIds:[],modules:[],createdAt:'x',updatedAt:'x',proposalKind:'deterministic-preview'};
  await applyCoursePlanDraft('domain/1','course/1',draft,2,signal);
  const path='/api/domains/domain%2F1/courses/course%2F1/structure';
  assert.deepEqual(calls,[
    {path,method:'GET',body:undefined},
    {path,method:'GET',body:undefined},
    {path,method:'POST',body:{parentId:'chapter',kind:'section',name:'Exemple'}},
    {path:path+'/order',method:'PATCH',body:{parentId:'course/1',order:['b','a'],expectedOrder:['a','b']}},
    {path:path+'/apply-draft',method:'POST',body:{applicationId:'draft',expectedStructureRevision:2,draft}},
  ]);
});
