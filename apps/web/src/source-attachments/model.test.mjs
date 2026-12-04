import assert from 'node:assert/strict';
import test from 'node:test';
import { addSourceAttachment,attachmentReferenceView,distinguishTargets,listTargetAttachments,sourceReferences,targetTrail } from './model.ts';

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

test('un bloc ambigu est exclu sans retirer les pages PDF vérifiables indépendamment',()=>{
  const prepared={blocks:[
    {blockId:'b0001',sourceRef:{page:1}},
    {blockId:'b0001',sourceRef:{page:2}},
    {blockId:'b0002',sourceRef:{page:3}},
  ],tableOfContents:[{title:'Page indépendante',sourceRef:{page:2}}],processingLimits:[{code:'LIMIT',sourceRef:{page:4}}]};
  assert.deepEqual(sourceReferences({prepared}).map(item=>item.key),['page:2','page:3','page:4','block:b0002']);
  for(const kind of ['docx','text','audio','video','image'])
    assert.deepEqual(sourceReferences({kind,prepared}).map(item=>item.reference),[{blockId:'b0002'}]);
});
test('seule une référence PDF valide est une page et un repère ancien ne produit aucun fragment',()=>{
  const source={id:'s',filename:'Document'};
  const reference={page:2,blockId:'b0001'};
  assert.deepEqual(attachmentReferenceView({source,reference}),{page:2,label:'Page 2 · Bloc b0001'});
  assert.deepEqual(attachmentReferenceView({source:{...source,kind:'docx'},reference}),{label:'Bloc b0001'});
  assert.deepEqual(attachmentReferenceView({source:{...source,kind:'image'},reference:{page:2}}),{label:'Repère indisponible.'});
  assert.deepEqual(attachmentReferenceView({source,reference:{page:1.2}}),{label:'Repère indisponible.'});
  assert.deepEqual(attachmentReferenceView({source,reference,referenceStale:true}),{label:'Repère historique indisponible.'});
  assert.deepEqual(attachmentReferenceView({source,referenceStale:true}),{label:'Repère historique indisponible.'});
  assert.deepEqual(attachmentReferenceView({source}),{label:'Source entière'});
});

test('le jeton de préparation accompagne seulement le passage explicitement choisi',async t=>{
  const got=[];
  t.mock.method(globalThis,'fetch',async (_path,options)=>{
    got.push(JSON.parse(options.body));return Response.json({attachment:{id:'a'}});
  });
  const signal=new AbortController().signal,version='1'.repeat(64);
  await addSourceAttachment('a',target,'primary',{blockId:'b0001'},signal,version);
  await addSourceAttachment('a',target,'primary',undefined,signal,version);
  assert.deepEqual(got.map(body=>body.expectedPreparationVersion),[version,undefined]);
  assert.deepEqual(got.map(body=>body.reference),[{blockId:'b0001'},undefined]);
});
