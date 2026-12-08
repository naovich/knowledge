import test from 'node:test';
import assert from 'node:assert/strict';
import { isVisualCorrectionInput, parseVisualCorrectionResult, type VisualCorrectionInput } from '../src/s3-visual-feedback-contract.ts';

const exerciseId='80000000-0000-4000-8000-000000000001';
const input: VisualCorrectionInput={
  schemaVersion:1,exerciseId,verifiedTranscription:'f(x) = 2x - 3\nf(4) = 2 × 4 - 3 = 6',
  criteria:[{id:'substitution',description:'Remplacer x par 4.'},{id:'calcul',description:'Calculer le résultat.'},{id:'relecture',description:'Contrôler le résultat.'}],
};
const missing={criterionId:'relecture',verdict:'missing',answerExcerpt:null,explanation:'Le contrôle n’est pas écrit.'};
const met={criterionId:'substitution',verdict:'met',answerExcerpt:'2 × 4 - 3',explanation:'La substitution est correcte.'};
const wrong={criterionId:'calcul',verdict:'needs_work',answerExcerpt:'= 6',explanation:'Le calcul donne 5.'};
const feedback={schemaVersion:1,exerciseId,status:'feedback',findings:[missing,wrong,met],nextStep:'Calculer 8 - 3 séparément.'};
const uncertain={schemaVersion:1,exerciseId,status:'uncertain',clarification:'Le signe avant 3 est-il bien un moins ?'};

test('accepts a minimised handoff and returns feedback in rubric order',()=>{
  assert.equal(isVisualCorrectionInput(input),true);
  assert.deepEqual(parseVisualCorrectionResult(feedback,input),{...feedback,findings:[met,wrong,missing]});
  assert.equal(isVisualCorrectionInput({...input,image:'bytes'}),false);
  assert.equal(isVisualCorrectionInput({...input,criteria:[input.criteria[0],input.criteria[0]]}),false);
  assert.equal(isVisualCorrectionInput({...input,verifiedTranscription:'\0'}),false);
});
test('refuses fabricated evidence, gaps in rubric coverage and unrelated exercise references',()=>{
  assert.equal(parseVisualCorrectionResult({...feedback,findings:[missing,{...wrong,answerExcerpt:'= 7'},met]},input),null);
  assert.equal(parseVisualCorrectionResult({...feedback,findings:[wrong,wrong,met]},input),null);
  assert.equal(parseVisualCorrectionResult({...feedback,findings:[{...missing,answerExcerpt:'= 6'},wrong,met]},input),null);
  assert.equal(parseVisualCorrectionResult({...feedback,exerciseId:'another-exercise'},input),null);
});
test('uncertainty requires clarification and may never carry marks or partial feedback',()=>{
  assert.deepEqual(parseVisualCorrectionResult(uncertain,input),uncertain);
  assert.equal(parseVisualCorrectionResult({...uncertain,score:1},input),null);
  assert.equal(parseVisualCorrectionResult({...uncertain,findings:[met]},input),null);
  assert.equal(parseVisualCorrectionResult({...uncertain,clarification:' '},input),null);
  assert.equal(parseVisualCorrectionResult({...feedback,score:1},input),null);
});
