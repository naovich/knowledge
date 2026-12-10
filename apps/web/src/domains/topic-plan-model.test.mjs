import assert from 'node:assert/strict';
import test from 'node:test';

import {parseTopicPlanPreview,topicClarificationQuestion,readTopicPlanInput,TopicPlanResponseError} from './topic-plan-model.ts';

const input={topic:'Cycles synthétiques',objective:'Expliquer un cycle synthétique.',targetLevel:'advanced'};
const valid=()=>({
  schemaVersion:1,proposalKind:'s3-mock-topic-preview',executionMode:'mock',disclosure:'S3 mock — pas une IA',
  readOnly:true,origin:'generated_without_source',courseId:'course-1',courseRevision:2,targetLevel:'advanced',
  topic:input.topic,objective:input.objective,title:'Plan simulé',
  modules:[{id:'m-1',title:'Module',items:[{id:'b-1',title:'Étape',description:'Objectif simulé.',provenance:'generated'}]}],
  warnings:[],
});

test('le formulaire normalise le sujet et refuse les champs hors bornes ou un niveau implicite',()=>{
  const ok=readTopicPlanInput({topic:'  Cycles\n  synthétiques ',objective:'  Expliquer un cycle.\r\nSans source.  ',targetLevel:'beginner'});
  assert.deepEqual(ok,{ok:true,input:{topic:'Cycles synthétiques',objective:'Expliquer un cycle.\nSans source.',targetLevel:'beginner'}});
  assert.equal(readTopicPlanInput({...input,topic:'ab'}).field,'topic');
  assert.equal(readTopicPlanInput({...input,topic:'x'.repeat(201)}).field,'topic');
  assert.equal(readTopicPlanInput({...input,objective:'court'}).field,'objective');
  assert.equal(readTopicPlanInput({...input,objective:'x'.repeat(1001)}).field,'objective');
  assert.equal(readTopicPlanInput({...input,objective:'Objectif\u0007 avec contrôle'}).field,'objective');
  assert.equal(readTopicPlanInput({...input,targetLevel:''}).field,'targetLevel');
  assert.equal(readTopicPlanInput({...input,targetLevel:'master'}).field,'targetLevel');
});

test('seul un aperçu fermé, sans source et conforme à la demande est accepté',()=>{
  const parsed=parseTopicPlanPreview(valid(),{courseId:'course-1',input});
  assert.equal(parsed.modules[0].items[0].provenance,'generated');
  const rejected=[
    ['source ajoutée',value=>{value.sourceIds=['s-1'];}],
    ['référence ajoutée',value=>{value.modules[0].items[0].refs=[{sourceId:'s-1',blockId:'b1'}];}],
    ['provenance source',value=>{value.modules[0].items[0].provenance='source';}],
    ['adoption ajoutée',value=>{value.adoption={eligible:true};}],
    ['brouillon ajouté',value=>{value.draftId='d-1';}],
    ['autre cours',value=>{value.courseId='course-2';}],
    ['autre niveau',value=>{value.targetLevel='expert';}],
    ['autre sujet',value=>{value.topic='Autre';}],
    ['mode modèle',value=>{value.executionMode='model';}],
    ['sans mention mock',value=>{value.disclosure='IA';}],
    ['pas en lecture seule',value=>{value.readOnly=false;}],
    ['aucun module',value=>{value.modules=[];}],
    ['module vide',value=>{value.modules[0].items=[];}],
    ['avertissement source',value=>{value.warnings=[{code:'SOURCE_UNUSED',message:'x',sourceId:'s-1'}];}],
    ['identifiants dupliqués',value=>{value.modules[0].items.push({...value.modules[0].items[0]});}],
  ];
  for(const [label,mutate] of rejected){
    const value=valid();mutate(value);
    assert.throws(()=>parseTopicPlanPreview(value,{courseId:'course-1',input}),TopicPlanResponseError,label);
  }
  for(const value of [null,[],'texte',{}])assert.throws(()=>parseTopicPlanPreview(value,{courseId:'course-1',input}),TopicPlanResponseError);
});


test('local scope guidance asks for a concrete objective without penalizing a broad topic with a precise goal',()=>{
  assert.equal(topicClarificationQuestion({topic:'Les mathématiques',objective:'Comprendre les bases.'}),
    'Par quelle partie du sujet veux-tu commencer ?');
  assert.equal(topicClarificationQuestion({topic:'Histoires orbitales',objective:'Étudier les histoires orbitales.'}),
    'Qu’aimerais-tu être capable de faire après ce cours ?');
  assert.equal(topicClarificationQuestion({topic:'Mathématiques',objective:'Résoudre deux équations linéaires à une inconnue.'}),null);
  assert.equal(topicClarificationQuestion({topic:'Marées',objective:'Décrire les deux marées d’un jour lunaire.'}),null);
});

test('un plan de l’IA est accepté seulement avec sa mention et dans le mode demandé',()=>{
  const model=()=>({...valid(),proposalKind:'s3-model-topic-preview',executionMode:'model',disclosure:'Plan proposé par l’IA, sans source — à vérifier'});
  assert.equal(parseTopicPlanPreview(model(),{courseId:'course-1',input,mode:'model'}).executionMode,'model');
  assert.equal(parseTopicPlanPreview(model(),{courseId:'course-1',input}).executionMode,'model','brouillon enregistré');
  assert.throws(()=>parseTopicPlanPreview(model(),{courseId:'course-1',input,mode:'mock'}),TopicPlanResponseError);
  assert.throws(()=>parseTopicPlanPreview(valid(),{courseId:'course-1',input,mode:'model'}),TopicPlanResponseError);
  assert.throws(()=>parseTopicPlanPreview({...model(),disclosure:'S3 mock — pas une IA'},{courseId:'course-1',input}),TopicPlanResponseError);
  assert.throws(()=>parseTopicPlanPreview({...model(),proposalKind:'s3-mock-topic-preview'},{courseId:'course-1',input}),TopicPlanResponseError);
});
