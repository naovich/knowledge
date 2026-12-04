import assert from 'node:assert/strict';
import test from 'node:test';

import { importantNotionStatuses, reconcileImportantNotions, type ImportantNotionContext } from '../src/s3-important-notions.ts';

const first={id:'11111111-1111-4111-8111-111111111111',name:'Mémoire',domainId:'d1111111-1111-4111-8111-111111111111',
  courseId:'c1111111-1111-4111-8111-111111111111',sectionId:'e1111111-1111-4111-8111-111111111111'};
const second={id:'22222222-2222-4222-8222-222222222222',name:'Mémoire',domainId:'d2222222-2222-4222-8222-222222222222',
  courseId:'c2222222-2222-4222-8222-222222222222',sectionId:'e2222222-2222-4222-8222-222222222222'};
const context:ImportantNotionContext={
  documentId:'a1b2c3d4e5f67890',
  blocks:[{blockId:'b0001',sourceRef:{page:4}},{blockId:'b0002',sourceRef:{timestampStartSec:0,timestampEndSec:12.5}},{blockId:'b0003'}],
  candidates:[
    {id:'candidate:0',sourceBlockIds:['b0001']},
    {id:'candidate:1',sourceBlockIds:['b0002','b0003']},
    {id:'candidate:2',sourceBlockIds:[]},
  ],
  existingNotions:[{...first,sourceBlockIds:['b0001']},second],
};
const cite=(blockId:string)=>({documentId:context.documentId,blockId});
const wrap=(...notions:unknown[])=>({result:{kind:'important_notions',notions}});
const candidate=(id='candidate:0')=>({kind:'candidate',id});
const base={label:'Mémoire',selectedFrom:candidate()};

test('reconciles genuine block and existing identities, preserves homonyms and keeps missing qualification absent',()=>{
  const result=reconcileImportantNotions({...wrap(
    {...base,description:'Rétention de connaissances',status:'close',closeTo:[{notionId:first.id},{notionId:second.id}],sourceRefs:[cite('b0001')]},
    {...base,selectedFrom:candidate('candidate:1'),label:'Mémoire',sourceRefs:[cite('b0002'),cite('b0003')],justification:'Contexte de l’informatique.'},
    {...base,selectedFrom:candidate('candidate:2'),label:'Complément'},
  ),aiOnlyParts:[{description:'Complément non sourcé.'}]},context);
  assert(result.ok);
  const [a,b,c]=result.result.notions;
  assert.equal(a?.status,'close');assert.deepEqual(a?.closeTo,[first,second]);
  assert.deepEqual(a?.sourceRefs,[{...cite('b0001'),page:4}]);
  assert.equal(a?.label,b?.label);
  assert.notDeepEqual(a?.selectedFrom,b?.selectedFrom);
  assert(!Object.hasOwn(b??{},'status'));
  assert.deepEqual(b?.sourceRefs,[{...cite('b0002'),timestampStartSec:0,timestampEndSec:12.5},cite('b0003')]);
  assert.deepEqual(c?.sourceRefs,[]);
  assert.deepEqual(result.aiOnlyParts,[{description:'Complément non sourcé.'}]);
  assert.deepEqual(reconcileImportantNotions(wrap(),context),{ok:true,result:{kind:'important_notions',notions:[]}});
});

test('allows only exact S3 status enums and rejects contradictory or ambiguous qualification without changing statuses',()=>{
  const exact=['already_present','mastered','weak'];
  for(const status of importantNotionStatuses){
    const row={...base,status,...(exact.includes(status)?{closeTo:[{notionId:first.id}]}:{})};
    const result=reconcileImportantNotions(wrap(row),context);
    assert(result.ok,status);
    assert.equal(result.result.notions[0]?.status,status);
  }
  for(const status of ['NEW','déjà présente','ambiguous','unknown',' mastered ',null,undefined]){
    assert.deepEqual(reconcileImportantNotions(wrap({...base,status}),context),
      {ok:false,error:{code:'INVALID_STATUS',path:'result.notions.0.status'}});
  }
  for(const row of [
    {...base,status:'new',closeTo:[{notionId:first.id}]},
    {...base,status:'new',selectedFrom:{kind:'existing_notion',id:first.id}},
    {...base,status:'already_present'},
    {...base,status:'mastered',closeTo:[{notionId:first.id},{notionId:second.id}]},
    {...base,status:'weak',selectedFrom:{kind:'existing_notion',id:first.id},closeTo:[{notionId:second.id}]},
  ]){
    const result=reconcileImportantNotions(wrap(row),context);
    assert(!result.ok);assert.equal(result.error.code,'INVALID_EXISTING_MATCH');
  }
  assert.deepEqual(reconcileImportantNotions(wrap(base,{...base,label:'Même origine sous un autre titre'}),context),
    {ok:false,error:{code:'AMBIGUOUS_RESULT',path:'result.notions.1.selectedFrom'}});
});

test('never resolves by name, by a cross-scope ID, or by externally supplied page/timecode data',()=>{
  const badOrigin=[
    {...base,selectedFrom:undefined},
    {...base,selectedFrom:{kind:'candidate',id:'unknown'}},
    {...base,selectedFrom:{kind:'existing_notion',id:'33333333-3333-4333-8333-333333333333'}},
  ];
  for(const row of badOrigin){
    const result=reconcileImportantNotions(wrap(row),context);
    assert(!result.ok);assert.equal(result.error.code,'UNKNOWN_ORIGIN');
  }
  for(const closeTo of [
    [{name:'Mémoire'}],
    [{notionId:first.id,name:'Nom injecté'}],
    [{notionId:'33333333-3333-4333-8333-333333333333'}],
    [{notionId:first.id},{notionId:first.id}],
  ]){
    const result=reconcileImportantNotions(wrap({...base,status:'close',closeTo}),context);
    assert(!result.ok);assert.equal(result.error.code,'INVALID_EXISTING_MATCH');
  }
  for(const sourceRefs of [
    [cite('b9999')],[cite('b0002')],[{...cite('b0001'),page:9}],
    [{...cite('b0001'),documentId:'a1b2c3d4e5f67891'}],[cite('b0001'),cite('b0001')],
  ]){
    const result=reconcileImportantNotions(wrap({...base,sourceRefs}),context);
    assert(!result.ok);assert.equal(result.error.code,'INVALID_SOURCE_REF');
  }
});

test('rejects invalid bounded context and other task outputs rather than accepting a partially bad batch',()=>{
  const invalid=[
    {...context,blocks:[...context.blocks,context.blocks[0]!] },
    {...context,blocks:[{blockId:'b0001',sourceRef:{timestampStartSec:5,timestampEndSec:4}}]},
    {...context,candidates:[{id:'forged',sourceBlockIds:['b9999']}]},
    {...context,existingNotions:[...context.existingNotions,{...first,name:'Duplicate'}]},
  ];
  for(const ctx of invalid){
    const result=reconcileImportantNotions(wrap(base),ctx);
    assert(!result.ok);assert.equal(result.error.code,'INVALID_CONTEXT');
  }
  const inherited=Object.assign(Object.create({status:'mastered'}),base);
  assert.deepEqual(reconcileImportantNotions(wrap(inherited),context),
    {ok:false,error:{code:'INVALID_RESPONSE',path:'result.notions.0'}});
  assert.deepEqual(reconcileImportantNotions({result:{kind:'attachment_proposals',proposals:[]}},context),
    {ok:false,error:{code:'INVALID_RESPONSE',path:'result'}});
  const bad=reconcileImportantNotions(wrap(base,{...base,selectedFrom:candidate('candidate:1'),status:'inconnu'}),context);
  assert.deepEqual(bad,{ok:false,error:{code:'INVALID_STATUS',path:'result.notions.1.status'}});
});
