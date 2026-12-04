import assert from 'node:assert/strict';
import test from 'node:test';

import { reconcileQuiz,type QuizContext } from '../src/s3-quiz.ts';

const documentA='a1b2c3d4e5f67890',documentB='a1b2c3d4e5f67891';
const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
const refA={documentId:documentA,blockId:'b0001'},refB={documentId:documentB,blockId:'b0001'};
const context:QuizContext={
  level:'beginner',
  documents:[
    {documentId:documentA,blocks:[{blockId:'b0001',sourceRef:{page:7}},{blockId:'b0002'}]},
    {documentId:documentB,blocks:[{blockId:'b0001',sourceRef:{timestampStartSec:0,timestampEndSec:12.5}}]},
  ],
  notions:[
    {id:first,label:'Mémoire',sourceRefs:[refA]},
    {id:second,label:'Mémoire',sourceRefs:[refB]},
  ],
};
const question={
  kind:'multiple_choice',id:'quiz.1',level:'beginner',conceptIds:[first],sourceRefs:[refA],
  question:'Quelle définition est présentée ?',choices:[{id:'a',text:'Stockage durable'},{id:'b',text:'  Mémoire vive'}],
  correctChoiceId:'b',explanation:'Le passage décrit la mémoire vive.',
};
const boolean={
  kind:'true_false',id:'quiz.2',level:'beginner',conceptIds:[second],sourceRefs:[refB],
  statement:'Le passage parle de mémoire vive.',expectedAnswer:false,explanation:'Il décrit le stockage durable.',
};
const wrap=(...questions:unknown[])=>({result:{kind:'quiz',questions}});

test('preserves actual answer keys and French text, using canonical references for homonymous notions',()=>{
  const result=reconcileQuiz(wrap(question,boolean),context);
  assert(result.ok);
  const [a,b]=result.result.questions;
  assert(a?.kind==='multiple_choice'&&b?.kind==='true_false');
  assert.equal(a.correctChoiceId,'b');
  assert.deepEqual(a.choices,question.choices);
  assert.equal(a.question,question.question);
  assert.equal(a.explanation,question.explanation);
  assert.equal(b.expectedAnswer,false);
  assert.equal(b.statement,boolean.statement);
  assert.deepEqual(a.notions,[{id:first,label:'Mémoire'}]);
  assert.deepEqual(b.notions,[{id:second,label:'Mémoire'}]);
  assert.deepEqual(a.sourceRefs,[{...refA,page:7}]);
  assert.deepEqual(b.sourceRefs,[{...refB,timestampStartSec:0,timestampEndSec:12.5}]);
  assert(!('score' in a)&&!('grade' in b));
  a.sourceRefs[0]!.page=9;
  assert.equal(context.documents[0]?.blocks[0]?.sourceRef?.page,7);
  assert.deepEqual(reconcileQuiz(wrap(),context),{ok:true,result:{kind:'quiz',questions:[]}});
});

test('rejects unknown notions, citations from unrelated passages, cross-document confusion, and uncovered concepts',()=>{
  for(const [row,code] of [
    [{...question,conceptIds:[]},'INVALID_NOTION'],
    [{...question,conceptIds:['Mémoire']},'INVALID_NOTION'],
    [{...question,conceptIds:['33333333-3333-4333-8333-333333333333']},'INVALID_NOTION'],
    [{...question,conceptIds:[first,first]},'INVALID_NOTION'],
    [{...question,sourceRefs:[{...refA,blockId:'b0002'}]},'INVALID_CITATION'],
    [{...question,sourceRefs:[{...refA,blockId:'b9999'}]},'INVALID_CITATION'],
    [{...question,sourceRefs:[refB]},'INVALID_CITATION'],
    [{...question,sourceRefs:[{...refA,page:7}]},'INVALID_CITATION'],
    [{...question,sourceRefs:[refA,refA]},'INVALID_CITATION'],
    [{...question,sourceRefs:[]},'INVALID_CITATION'],
    [{...question,conceptIds:[first,second]},'INVALID_CITATION'],
  ] as const){
    const result=reconcileQuiz(wrap(row),context);
    assert(!result.ok);assert.equal(result.error.code,code);
  }
  const combined=reconcileQuiz(wrap({...question,conceptIds:[first,second],sourceRefs:[refA,refB]}),context);
  assert(combined.ok);
  assert.deepEqual(combined.result.questions[0]?.notions.map(n=>n.id),[first,second]);
});

test('rejects missing or out-of-list answer keys, ambiguous options, different levels, scoring fields and mixed invalid batches',()=>{
  for(const [row,code] of [
    [{...question,correctChoiceId:'z'},'INVALID_ANSWER'],
    [{...question,correctChoiceId:['a','b']},'INVALID_ANSWER'],
    [{...question,correctChoiceId:undefined},'INVALID_ANSWER'],
    [{...question,choices:[{id:'a',text:'Vive'},{id:'a',text:'Disque'}]},'AMBIGUOUS_QUESTION'],
    [{...question,choices:[{id:'a',text:'Vive'},{id:'b',text:'  ＶＩＶＥ'}]},'AMBIGUOUS_QUESTION'],
    [{...boolean,expectedAnswer:'false'},'INVALID_ANSWER'],
    [{...boolean,expectedAnswer:0},'INVALID_ANSWER'],
    [{...boolean,expectedAnswer:undefined},'INVALID_ANSWER'],
    [{...question,level:'expert'},'INVALID_QUESTION'],
    [{...question,explanation:''},'INVALID_QUESTION'],
    [{...question,score:1},'INVALID_QUESTION'],
    [{...question,kind:'free_text'},'INVALID_QUESTION'],
  ] as const){
    const result=reconcileQuiz(wrap(row),context);
    assert(!result.ok);assert.equal(result.error.code,code);
  }
  assert.deepEqual(reconcileQuiz(wrap(question,{...boolean,id:question.id}),context),
    {ok:false,error:{code:'AMBIGUOUS_QUESTION',path:'result.questions.1.id'}});
  assert.deepEqual(reconcileQuiz(wrap(question,{...boolean,expectedAnswer:'false'}),context),
    {ok:false,error:{code:'INVALID_ANSWER',path:'result.questions.1.expectedAnswer'}});
  assert.deepEqual(reconcileQuiz({result:{kind:'grade_answer',score:83}},context),
    {ok:false,error:{code:'INVALID_RESPONSE',path:'result'}});
  assert.deepEqual(reconcileQuiz({...wrap(boolean),aiOnlyParts:[{description:'Source absente'}]},context),
    {ok:false,error:{code:'INVALID_RESPONSE',path:'result'}});
});

test('invalid or ambiguous trusted context rejects cleanly, independently of response',()=>{
  const bad=[
    {...context,documents:[...context.documents,context.documents[0]!]},
    {...context,documents:[{documentId:documentA,blocks:[{blockId:'b0001',sourceRef:{timestampStartSec:2,timestampEndSec:1}}]}]},
    {...context,notions:[...context.notions,context.notions[0]!]},
    {...context,notions:[{...context.notions[0]!,sourceRefs:[{...refA,blockId:'b9999'}]}]},
  ];
  for(const ctx of bad){
    const result=reconcileQuiz(wrap(),ctx);
    assert(!result.ok);assert.equal(result.error.code,'INVALID_CONTEXT');
  }
});
