import assert from 'node:assert/strict';
import test from 'node:test';

import {proposeCoursePlan,readCoursePlanDraft,storeCoursePlanDraft} from './course-plan-model.ts';

const source=(id,name,prepared)=>({id,filename:name,kind:'pdf',context:null,createdAt:'2026-01-01T00:00:00.000Z',status:'ready',prepared});

test('la prévisualisation multi-source préfère les artefacts S2 existants et conserve seulement les blocs S1 vérifiés',()=>{
  const first=source('source-a','Source A.pdf',{blocks:[
    {blockId:'b0001',text:'Texte A',sourceRef:{page:2}},
  ],tableOfContents:[]});
  const second=source('source-b','Source B.pdf',{blocks:[
    {blockId:'b0002',text:'Texte B',sourceRef:{page:4}},
  ],tableOfContents:[{title:'Chapitre B',blockId:'b0002',sourceRef:{page:4}}]});
  const draft=proposeCoursePlan({courseId:'course-1',courseName:'Cours test',targetLevel:'advanced',now:'2026-02-01T00:00:00.000Z',artifacts:[
    {source:first,summary:{enabled:true,mode:'mock',simulated:true,canGenerate:true,reason:null,summary:{status:'ready',text:'Résumé existant',citations:[{blockId:'b0001',page:2}],warnings:[],generatedAt:'2026-01-01',executionMode:'mock'}},concepts:{enabled:true,mode:'mock',simulated:true,canGenerate:true,reason:null,analysis:{status:'ready',warnings:[],generatedAt:'2026-01-01',executionMode:'mock',candidates:[{title:'Concept A',description:'Description A',citations:[{blockId:'b0001',page:2},{blockId:'inconnu',page:9}]}]}}},
    {source:second,summary:null,concepts:null},
  ]});
  assert.equal(draft.proposalKind,'deterministic-preview');
  assert.equal(draft.targetLevel,'advanced');
  assert.deepEqual(draft.sourceIds,['source-a','source-b']);
  assert.equal(draft.modules[0].description,'Résumé existant');
  assert.equal(draft.modules[0].basis,'s2-mock');
  assert.deepEqual(draft.modules[0].refs,[{sourceId:'source-a',sourceName:'Source A.pdf',blockId:'b0001',page:2}]);
  assert.equal(draft.modules[0].items[0].title,'Concept A');
  assert.equal(draft.modules[0].items[0].basis,'s2-mock');
  assert.deepEqual(draft.modules[0].items[0].refs,[{sourceId:'source-a',sourceName:'Source A.pdf',blockId:'b0001',page:2}]);
  assert.equal(draft.modules[1].items[0].title,'Chapitre B');
  assert.equal(draft.modules[1].items[0].basis,'s1-outline');
  assert.deepEqual(draft.modules[1].items[0].refs,[{sourceId:'source-b',sourceName:'Source B.pdf',blockId:'b0002',page:4}]);
});

test('les résultats S2 vides, sans référence vérifiée ou issus du mode LLM ne sont jamais étiquetés mock',()=>{
  const prepared={blocks:[{blockId:'b0001',text:'Texte vérifié',sourceRef:{page:1}}],tableOfContents:[]};
  const artifacts=['empty','unverified','llm'].map((kind,index)=>{
    const executionMode=kind==='llm'?'llm':'mock',simulated=kind!=='llm';
    return {source:source('source-'+kind,kind+'.pdf',prepared),
      summary:{enabled:true,mode:executionMode,simulated,canGenerate:true,reason:null,summary:{
        status:kind==='empty'?'empty':'ready',text:kind==='empty'?'':'Résumé '+kind,
        citations:[{blockId:kind==='unverified'?'absent':'b0001',page:1}],warnings:[],generatedAt:'2026-01-01',executionMode,
      }},concepts:{enabled:true,mode:executionMode,simulated,canGenerate:true,reason:null,analysis:{
        status:kind==='empty'?'empty':'ready',warnings:[],generatedAt:'2026-01-01',executionMode,
        candidates:[{title:'Concept '+index,citations:[{blockId:kind==='unverified'?'absent':'b0001',page:1}]}],
      }}};
  });
  const draft=proposeCoursePlan({courseId:'course-safe',courseName:'Cours sûr',targetLevel:'intermediate',artifacts});
  assert(draft.modules.every(module=>module.basis==='deterministic'));
  assert(draft.modules.every(module=>module.items.every(item=>item.basis==='s1-block')));
});

test('le brouillon local est isolé par cours et les données corrompues sont ignorées',()=>{
  const values=new Map();
  const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const draft=proposeCoursePlan({courseId:'course-a',courseName:'Cours A',targetLevel:'beginner',now:'2026-02-01T00:00:00.000Z',artifacts:[
    {source:source('source-a','A.pdf',{blocks:[{blockId:'b0001',text:'A'}]}),summary:null,concepts:null},
  ]});
  assert.equal(storeCoursePlanDraft(draft,storage),true);
  assert.equal(readCoursePlanDraft('course-a',storage)?.title,'Plan proposé — Cours A');
  assert.equal(readCoursePlanDraft('course-b',storage),null);
  values.set('knowledge.course-plan-preview.v1.course-a','{"schemaVersion":1}');
  assert.equal(readCoursePlanDraft('course-a',storage),null);
});

test('le chargement refuse les pages non positives et les identifiants de source dangereux dans toutes les références',()=>{
  const values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const draft=proposeCoursePlan({courseId:'course-a',courseName:'Cours A',targetLevel:'beginner',artifacts:[
    {source:source('source-a','A.pdf',{blocks:[{blockId:'b0001',text:'A',sourceRef:{page:2}}]}),summary:null,concepts:null},
  ]});
  assert.equal(storeCoursePlanDraft(draft,storage),true);
  const key='knowledge.course-plan-preview.v1.course-a',valid=JSON.parse(values.get(key));
  valid.modules[0].refs=[{sourceId:'source-a',sourceName:'A.pdf',blockId:'b0001',page:0}];
  values.set(key,JSON.stringify(valid));
  assert.equal(readCoursePlanDraft('course-a',storage),null,'module refs validate positive pages');
  valid.modules[0].refs=[];
  valid.modules[0].items[0].refs[0].sourceId='../source-a';
  values.set(key,JSON.stringify(valid));
  assert.equal(readCoursePlanDraft('course-a',storage),null,'item refs validate safe source ids');
});
