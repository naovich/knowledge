import assert from 'node:assert/strict';
import test from 'node:test';
import { addSourceAttachment,distinguishTargets,listTargetAttachments,sourceReferences,targetTrail } from './model.ts';

const target={domainId:'d',courseId:'c',sectionId:'s',id:'n',kind:'notion',domainName:'Mathématiques',courseName:'Probas',
  chapterName:'Bayes',sectionName:'Cas simple',name:'Conditionnelles'};

test('conserve le passage S1 et signale les intitulés d’éléments homonymes',()=>{
  const prepared={blocks:[{blockId:'b1',text:' Passage  cité ',sourceRef:{page:1}}],
    tableOfContents:[{title:'Chapitre',sourceRef:{page:3}}],processingLimits:[{code:'LIMIT',sourceRef:{page:4}}]};
  const options=sourceReferences({kind:'pdf',prepared});
  assert.deepEqual(options.map(x=>x.key),['page:1','page:3','page:4','block:b1']);
  assert.deepEqual(options.at(-1).reference,{blockId:'b1',page:1});
  assert.deepEqual(sourceReferences({kind:'docx',prepared})[0].reference,{blockId:'b1'});
  assert.match(targetTrail(target),/Bayes › Cas simple › Notion : Conditionnelles$/u);
  const choices=distinguishTargets([target,{...target,id:'n2'}]);
  assert.match(choices[0].label,/\(1\/2\)$/u);
  assert.match(choices[1].label,/\(2\/2\)$/u);
});
test('le rattachement transmet des identifiants stricts, un rôle et une référence validable',async t=>{
  const got=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    got.push([path,options.method,options.body?JSON.parse(options.body):null]);
    return Response.json(options.method==='POST'?{attachment:{id:'a'}}:{attachments:[]});
  });
  const signal=new AbortController().signal;
  assert.equal((await addSourceAttachment('x/y',target,'primary',{blockId:'b1',page:1},signal)).id,'a');
  assert.deepEqual(await listTargetAttachments(target,signal),[]);
  assert.deepEqual(got,[
    ['/api/sources/x%2Fy/attachments','POST',{
      target:{kind:'notion',domainId:'d',courseId:'c',sectionId:'s',id:'n'},role:'primary',reference:{blockId:'b1',page:1},
    }],
    ['/api/source-attachments?kind=notion&domainId=d&courseId=c&id=n&sectionId=s','GET',null],
  ]);
});
