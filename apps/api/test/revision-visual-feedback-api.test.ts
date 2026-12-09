import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {buildApi} from '../src/server.ts';
import {buildS3Service} from '../../s3/src/server.ts';
import type {VisualCorrectionInput} from '../src/s3-visual-feedback-contract.ts';

const headers={host:'127.0.0.1:undefined','content-type':'application/json'};

test('a consented post-submission pilot sends only the saved case answer and its own criteria to local S3',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-feedback-test-'));
  const calls:VisualCorrectionInput[]=[];
  let uncertain=false;
  const s3=buildS3Service({visualFeedbackEvaluator:{async evaluate(input){
    calls.push(input);
    return uncertain?{schemaVersion:1,exerciseId:input.exerciseId,status:'uncertain',clarification:'Vérifie le signe dans la copie.'}:
      {schemaVersion:1,exerciseId:input.exerciseId,status:'feedback',findings:[
        {criterionId:'criterion-1',verdict:'met',answerExcerpt:'2x - 3',explanation:'Le signe moins est présent.'},
        {criterionId:'criterion-2',verdict:'missing',answerExcerpt:null,explanation:'Le résultat final n’est pas écrit.'},
      ],nextStep:'Ajoute une ligne avec le résultat.'};
  }}});
  let app:Awaited<ReturnType<typeof buildApi>>|undefined;
  t.after(async()=>{try{await app?.close();await s3.close();}finally{await rm(dir,{recursive:true,force:true});}});
  const port=Number(new URL(await s3.listen({host:'127.0.0.1',port:0})).port);
  const api=app=await buildApi({dataDir:dir,s1Port:4331,webPort:5173,s3Port:port,revisionVisualFeedbackMockEnabled:true});
  await api.ready();
  const post=(url:string,payload:unknown)=>api.inject({method:'POST',url,headers,payload:JSON.stringify(payload)});
  async function create(url:string,payload:unknown){
    const res=await post(url,payload);assert.ok([200,201].includes(res.statusCode),res.body);return res.json();
  }
  assert.deepEqual((await api.inject({method:'GET',url:'/api/revision/visual-feedback',headers})).json(),{enabled:true});
  const {domain}=await create('/api/domains',{name:'Mathématiques fictives'});
  const root='/api/domains/'+domain.id+'/courses';
  const {course}=await create(root,{name:'Fonctions',level:'beginner'});
  const base=root+'/'+course.id,path=base+'/structure';
  const {node:module}=await create(path,{kind:'module',parentId:course.id,name:'Algèbre'});
  const {node:chapter}=await create(path,{kind:'chapter',parentId:module.id,name:'Fonctions'});
  const {node:section}=await create(path,{kind:'section',parentId:chapter.id,name:'Calcul'});
  const {notion}=await create(base+'/sections/'+section.id+'/notions',{name:'Affines',practicalCase:{
    context:'Une copie fictive montre un calcul.',instruction:'Justifie chaque étape du calcul.',
    criteria:['Écrire le bon signe.','Écrire le résultat final.'],
    referenceAnswer:'La droite coupe le repère au point de coordonnées attendu.',
  }});
  const revision='/api/revision/sessions';
  const {session}=await create(revision,{sessionId:randomUUID(),courseId:course.id,notionIds:[notion.id],formatPreference:'practical_case'});
  const turn=await create(revision+'/'+session.id+'/start',{expectedRevision:session.revision});
  const attemptId=randomUUID(),url=revision+'/'+session.id+'/attempts/'+attemptId+'/visual-feedback';
  const confirmed={confirmedTranscription:true};
  assert.equal((await post(url,confirmed)).statusCode,404);
  assert.equal(calls.length,0);
  const saved=await create(revision+'/'+session.id+'/attempts',{
    submissionId:attemptId,exerciseId:turn.exercise.id,responseText:'2x - 3',
    expectedRevision:turn.session.revision,
  });
  assert.equal(saved.session.status,'completed');
  assert.equal(saved.attempt.outcome,'submitted');
  const persisted=join(dir,'revision-sessions','sessions.json'),before=await readFile(persisted,'utf8');
  assert.equal((await post(url,{confirmedTranscription:false})).statusCode,400);
  assert.equal((await post(url,{...confirmed,verifiedTranscription:'Un autre texte'})).statusCode,400);
  assert.equal((await post(revision+'/'+randomUUID()+'/attempts/'+attemptId+'/visual-feedback',confirmed)).statusCode,404);
  assert.equal(calls.length,0);
  const evaluated=await post(url,confirmed);
  assert.equal(evaluated.statusCode,200,evaluated.body);
  const output=evaluated.json();
  assert.equal(output.mode,'simulated');
  assert.equal(output.feedback.status,'feedback');
  assert.deepEqual(output.feedback.findings.map((row:{verdict:string})=>row.verdict),['met','missing']);
  assert.deepEqual(calls[0],{schemaVersion:1,exerciseId:turn.exercise.id,verifiedTranscription:'2x - 3',criteria:[
    {id:'criterion-1',description:'Écrire le bon signe.'},{id:'criterion-2',description:'Écrire le résultat final.'},
  ]});
  assert.equal(Object.hasOwn(output.feedback,'score'),false);
  uncertain=true;
  const ambiguity=await post(url,confirmed);
  assert.equal(ambiguity.statusCode,200,ambiguity.body);
  assert.deepEqual(ambiguity.json(),{mode:'simulated',feedback:{schemaVersion:1,exerciseId:turn.exercise.id,status:'uncertain',clarification:'Vérifie le signe dans la copie.'}});
  assert.equal(await readFile(persisted,'utf8'),before);
});

test('configuring S3 alone does not make the correction pilot available',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-feedback-disabled-'));
  const api=await buildApi({dataDir:dir,s1Port:4331,webPort:5173,s3Port:4333});
  t.after(async()=>{try{await api.close();}finally{await rm(dir,{recursive:true,force:true});}});
  const capability=await api.inject({method:'GET',url:'/api/revision/visual-feedback',headers});
  assert.deepEqual(capability.json(),{enabled:false});
  const denied=await api.inject({method:'POST',
    url:'/api/revision/sessions/'+randomUUID()+'/attempts/'+randomUUID()+'/visual-feedback',
    headers,payload:JSON.stringify({confirmedTranscription:true})});
  assert.equal(denied.statusCode,503);
  assert.equal(denied.json().error.code,'VISUAL_FEEDBACK_UNAVAILABLE');
});
