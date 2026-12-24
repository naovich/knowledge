import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { chromium } from '@playwright/test';
import { buildApi } from '../../api/src/server.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { DeterministicMockLearningPlanGenerator } from '../../s3/src/mock-generator.ts';
import { revisionQuizMockGenerator } from '../../s3/src/revision-quiz-mock.ts';
import { makeSourceStore } from '../../api/src/storage.ts';
import {makeNotionStore} from '../../api/src/notions.ts';


const here=dirname(fileURLToPath(import.meta.url));
const dist=join(here,'..','dist');
const localHeaders={host:'127.0.0.1:undefined'};

function mime(path){return ({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}[extname(path)]??'application/octet-stream');}

async function assertFocused(page,locator,message){
  await locator.waitFor();
  const node=await locator.elementHandle();
  assert(node,`${message}: focus target is missing`);
  await page.waitForFunction(element=>element===document.activeElement,node,{timeout:8000});
  assert.equal(await locator.evaluate(element=>element===document.activeElement),true,message);
}

async function seed(app){
  const call=(method,url,payload)=>app.inject({method,url,headers:{...localHeaders,...(payload===undefined?{}:{'content-type':'application/json'})},
    ...(payload===undefined?{}:{payload:JSON.stringify(payload)})});
  const domain=(await call('POST','/api/domains',{name:'Sciences synthétiques'})).json().domain;
  async function course(name,answers){
    const value=(await call('POST',`/api/domains/${domain.id}/courses`,{name,level:'beginner'})).json().course;
    if(!answers.length)return {course:value,notions:[]};
    const structure=`/api/domains/${domain.id}/courses/${value.id}/structure`;
    const module=(await call('POST',structure,{kind:'module',parentId:value.id,name:'Module'})).json().node;
    const chapter=(await call('POST',structure,{kind:'chapter',parentId:module.id,name:'Chapitre'})).json().node;
    const section=(await call('POST',structure,{kind:'section',parentId:chapter.id,name:'Lois'})).json().node;
    const endpoint=`/api/domains/${domain.id}/courses/${value.id}/sections/${section.id}/notions`;
    const notions=[];
    for(const [name,content] of answers){
      const bare=(await call('POST',endpoint,{name})).json().notion;
      const fields=typeof content==='string'?{definition:content}:content;
      notions.push((await call('PATCH',`${endpoint}/${bare.id}`,{expectedRevision:bare.revision,title:name,...fields})).json().notion);
    }
    return {course:value,notions};
  }
  const optics=await course('Optique locale',[
    ['Loi de la réflexion','L’angle réfléchi est égal à l’angle incident.'],
    ['Réfraction','La lumière change de direction entre deux milieux.'],
    ['Réglage du microscope',{definition:'Procédure enregistrée de réglage du microscope.',blocks:[{kind:'list',items:[
      '1. Placer l’objectif de faible grossissement',
      '2. Faire la mise au point avec la vis macrométrique',
      '3. Affiner avec la vis micrométrique',
    ]}]}],
    ['Nettoyage du microscope',{definition:'Procédure enregistrée de nettoyage du microscope.',blocks:[{kind:'list',items:[
      '1. Éteindre l’éclairage',
      '2. Retirer la lame',
      '3. Nettoyer les optiques',
    ]}]}],
  ]);
  const mechanics=await course('Mécanique locale',[['Vitesse','Variation de position par unité de temps.']]);
  const empty=await course('Cours sans carte',[]);
  return {domain,optics,mechanics,empty};
}

async function seedQuiz(app,dataDir,withTrueFalse=false){
  const sources=await makeSourceStore(dataDir);
  const title='Manuel fictif : Optique';
  const text='La lumière change de direction à l’interface de deux milieux.';
  const other='La réflexion renvoie une partie de la lumière vers le premier milieu.';
  const fullText=withTrueFalse?text+'\n'+other:text;
  const stored=await sources.create('optique.txt',fullText,Buffer.from(fullText),{kind:'text',title});
  await sources.save({...stored,status:'ready',error:undefined,prepared:{fullText,
    blocks:[{blockId:'b0001',text,kind:'section_title',fullTextRange:{start:0,end:text.length,unit:'character',format:'plain'}},
      ...(withTrueFalse?[{blockId:'b0002',text:other,kind:'paragraph',fullTextRange:{start:text.length+1,end:fullText.length,unit:'character',format:'plain'}}]:[])]}});

  async function post(url,input){
    const r=await app.inject({method:'POST',url,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(input)});
    assert([200,201].includes(r.statusCode),url+' '+r.body);
    return r.json();
  }
  const domain=(await post('/api/domains',{name:'Domaine pilote QCM'})).domain;
  const course=(await post('/api/domains/'+domain.id+'/courses',{name:'Cours pilote QCM',level:'beginner'})).course;
  const root='/api/domains/'+domain.id+'/courses/'+course.id;
  const plan=(await post(root+'/plan-proposals/s3-mock',{sourceIds:[stored.id],targetLevel:'beginner'})).proposal;
  assert.equal(plan.adoption.eligible,true);
  const applied=(await post(root+'/plan-proposals/s3-mock/apply',{proposalId:plan.adoption.proposalId,confirm:true})).applied;
  const section=applied.nodes.find(item=>item.kind==='section');
  assert(section,'real mock plan must contain a source-attested section');
  const notionEndpoint=root+'/sections/'+section.id+'/notions';
  const notion=(await post(notionEndpoint,{name:'Réfraction pilote'})).notion;
  const updated=await app.inject({method:'PATCH',url:notionEndpoint+'/'+notion.id,headers:{...localHeaders,'content-type':'application/json'},
    payload:{definition:'Une notion de physique.',expectedRevision:notion.revision}});
  assert.equal(updated.statusCode,200,updated.body);
  return {course,notion,text,notionEndpoint,sourceId:stored.id};
}
async function fixture(t,withQuiz=false,s1Port=1,withModelPreview=false,withPhotoOcr=false,withTrueFalse=false,singleCitation=false,s2Port,withVisualFeedback=false){
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-revision-browser-'));
  const modelInputs=[];
  // Synthetic only: when set, the fake model attaches one source-bound notion to the first source block.
  const modelOptions={notions:false,links:false,tags:false,generatedChapter:false,generatedOnly:false};
  const visualFeedbackInputs=[];
  const s3=withQuiz||withVisualFeedback?buildS3Service({revisionTrueFalseMockEnabled:withTrueFalse,revisionQuizEnabled:withQuiz,revisionQuizGenerator:revisionQuizMockGenerator,
    ...(withVisualFeedback?{visualFeedbackEvaluator:{async evaluate(input){
      visualFeedbackInputs.push(structuredClone(input));
      return {schemaVersion:1,exerciseId:input.exerciseId,status:'feedback',
        findings:[{criterionId:'criterion-1',verdict:'met',answerExcerpt:'2x - 3',explanation:'Le signe moins est présent.'}],
        nextStep:'Écris ensuite le résultat.'};
    }}}:{}),
    ...(withModelPreview?{modelModeEnabled:true,modelGenerator:{async generate(request){
      modelInputs.push(structuredClone(request));
      const result={...await new DeterministicMockLearningPlanGenerator().generate(request),title:'Plan fictif de validation navigateur'};
      const block=result.modules.flatMap(module=>module.blocks).find(candidate=>candidate.provenance.kind==='source');
      if(modelOptions.generatedOnly){
        result.modules[0].blocks=[];
        result.warnings=request.sources.map(source=>({code:'SOURCE_UNUSED',sourceId:source.sourceId,
          message:'Source fictive volontairement non citée dans cet aperçu.'}));
      }
      if(modelOptions.generatedChapter)result.modules[0].blocks.push({
        blockId:'fictitious-generated-transition',title:'Transition fictive générée',
        learningObjective:'Préparer une transition explicitement sans source.',
        provenance:{kind:'generated',disclosure:'generated_without_source'},
      });
      if(modelOptions.notions&&block){
        const [reference]=block.provenance.references;
        block.notions=[{notionId:'notion-fictive-1',label:'Gradient de pression fictif',
          definition:'Définition fictive tirée du passage cité.',references:[{sourceId:reference.sourceId,blockIds:[reference.blockIds[0]]}]}];
        if(modelOptions.tags)result.notionTags=[{notionId:'notion-fictive-1',label:'Pression',context:'Mesure dans un fluide fictif.'},
          {notionId:'notion-fictive-1',label:'Optique graphique',context:'Propagation de la lumière fictive.'}];
        if(modelOptions.links){
          block.notions.push({notionId:'notion-fictive-2',label:'Différence de pression fictive',
            references:[{sourceId:reference.sourceId,blockIds:[reference.blockIds[0]]}]});
          result.notionLinks=[{fromNotionId:'notion-fictive-1',toNotionId:'notion-fictive-2'}];
        }
      }
      return result;
    }}}:{}),
  }):null;
  const trueFalseService={calls:0,quizCalls:0,unavailable:false};
  s3?.addHook('onRequest',async(req,reply)=>{
    if(req.url==='/internal/revision/quiz')trueFalseService.quizCalls++;
    if(req.url!=='/internal/revision/true-false')return;
    trueFalseService.calls++;
    if(trueFalseService.unavailable)return reply.code(503).send({error:{code:'S3_TEMPORARILY_UNAVAILABLE'}});
  });
  const s3Port=s3?Number(new URL(await s3.listen({host:'127.0.0.1',port:0})).port):undefined;
  if(s3)t.after(()=>s3.close());
  const app=await buildApi({dataDir,s1Port,webPort:5173,s2Mode:s2Port?'mock':'off',s2Port,s3Port,s3QuizMockEnabled:withQuiz,s3TrueFalseMockEnabled:withTrueFalse,s3ModelPreviewEnabled:withModelPreview,revisionPhotoOcrEnabled:withPhotoOcr,revisionVisualFeedbackMockEnabled:withVisualFeedback});
  await app.ready();
  const records=await seed(app);
  const quiz=withQuiz?await seedQuiz(app,dataDir,withTrueFalse&&!singleCitation):null;
  const macChrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath=process.env.KNOWLEDGE_CHROME_EXECUTABLE_PATH??(existsSync(macChrome)?macChrome:undefined);
  const channel=process.env.KNOWLEDGE_CHROME_CHANNEL;
  let browser;
  try{browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:channel?{channel}:{})});}
  catch(error){
    if(error instanceof Error&&/MachPortRendezvousServer|Permission denied|kill EPERM/u.test(error.message)){
      t.skip('Chrome/Chromium ne peut pas ouvrir son canal local dans ce bac à sable macOS.');
      await app.close();await rm(dataDir,{recursive:true,force:true});return null;
    }
    throw error;
  }
  t.after(async()=>{await browser.close();await app.close();await rm(dataDir,{recursive:true,force:true});});
  const page=await browser.newPage();
  await page.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
  // A test-specific page route can settle the same request while the API answer is computed: nothing left to send.
  const answered=error=>{if(!/already handled/u.test(String(error?.message)))throw error;};
  await page.context().route('http://127.0.0.1:41731/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname.startsWith('/api/')){
      const payload=request.postDataBuffer();
      const contentType=await request.headerValue('content-type');
      const ocrHeaders={};
      if(url.pathname.endsWith('/visual-transcription')){
        for(const name of ['x-knowledge-exercise-id','x-knowledge-session-revision','x-knowledge-photo-authorization']){
          const value=await request.headerValue(name);if(value!==null)ocrHeaders[name]=value;
        }
      }
      const response=await app.inject({method:request.method(),url:url.pathname+url.search,
        headers:{...localHeaders,...ocrHeaders,...(payload===null?{}:{'content-type':contentType??'application/json'})},
        ...(payload===null?{}:{payload})});
      await route.fulfill({status:response.statusCode,headers:{'content-type':String(response.headers['content-type']??'application/json')},body:response.rawPayload}).catch(answered);return;
    }
    const relative=url.pathname.startsWith('/assets/')?url.pathname.slice(1):'index.html';
    const asset=normalize(join(dist,relative));
    if(!asset.startsWith(dist))throw new Error('Invalid asset path.');
    await route.fulfill({status:200,contentType:mime(asset),body:await readFile(asset)}).catch(answered);
  });
  return {app,page,origin:'http://127.0.0.1:41731',records,quiz,dataDir,modelInputs,modelOptions,trueFalseService,visualFeedbackInputs};
}

// E16-US17: settings choices are radio tiles grouped under their legend.
const tiles=(scope,legend)=>scope.getByRole('group',{name:legend,exact:true});
async function chosen(group){await group.locator('input').first().waitFor();return (await group.locator('input:checked').getAttribute('value'))??'';}
async function choose(group,value){await group.locator('input[value="'+value+'"]').check();}

// E16-US15: each course of the planning folds its notion by notion detail.
async function openPlanningDetails(planning){
  await planning.locator('.planning-detail>summary').first().waitFor();
  for(let closed=planning.locator('.planning-detail:not([open])>summary');await closed.count();)await closed.first().click();
}

/** The less common formats and options are folded: open them once. */
async function openRevisionOptions(page){
  const options=page.locator('details.revision-options');
  if(await options.getAttribute('open')===null)await options.locator('summary').click();
}

test('Chrome runs the real Fastify revision flow with recovery, fresh drafts, route resets and accessible focus',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const catalog=await app.inject({method:'GET',url:'/api/revision/materials',headers:localHeaders});
  assert.equal(catalog.statusCode,200);
  const studyCourse=catalog.json().courses.find(course=>course.id===records.optics.course.id);
  const [first,second]=studyCourse.notions.map(notion=>notion.name)
    .filter(name=>name==='Loi de la réflexion'||name==='Réfraction');
  assert.deepEqual(new Set([first,second]),new Set(['Loi de la réflexion','Réfraction']));
  const orderingNotions=studyCourse.notions
    .filter(notion=>notion.name==='Réglage du microscope'||notion.name==='Nettoyage du microscope');
  assert.deepEqual(orderingNotions.map(notion=>notion.name),['Réglage du microscope','Nettoyage du microscope'],
    'the catalog keeps the reading order (oldest first) and defines the exercise order');
  const orderedStepsByNotion={
    'Réglage du microscope':[
      'Placer l’objectif de faible grossissement',
      'Faire la mise au point avec la vis macrométrique',
      'Affiner avec la vis micrométrique',
    ],
    'Nettoyage du microscope':['Éteindre l’éclairage','Retirer la lame','Nettoyer les optiques'],
  };
  const answers={'Loi de la réflexion':'L’angle réfléchi est égal à l’angle incident.',
    'Réfraction':'La lumière change de direction entre deux milieux.'};
  const writes=[];
  page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/api/revision/'))writes.push(new URL(request.url()).pathname);});

  // E16-US13: « Réviser ce cours » sits in the course workshop header.
  await page.goto(origin+'/domains');
  await page.getByRole('link',{name:'Ouvrir l’atelier du cours '+records.optics.course.name,exact:true}).click();
  await page.locator('a[href="/revision?courseId='+records.optics.course.id+'"]').click();
  await page.getByRole('heading',{name:'Révision',exact:true}).waitFor();
  assert.match(page.url(),new RegExp(`courseId=${records.optics.course.id}`));
  assert.equal(await page.locator('#revision-course').inputValue(),records.optics.course.id);
  assert.equal(writes.length,0,'opening the route must remain passive');

  // E16-US15: with a course the « Sur mesure » tab opens; the planning has its own tab.
  await page.getByRole('tab',{name:'Planning'}).click();
  const planning=page.getByRole('region',{name:'Mes révisions'});
  const revisionForm=page.locator('.revision-form');
  await planning.getByRole('heading',{name:'Mes révisions'}).waitFor();
  const recalculation=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname==='/api/revision/planning');
  await planning.getByRole('button',{name:'Recalculer le planning',exact:true}).click();
  assert.equal((await recalculation).status(),200);
  assert.equal(writes.length,0,'recalculating the planning must not start a session');
  const opticsPlanning=planning.getByRole('article').filter({has:page.getByRole('heading',{name:'Optique locale',exact:true})});
  // E16-US15: the notion detail of each course is folded under the per-course action.
  await openPlanningDetails(planning);
  const planningSuggestion=name=>opticsPlanning.locator('.planning-suggestions li')
    .filter({has:page.getByRole('heading',{name,exact:true})});
  await planningSuggestion(first).getByRole('button',{name:'Sélectionner'}).click();
  await planningSuggestion(second).getByRole('button',{name:'Sélectionner'}).click();
  const mechanicsPlanning=planning.getByRole('article').filter({has:page.getByRole('heading',{name:'Mécanique locale',exact:true})});
  assert.equal(await mechanicsPlanning.getByRole('button',{name:'Sélectionner'}).isDisabled(),true,
    'the planning must not mix notions from different courses');
  await planning.getByRole('button',{name:'Voir le récapitulatif (2)',exact:true}).click();
  await planning.getByRole('heading',{name:'Récapitulatif de la sélection'}).waitFor();
  await planning.getByText(/Cette sélection n’est pas enregistrée et ne démarre aucune question/).waitFor();
  assert.equal(writes.length,0,'planning selection and recap must remain passive');
  assert.equal(await planning.getByRole('button',{name:/Démarrer|Commencer|Ouvrir la révision/}).count(),0,
    'planning CTAs must not start or reveal a question');
  for(const answer of Object.values(answers))
    assert.equal(await planning.getByText(answer,{exact:true}).count(),0,'planning must not reveal stored answers');
  await planning.getByRole('button',{name:'Transférer vers le récapitulatif de session',exact:true}).click();

  const available=page.getByRole('group',{name:'Notions disponibles'});
  const preparationRecap=revisionForm.getByRole('heading',{name:'Récapitulatif',exact:true});
  await assertFocused(page,preparationRecap,'focus moves to the existing session recap after planning transfer');
  assert.equal(await planning.getByRole('heading',{name:'Récapitulatif de la sélection'}).count(),0,
    'transferring must close the planning recap instead of showing two recaps');
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),2,'planning notions are transferred to the preparation');
  assert.equal(writes.length,0,'transferring to the preparation recap must not write');
  await page.locator('#revision-course').selectOption(records.mechanics.course.id);
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),0,'another course has its own empty draft');
  await page.locator('#revision-course').selectOption(records.optics.course.id);
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),2,'returning to a course restores its draft choices');
  assert.equal(writes.length,0,'changing course and restoring a draft must remain passive');
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Mise en ordre uniquement/}).check();
  const unavailableFormat=page.getByRole('status').filter({hasText:'Mise en ordre indisponible pour :'});
  await unavailableFormat.waitFor();
  const unavailableMessage=await unavailableFormat.textContent();
  const unavailableMatch=/^Mise en ordre indisponible pour : (.+)\. Ta sélection est conservée : choisis Adaptatif, Flashcards uniquement, ou retire ces notions\.$/.exec(unavailableMessage??'');
  assert(unavailableMatch,'the unavailable-format message must stay complete');
  assert.deepEqual(unavailableMatch[1].split(', ').sort(),['Loi de la réflexion','Réfraction'].sort());
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),2,'an unavailable format must preserve the draft');
  await page.getByRole('radio',{name:/Flashcards uniquement/}).check();
  await revisionForm.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  assert.equal(writes.length,0,'only an explicit Start click may create or start a session');
  const start=page.getByRole('button',{name:'Démarrer',exact:true});
  await start.evaluate(button=>{button.click();button.click();});
  const firstPrompt=page.locator('.flashcard').getByRole('heading',{name:first,exact:true,level:2});
  await firstPrompt.waitFor({timeout:8000});
  assert.equal(writes.filter(path=>path==='/api/revision/sessions').length,1,'double click must prepare only once');
  await assertFocused(page,firstPrompt,'focus moves to the prompt');
  assert.equal(await page.getByText(answers[first],{exact:true}).count(),0);
  await page.getByRole('button',{name:'Retourner la carte'}).click();
  const answerHeading=page.getByRole('heading',{name:'Verso — contenu enregistré'});
  await assertFocused(page,answerHeading,'focus moves to the revealed answer');

  let loseAttemptResponse=true;
  await page.route('**/api/revision/sessions/*/attempts',async route=>{
    if(!loseAttemptResponse){await route.fallback();return;}
    loseAttemptResponse=false;
    const request=route.request(),url=new URL(request.url()),payload=request.postData();
    await app.inject({method:request.method(),url:url.pathname,headers:{...localHeaders,'content-type':'application/json'},payload:payload??''});
    await route.abort('failed');
  });
  await page.getByRole('button',{name:'Je m’en souvenais'}).click();
  await page.getByText(/L’état le plus récent a été relu/).waitFor();
  assert.equal(await page.locator('.flashcard').getByRole('heading',{name:second,exact:true,level:2}).count(),0,'recovery must not reveal or advance to the next card');
  await assertFocused(page,page.getByRole('heading',{name:'Révision',exact:true}),'focus returns to the dashboard');
  await page.getByRole('button',{name:/^Reprendre la session « Optique locale », créée/}).click();
  await page.locator('.flashcard').getByRole('heading',{name:second,exact:true,level:2}).waitFor();

  await page.getByRole('button',{name:'Mettre en pause'}).click();
  await page.getByText('Session mise en pause. Tu peux la reprendre depuis les sessions ouvertes.').waitFor();
  assert.equal(await page.getByRole('heading',{name:'Récapitulatif'}).count(),0,'pause must close the stale recap');
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),0,'pause must clear the prior selection');
  await page.getByRole('tab',{name:'Planning'}).click();
  const plannedLaw=planningSuggestion('Loi de la réflexion');
  await plannedLaw.getByRole('button',{name:'Sélectionner',exact:true}).click();
  const writesBeforePausedTransfer=writes.length;
  await planning.getByRole('button',{name:'Voir le récapitulatif (1)',exact:true}).click();
  await planning.getByRole('button',{name:'Transférer vers le récapitulatif de session',exact:true}).click();
  assert.equal(writes.length,writesBeforePausedTransfer,'planning transfer beside a paused session must not write');
  assert.equal(await page.getByRole('button',{name:/^Reprendre la session « Optique locale », créée/}).count(),1,
    'the paused session remains available after planning a new one');
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.locator('.flashcard').getByRole('heading',{name:'Loi de la réflexion',exact:true,level:2}).waitFor();
  const dashboard=await page.evaluate(()=>fetch('/api/revision/dashboard').then(response=>response.json()));
  assert.equal(dashboard.openSessions.length,2,'a fresh post-pause draft must create a distinct session');
  assert.notEqual(dashboard.openSessions[0].id,dashboard.openSessions[1].id);
  assert.equal(dashboard.openSessions.find(session=>session.status==='paused')?.formatPreference,'flashcard');
  assert.equal(dashboard.openSessions.find(session=>session.status==='active')?.formatPreference,'adaptive');

  // E16-US08: the menus are hidden during a session; « Quitter la séance » leaves it open for later.
  assert.equal(await page.getByRole('navigation',{name:'Navigation principale'}).count(),0,'the menu steps aside during a session');
  await page.getByRole('button',{name:'Quitter la séance',exact:true}).click();
  await page.getByRole('heading',{name:'Révision',exact:true}).waitFor();
  assert.equal(await page.locator('.flashcard').getByRole('heading',{name:'Loi de la réflexion',exact:true}).count(),0,'top navigation must clear the active turn');
  assert.equal(await page.getByRole('heading',{name:'Récapitulatif'}).count(),0,'top navigation must clear the recap');

  const interrupted=dashboard.openSessions.find(session=>session.status==='paused');
  assert(interrupted,'the original session is still paused');
  await page.getByRole('button',{name:new RegExp('^Reprendre.*'+interrupted.id.slice(0,8))}).click();
  await page.locator('.flashcard').getByRole('heading',{name:second,exact:true,level:2}).waitFor();
  await page.getByText('Format : rappel · Réponse : rappel mental puis auto-évaluation',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Retourner la carte'}).click();
  await page.getByRole('button',{name:'À revoir',exact:true}).click();
  await page.getByText('Session terminée. Elle apparaît maintenant dans l’historique.').waitFor();
  const nextDates=page.getByRole('region',{name:'Prochaines révisions de cette séance'});
  const nextNotion=nextDates.getByRole('listitem').filter({hasText:second});
  await nextNotion.getByText(/Rappel rapproché/).waitFor();
  assert.match(await nextNotion.locator('time').getAttribute('datetime'),/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(await nextDates.getByRole('listitem').filter({hasText:'Mécanique locale'}).count(),0);

  const refreshedSuggestion=opticsPlanning.locator('.planning-suggestions li')
    .filter({has:page.getByRole('heading',{name:second,exact:true})});
  await refreshedSuggestion.getByText(/Dernier résultat : à revoir/).waitFor();
  assert.equal(await page.locator('.flashcard, .ordered-exercise').count(),0,
    'refreshing planning after the final attempt must not relaunch a question');
  await page.getByRole('tab',{name:'Historique'}).click();
  await page.getByText('Voir le bilan',{exact:true}).click();
  await page.getByText('Exercices enregistrés : 2',{exact:true}).waitFor();
  await page.getByText('Flashcards retenues : 1',{exact:true}).waitFor();
  await page.getByText('Flashcards à revoir : 1',{exact:true}).waitFor();
  const completedOptics=page.locator('.revision-session').filter({hasText:'Flashcards à revoir : 1'});
  const writesBeforeHistory=writes.length;
  await completedOptics.getByText('Voir les réponses enregistrées',{exact:true}).click();
  await completedOptics.getByText(/Flashcard · À revoir/).waitFor();
  await completedOptics.getByText(/Flashcard · Retenue/).waitFor();
  assert.equal(writes.length,writesBeforeHistory,'reading attempt history must not restart or modify the session');

  await page.getByRole('tab',{name:'Sur mesure'}).click();
  assert.equal(await page.locator('#revision-course').inputValue(),records.mechanics.course.id,
    'resuming an Optique session must not be confused with the course still selected in the draft form');
  await page.locator('#revision-course').selectOption(records.optics.course.id);
  assert.equal(await page.locator('#revision-course').inputValue(),records.optics.course.id,
    'the ordering draft explicitly targets the Optique course');
  for(const notion of orderingNotions)
    await available.getByRole('checkbox',{name:new RegExp(notion.name)}).check();
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Mise en ordre uniquement/}).check();
  await revisionForm.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const [firstOrdering,secondOrdering]=orderingNotions.map(notion=>notion.name);
  const firstOrderingPrompt=page.getByRole('heading',{name:new RegExp(`Remets dans l’ordre les étapes de « ${firstOrdering} »`)});
  await firstOrderingPrompt.waitFor();
  await assertFocused(page,firstOrderingPrompt,'focus moves to the first ordering prompt');
  const orderingDashboard=await page.evaluate(()=>fetch('/api/revision/dashboard').then(response=>response.json()));
  const activeOrdering=orderingDashboard.openSessions.find(session=>session.status==='active'&&session.formatPreference==='ordered_steps');
  assert.deepEqual(activeOrdering?.notions.map(notion=>notion.name),orderingNotions.map(notion=>notion.name),
    'the stored exercise order follows the selected Optique catalog order');
  const orderVisibleSteps=async expected=>{
    for(let target=0;target<expected.length;target++){
      const item=page.locator('.ordered-list li').filter({hasText:expected[target]});
      let current=await item.evaluate(node=>Array.from(node.parentElement.children).indexOf(node));
      while(current>target){await item.getByRole('button',{name:/^Monter/}).click();current--;}
    }
  };
  const movedText=(await page.locator('.ordered-list li').nth(1).locator('span').first().textContent())??'';
  await page.locator('.ordered-list li').nth(1).getByRole('button',{name:/^Monter/}).click();
  const movedItem=page.locator('.ordered-list li').filter({hasText:movedText});
  const focusedFallback=movedItem.getByRole('button',{name:/^Descendre/});
  await assertFocused(page,focusedFallback,'moving to the first position keeps focus on an enabled control for the same step');
  await page.getByRole('status').filter({hasText:new RegExp(`position 1 sur 3`)}).waitFor();
  await orderVisibleSteps(orderedStepsByNotion[firstOrdering]);
  await page.getByRole('button',{name:'Valider l’ordre'}).click();
  const firstOrderingFeedback=page.getByRole('heading',{name:'Ordre correct'});
  await firstOrderingFeedback.waitFor();
  await assertFocused(page,firstOrderingFeedback,'focus moves to the ordering feedback');
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  await page.getByText('Session mise en pause. Tu peux la reprendre depuis les sessions ouvertes.').waitFor();
  await assertFocused(page,page.getByRole('heading',{name:'Révision',exact:true}),'focus returns to the dashboard after pausing an ordering session');
  const pausedOrdering=page.locator('.revision-session').filter({hasText:'Mise en ordre uniquement'}).filter({hasText:'1 sur 2'});
  await pausedOrdering.getByRole('button',{name:/^Reprendre/}).click();
  const secondOrderingPrompt=page.getByRole('heading',{name:new RegExp(`Remets dans l’ordre les étapes de « ${secondOrdering} »`)});
  await secondOrderingPrompt.waitFor();
  await assertFocused(page,secondOrderingPrompt,'focus moves to the real next exercise after resume');
  await orderVisibleSteps(orderedStepsByNotion[secondOrdering]);
  await page.getByRole('button',{name:'Valider l’ordre'}).click();
  const secondOrderingFeedback=page.getByRole('heading',{name:'Ordre correct'});
  await secondOrderingFeedback.waitFor();
  await assertFocused(page,secondOrderingFeedback,'focus moves to the final ordering feedback');
  await page.getByRole('button',{name:'Voir le bilan'}).click();
  await assertFocused(page,page.getByRole('heading',{name:'Révision',exact:true}),'focus returns to the dashboard before opening the completed-session report');
  await page.locator('.revision-session').filter({hasText:'Mise en ordre uniquement'}).getByText('Voir le bilan',{exact:true}).click();
  await page.getByText('Mises en ordre correctes : 2',{exact:true}).waitFor();
  await page.getByText('Mises en ordre à revoir : 0',{exact:true}).waitFor();

  await page.getByRole('tab',{name:'Sur mesure'}).click();
  await available.getByRole('checkbox',{name:/Réglage du microscope/}).check();
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Mise en ordre uniquement/}).check();
  await revisionForm.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('radio',{name:/Adaptatif/}).check();
  assert.equal(await page.getByRole('heading',{name:'Récapitulatif'}).count(),0,'changing format closes a stale recap');
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Mise en ordre uniquement/}).check();
  await page.locator('#revision-course').selectOption(records.mechanics.course.id);
  assert.equal(await page.locator('#revision-course').inputValue(),records.mechanics.course.id);
  assert.equal(await page.getByRole('radio',{name:/Adaptatif/}).isChecked(),true,'a new course must start with the default format');
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),0,'a new course must not inherit the prior selection');

  await page.getByRole('link',{name:'Bibliothèque',exact:true}).click();
  await page.getByRole('link',{name:'Modifier la bibliothèque',exact:true}).click();
  await page.getByRole('link',{name:'Ouvrir l’atelier du cours Cours sans carte',exact:true}).click();
  await page.locator('a[href="/revision?courseId='+records.empty.course.id+'"]').click();
  await page.getByText(/Le cours demandé n’est pas disponible pour la révision/).waitFor();
  assert.equal(await page.locator('#revision-course').inputValue(),'','an unavailable course must not silently select another course');
});

test('Chrome plays the source-attested simulated QCM and never reveals correction before explicit validation',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {page,origin,quiz}=setup;
  const sessionWrites=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))sessionWrites.push(req.url());});
  await page.goto(origin+'/revision?courseId='+quiz.course.id);
  await page.locator('.revision-form').getByText('Réfraction pilote',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('radio',{name:/Vrai\/faux simulé/}).count(),0,'format off by default');
  assert.equal(sessionWrites.length,0);
  await page.getByRole('checkbox',{name:/Réfraction pilote/}).check();
  await page.getByRole('radio',{name:/QCM simulé/i}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  assert.equal(sessionWrites.length,0);
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const quizPanel=page.locator('.quiz-exercise');
  await quizPanel.getByText(/QCM simulé : quel extrait/i).waitFor();
  assert.equal(await quizPanel.getByText('Bonne réponse',{exact:false}).count(),0);
  assert.equal(await quizPanel.getByRole('region',{name:'Sources associées'}).count(),0);
  await quizPanel.getByRole('radio',{name:quiz.text}).check();
  await quizPanel.getByRole('button',{name:/Valider/i}).click();
  await quizPanel.getByRole('heading',{name:'Réponse correcte'}).waitFor();
  assert.equal(await quizPanel.getByText('Mauvaise réponse',{exact:false}).count(),2);
  assert.equal(await quizPanel.getByRole('region',{name:'Sources associées'}).count(),1);
  assert.equal(sessionWrites.filter(url=>url.endsWith('/attempts')).length,1);
  await quizPanel.getByRole('button',{name:'Continuer',exact:true}).click();
  const past=page.locator('.revision-session').filter({hasText:'Cours pilote QCM'}).first();
  await past.getByText('Voir les réponses enregistrées',{exact:true}).click();
  await past.getByRole('listitem').filter({hasText:/QCM simulé · Réponse correcte/}).waitFor();
});

test('Chrome starts true/false explicitly, resumes it, then persists one justified answer without mastery',async t=>{
  const setup=await fixture(t,true,1,false,false,true);if(!setup)return;
  const {app,page,origin,quiz}=setup;
  const posts=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))posts.push(new URL(req.url()).pathname);});
  await page.goto(origin+'/revision?courseId='+quiz.course.id);
  await page.getByRole('checkbox',{name:/Réfraction pilote/}).check();
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Vrai\/faux simulé/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  assert.equal(posts.length,0);
  const begin=page.waitForResponse(r=>r.request().method()==='POST'&&(r.url().endsWith('/start')||r.url().endsWith('/sessions')&&!r.ok()));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const started=await begin,turn=await started.json();
  assert.equal(started.status(),200,JSON.stringify(turn));
  assert.deepEqual(Object.keys(turn.exercise).sort(),['id','kind','notionId','passage','prompt']);
  assert.deepEqual(Object.keys(turn.exercise.passage).sort(),['blockId','sourceId']);
  assert.equal(turn.exercise.kind,'true_false');
  await page.getByRole('heading',{name:turn.exercise.prompt,exact:true}).waitFor();
  assert.equal(await page.getByText('Réponse attendue',{exact:false}).count(),0);
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  await page.getByRole('button',{name:/Reprendre la session « Cours pilote QCM »/}).click();
  await page.getByRole('heading',{name:turn.exercise.prompt,exact:true}).waitFor();
  await page.getByRole('radio',{name:turn.exercise.prompt.includes(quiz.text)?'Vrai':'Faux',exact:true}).check();
  const validate=page.getByRole('button',{name:'Valider le vrai/faux'});
  assert.equal(await validate.isDisabled(),true);
  await page.getByLabel('Pourquoi ?',{exact:true}).fill('Je compare l’énoncé au passage qui traite de la réfraction.');
  await page.getByRole('button',{name:'Mettre en pause',exact:true}).click();
  await page.getByRole('button',{name:/Reprendre la session « Cours pilote QCM »/}).click();
  assert.equal(await page.getByRole('radio',{name:turn.exercise.prompt.includes(quiz.text)?'Vrai':'Faux',exact:true}).isChecked(),true);
  assert.equal(await page.getByLabel('Pourquoi ?',{exact:true}).inputValue(),'Je compare l’énoncé au passage qui traite de la réfraction.');
  const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await validate.click();
  const response=await submitted,result=await response.json();
  assert.equal(response.status(),200);
  assert.equal(result.trueFalseFeedback.correct,true);
  assert.equal(result.trueFalseFeedback.justificationAssessed,false);
  assert.equal(result.trueFalseFeedback.establishesMastery,false);
  const same=await app.inject({method:'POST',url:new URL(response.url()).pathname,headers:{...localHeaders,'content-type':'application/json'},payload:response.request().postData()});
  assert.equal(same.statusCode,200);assert.equal(same.json().replayed,true);assert.equal(same.json().session.attempts.length,1);
  const changed=JSON.parse(response.request().postData());
  changed.trueFalseAnswer.justification='Modifiée après enregistrement';
  const conflicting=await app.inject({method:'POST',url:new URL(response.url()).pathname,headers:{...localHeaders,'content-type':'application/json'},payload:changed});
  assert.equal(conflicting.statusCode,409);
  await page.getByRole('heading',{name:'Choix correct'}).waitFor();
  assert.match(await page.getByRole('link',{name:'Ouvrir la source originale'}).getAttribute('href'),/\/api\/sources\//);
  await page.getByText(/Ta justification est enregistrée, mais pas évaluée/).waitFor();
  await page.getByRole('button',{name:'Voir le bilan'}).click();
  const past=page.locator('.revision-session').filter({hasText:'Cours pilote QCM'}).first();
  await past.getByText('Voir les réponses enregistrées',{exact:true}).click();
  await past.getByRole('listitem').filter({hasText:/Vrai\/faux simulé · Réponse correcte/}).waitFor();
});

test('adaptive revision mixes formats with distinct simulations and a per-exercise fallback and leaves explicit flashcards unchanged',async t=>{
  const setup=await fixture(t,true,1,false,false,true);if(!setup)return;
  const {app,page,origin,quiz,trueFalseService}=setup;
  async function send(method,url,payload,status=200){
    const res=await app.inject({method,url,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
    assert.equal(res.statusCode,status,res.body);
    return res.json();
  }
  async function notion(name,fields){
    const {notion}=await send('POST',localEndpoint,{name},201);
    return (await send('PATCH',localEndpoint+'/'+notion.id,{expectedRevision:notion.revision,...fields})).notion;
  }
  const root=quiz.notionEndpoint.split('/sections/')[0];
  const module=(await send('POST',root+'/structure',{kind:'module',parentId:quiz.course.id,name:'Module sans source'},201)).node;
  const chapter=(await send('POST',root+'/structure',{kind:'chapter',parentId:module.id,name:'Chapitre sans source'},201)).node;
  const section=(await send('POST',root+'/structure',{kind:'section',parentId:chapter.id,name:'Section sans source'},201)).node;
  const localEndpoint=root+'/sections/'+section.id+'/notions';
  const ordinary=await notion('Notion de rappel voisine',{definition:'Contenu enregistré pour rappel.'});
  const extra=await notion('Autre rappel',{definition:'Un deuxième contenu enregistré.'});
  const procedure=await notion('Procédure de test',{definition:'Procédure enregistrée.',blocks:[{kind:'list',items:['1. Préparer le dispositif','2. Relever le résultat']}]});
  const sessionParams={courseId:quiz.course.id,notionIds:[quiz.notion.id,ordinary.id,extra.id,procedure.id]};
  const explicit=(await send('POST','/api/revision/sessions',{...sessionParams,formatPreference:'flashcard'},201)).session;
  const explicitStart=await send('POST','/api/revision/sessions/'+explicit.id+'/start',{expectedRevision:explicit.revision});
  assert.equal(explicitStart.exercise.kind,'flashcard');
  assert.equal(trueFalseService.calls,0);
  const prepared=(await send('POST','/api/revision/sessions',{...sessionParams,formatPreference:'adaptive'},201)).session;
  assert.equal(trueFalseService.calls,1);
  await page.goto(origin+'/revision?courseId='+quiz.course.id);
  const target=page.getByRole('button',{name:new RegExp('Démarrer la session.*'+prepared.id.slice(0,8))});
  const startResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(prepared.id+'/start'));
  await target.click();
  const turn=await (await startResponse).json();
  assert.equal(turn.exercise.kind,'true_false');
  await page.getByRole('radio',{name:turn.exercise.prompt.includes(quiz.text)?'Vrai':'Faux',exact:true}).check();
  await page.getByLabel('Pourquoi ?',{exact:true}).fill('Comparaison avec le passage de la source.');
  await page.getByRole('button',{name:'Valider le vrai/faux'}).click();
  await page.getByRole('heading',{name:'Choix correct'}).waitFor();
  await page.getByRole('button',{name:'Continuer',exact:true}).click();
  await page.getByRole('heading',{name:/Explique/}).waitFor();
  assert.equal(await page.getByText(ordinary.definition,{exact:true}).count(),0);
  await page.getByLabel('Ta réponse').fill('Rappel synthétique de la notion.');
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  await page.getByText(ordinary.definition,{exact:true}).waitFor();
  await page.getByRole('button',{name:'Continuer',exact:true}).click();
  await page.getByRole('button',{name:'Retourner la carte'}).click();
  await page.getByRole('button',{name:'Je m’en souvenais'}).click();
  await page.getByRole('heading',{name:/Remets dans l’ordre les étapes.*Procédure de test/}).waitFor();
  assert.equal(trueFalseService.calls,1);
  trueFalseService.unavailable=true;
  const fallback=(await send('POST','/api/revision/sessions',{...sessionParams,formatPreference:'adaptive'},201)).session;
  const fallbackStart=await send('POST','/api/revision/sessions/'+fallback.id+'/start',{expectedRevision:fallback.revision});
  assert.equal(fallbackStart.exercise.kind,'flashcard');
  assert.equal(trueFalseService.calls,2);
});

test('adaptive revision chooses one attested QCM for a unique source and shows its feedback in Chrome',async t=>{
  const setup=await fixture(t,true,1,false,false,true,true);if(!setup)return;
  const {app,page,origin,quiz,trueFalseService}=setup;
  page.setDefaultTimeout(5000);
  const catalog=await app.inject({method:"GET",url:"/api/revision/materials",headers:localHeaders});
  const eligible=catalog.json().courses.find(item=>item.id===quiz.course.id)?.notions[0];
  assert.equal(eligible?.adaptiveSourcedFormat,"quiz_single_choice",JSON.stringify(eligible));
  await page.goto(origin+'/revision?courseId='+quiz.course.id);
  await page.getByRole('checkbox',{name:/Réfraction pilote/}).check();
  await page.getByRole('radio',{name:/Adaptatif/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  assert.equal(trueFalseService.calls+trueFalseService.quizCalls,0);
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&(r.url().endsWith('/start')||r.url().endsWith('/sessions')&&!r.ok()));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const reply=await started,turnData=await reply.json();
  assert.equal(reply.status(),200,JSON.stringify(turnData));
  assert.equal(turnData.exercise.kind,'quiz_single_choice',JSON.stringify(turnData));
  const turn=page.locator('.quiz-exercise');
  await turn.getByText(/QCM simulé : quel extrait/i).waitFor();
  assert.equal(trueFalseService.calls,0);
  assert.equal(trueFalseService.quizCalls,1);
  assert.equal(await turn.getByRole('region',{name:'Sources associées'}).count(),0);
  await turn.getByRole('radio',{name:quiz.text}).check();
  await turn.getByRole('button',{name:/Valider/i}).click();
  await turn.getByRole('heading',{name:'Réponse correcte'}).waitFor();
  await turn.getByRole('region',{name:'Sources associées'}).waitFor();
  await turn.getByRole('button',{name:'Continuer',exact:true}).click();
  const finished=page.locator('.revision-session').filter({hasText:'Cours pilote QCM'}).first();
  await finished.getByText('Voir les réponses enregistrées',{exact:true}).click();
  await finished.getByRole('listitem').filter({hasText:/QCM simulé · Réponse correcte/}).waitFor();
});

test('Chrome saves hesitant recall after reveal and offers to revisit the exact notion',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  await page.goto(origin+'/revision?courseId='+records.optics.course.id);
  await page.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('radio',{name:/Flashcards uniquement/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const flash=page.locator('.flashcard');
  await flash.getByRole('button',{name:'Retourner la carte'}).waitFor();
  assert.equal(await flash.getByRole('button',{name:'Avec hésitation'}).count(),0);
  await flash.getByRole('button',{name:'Retourner la carte'}).click();
  const link=flash.getByRole('link',{name:'Ouvrir la notion'});
  assert.match(await link.getAttribute('href'),new RegExp('/notions/'+records.optics.notions[0].id+'$'));
  await flash.getByRole('button',{name:'Avec hésitation'}).click();
  const planning=page.getByRole('region',{name:'Mes révisions'});
  await planning.getByRole('region',{name:'Prochaines révisions de cette séance'})
    .getByText(/Rappel dès le lendemain après une réponse avec hésitation/).waitFor({timeout:8000});
  await openPlanningDetails(planning);
  await planning.locator('.planning-suggestions li').filter({hasText:'Loi de la réflexion'})
    .getByText('À revoir en priorité',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'Historique'}).click();
  const past=page.locator('.revision-session').filter({hasText:'Optique locale'}).first();
  await past.getByText('Voir les réponses enregistrées',{exact:true}).click();
  await past.getByRole('listitem').filter({hasText:/Flashcard · Avec hésitation/}).waitFor();
});

test('Chrome filters exam revisions to one course and transfers without starting any question',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))writes.push(req.url());});
  await page.goto(origin+'/revision?tab=planning');
  await page.getByRole('button',{name:'Préparer un examen'}).click();
  const exam=page.getByRole('region',{name:'Avant examen'});
  await exam.getByLabel('Cours',{exact:true}).selectOption(records.mechanics.course.id);
  const date=exam.getByLabel('Date d’examen');
  const today=await date.getAttribute('min');
  assert.match(today,/^\d{4}-\d{2}-\d{2}$/);
  await date.fill(today);
  await exam.getByRole('heading',{name:'Vitesse',exact:true}).waitFor();
  assert.equal(await exam.getByRole('heading',{name:'Loi de la réflexion',exact:true}).count(),0);
  assert.equal(writes.length,0);
  await exam.getByRole('button',{name:'Voir le récapitulatif du plan (1)'}).click();
  assert.equal(writes.length,0);
  await exam.getByRole('button',{name:'Transférer vers le récapitulatif de session'}).click();
  assert.equal(writes.length,0);
  const available=page.getByRole('group',{name:'Notions disponibles'});
  assert.equal(await available.getByRole('checkbox',{name:/Vitesse/,checked:true}).count(),1);
  assert.equal(await page.locator('.flashcard, .ordered-exercise, .quiz-exercise').count(),0);
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.locator('.flashcard').getByRole('heading',{name:'Vitesse',exact:true}).waitFor();
  assert.equal(writes.length,2);
});

test('Chrome prepares a maintenance review without starting a question or mixing courses',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))writes.push(req.url());});
  await page.goto(origin+'/revision?tab=planning');
  await page.getByRole('button',{name:'Entretenir mes connaissances'}).click();
  const mode=page.getByRole('region',{name:'Entretien long terme'});
  await mode.getByRole('combobox',{name:'Cours',exact:true}).selectOption(records.mechanics.course.id);
  await mode.getByText('Vitesse',{exact:true}).waitFor();
  assert.equal(await mode.getByText('Loi de la réflexion',{exact:true}).count(),0);
  assert.equal(writes.length,0);
  await mode.getByRole('button',{name:'Transférer vers la révision'}).click();
  // E16-US15: the transferred selection opens the « Sur mesure » tab, still without any question.
  await page.getByRole('tab',{name:'Sur mesure',selected:true}).waitFor();
  assert.equal(writes.length,0);
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.locator('.flashcard').getByRole('heading',{name:'Vitesse',exact:true}).waitFor();
  assert.equal(writes.length,2);
});

test('Chrome shows observed recall changes from two stored flashcard attempts without starting a session',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup,{course,notions}=records.mechanics;
  const post=async(path,payload)=>{
    const res=await app.inject({method:'POST',url:path,headers:{...localHeaders,'content-type':'application/json'},payload});
    assert([200,201].includes(res.statusCode),res.body);
    return res.json();
  };
  const entry='/api/revision/sessions';
  for(const selfAssessment of ['remembered','missed']){
    const {session}=await post(entry,{sessionId:randomUUID(),courseId:course.id,notionIds:[notions[0].id],formatPreference:'flashcard'});
    const root=entry+'/'+session.id;
    const turn=await post(root+'/start',{expectedRevision:session.revision});
    await post(root+'/attempts',{expectedRevision:turn.session.revision,exerciseId:turn.exercise.id,submissionId:randomUUID(),selfAssessment});
  }
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))writes.push(req.url());});
  await page.goto(origin+'/revision?tab=planning');
  const panel=page.getByRole('region',{name:'Signaux de rappel observés'});
  await panel.getByText('Vitesse',{exact:true}).waitFor();
  await panel.getByText(/Non rappelée au dernier essai/).waitFor();
  await panel.getByRole('button',{name:'Rappel fragile',exact:true}).click();
  await panel.getByRole('status').getByText(/Aucune notion/).waitFor();
  await panel.getByRole('button',{name:'Perte de rappel',exact:true}).click();
  await panel.getByRole('button',{name:'Préparer une révision pour Mécanique locale'}).click();
  assert.equal(writes.length,0);
  assert.equal(await page.locator('.flashcard, .ordered-exercise, .quiz-exercise').count(),0);
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.locator('.flashcard').getByRole('heading',{name:'Vitesse',exact:true}).waitFor();
});

test('Chrome runs an authored practical case and withholds its correction until a written answer',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,mechanics:{course,notions}}=records;
  const stored={
    context:'Deux personnes chronomètrent un trajet avec des résultats différents.',
    instruction:'Justifie une méthode de comparaison.',
    criteria:['Décrire une mesure reproductible','Comparer les incertitudes'],
    hint:'Réfléchis à ce qui pourrait varier entre les deux personnes.',
    referenceAnswer:'Faire plusieurs essais avec les mêmes repères et comparer la dispersion.',
  };
  const path='/api/domains/'+domain.id+'/courses/'+course.id+'/sections/'+notions[0].sectionId+'/notions';
  const send=(method,url,body)=>app.inject({method,url,headers:{...localHeaders,'content-type':'application/json'},
    ...(body===undefined?{}:{payload:JSON.stringify(body)})});
  const leaked=await send('POST',path,{name:'Cas qui révèle la réponse',practicalCase:{...stored,hint:stored.referenceAnswer}});
  assert.equal(leaked.statusCode,400);
  const create=await send('POST',path,{name:'Expérience de chronométrage',practicalCase:stored});
  assert.equal(create.statusCode,201,create.body);
  const notion=create.json().notion;
  await page.goto(origin+'/revision?courseId='+course.id);
  await page.getByRole('checkbox',{name:/Expérience de chronométrage/}).check();
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Cas pratique/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const turn=await (await started).json();
  assert.equal(turn.exercise.kind,'practical_case');
  assert.equal(turn.exercise.context,stored.context);
  assert.deepEqual(turn.exercise.criteria,stored.criteria);
  assert.equal(turn.exercise.hint,stored.hint);
  assert(!JSON.stringify(turn).includes(stored.referenceAnswer));
  await page.getByText(stored.context,{exact:true}).waitFor();
  await page.getByText(stored.criteria[0],{exact:true}).waitFor();
  const panel=page.getByRole('article',{name:stored.instruction});
  const hint=panel.getByText(stored.hint,{exact:true});
  assert.equal(await hint.isVisible(),false);
  await panel.getByText('Voir un indice',{exact:true}).click();
  await hint.waitFor({state:'visible'});
  assert.equal(await panel.getByText(stored.referenceAnswer,{exact:true}).count(),0);
  await panel.getByRole('button',{name:'Enregistrer ma réponse'}).waitFor();
  assert.equal(await panel.getByRole('button',{name:'Enregistrer ma réponse'}).isDisabled(),true);
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  const resumed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/resume'));
  await page.getByRole('button',{name:/Reprendre la session « Mécanique locale »/}).click();
  const resume=await (await resumed).json();
  assert.deepEqual(resume.exercise,turn.exercise);
  await panel.getByText('Voir un indice',{exact:true}).waitFor();
  assert.equal(await hint.isVisible(),false);
  assert(!JSON.stringify(resume).includes(stored.referenceAnswer));
  const attempts='/api/revision/sessions/'+turn.session.id+'/attempts';
  const invalid=await send('POST',attempts,{submissionId:randomUUID(),exerciseId:turn.exercise.id,
    expectedRevision:resume.session.revision,responseText:'   '});
  assert.equal(invalid.statusCode,400);
  assert(!invalid.body.includes(stored.referenceAnswer));
  await panel.getByLabel('Ta réponse').fill('Je partirais des mêmes repères sur plusieurs essais.');
  const resultPromise=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await panel.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const resultResponse=await resultPromise;
  const result=await resultResponse.json();
  assert.equal(resultResponse.status(),200,JSON.stringify(result));
  assert.equal(result.attempt.kind,'practical_case');
  assert.equal(result.attempt.outcome,'submitted');
  assert.equal('correct' in result.attempt,false);
  assert.equal(result.openQuestionFeedback.mode,'authored');
  assert.equal(result.openQuestionFeedback.support,stored.referenceAnswer);
  await panel.getByRole('heading',{name:'Corrigé de référence'}).waitFor();
  await panel.getByText(stored.referenceAnswer,{exact:true}).waitFor();
  const replay=await send('POST',attempts,resultResponse.request().postDataJSON());
  assert.equal(replay.statusCode,200,replay.body);
  assert.equal(replay.json().replayed,true);
  assert.equal(replay.json().session.attempts.length,1);
  const history=await send('GET','/api/revision/sessions/'+turn.session.id+'/history');
  assert.equal(history.json().entries[0].format,'practical_case');
  assert.equal(history.json().entries[0].outcome,'submitted');
  assert(!history.body.includes(stored.referenceAnswer));
  const notionHistory=await send('GET',path+'/'+notion.id+'/revision-attempts');
  assert.equal(notionHistory.statusCode,200,notionHistory.body);
  assert.equal(notionHistory.json().items[0].mode,'written');
});

test('Chrome mixes an authored practical case and a flashcard in the adaptive format',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,mechanics:{course,notions}}=records;
  const material={
    context:'Deux vélos franchissent une même distance à des horaires différents.',
    instruction:'Explique comment comparer les résultats.',
    criteria:['Décrire les unités utilisées'],
    referenceAnswer:'Exprimer chaque durée en secondes avant le calcul des vitesses moyennes.',
  };
  const path='/api/domains/'+domain.id+'/courses/'+course.id+'/sections/'+notions[0].sectionId+'/notions';
  const create=await app.inject({method:'POST',url:path,headers:{...localHeaders,'content-type':'application/json'},
    payload:JSON.stringify({name:'Cas de comparaison',practicalCase:material})});
  assert.equal(create.statusCode,201,create.body);
  const notion=create.json().notion;
  // Written after the case, so it comes second in the reading order.
  const later=await app.inject({method:'POST',url:path,headers:{...localHeaders,'content-type':'application/json'},
    payload:JSON.stringify({name:'Cadence',definition:'La cadence est le nombre de tours de pédale par minute.'})});
  assert.equal(later.statusCode,201,later.body);
  const fixed=await app.inject({method:'POST',url:'/api/revision/sessions',headers:{...localHeaders,'content-type':'application/json'},
    payload:JSON.stringify({courseId:course.id,notionIds:[notion.id,later.json().notion.id],formatPreference:'flashcard'})});
  assert.equal(fixed.statusCode,422);
  await page.goto(origin+'/revision?courseId='+course.id);
  await page.getByRole('checkbox',{name:/Cas de comparaison/}).check();
  await page.getByRole('checkbox',{name:/Cadence/}).check();
  assert.equal(await page.getByRole('radio',{name:/Adaptatif/}).isChecked(),true);
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  const start=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const turn=await (await start).json();
  assert.equal(turn.session.formatPreference,'adaptive');
  assert.equal(turn.session.exerciseCount,2);
  assert.equal(turn.exercise.kind,'practical_case');
  assert(!JSON.stringify(turn).includes(material.referenceAnswer));
  await page.getByLabel('Ta réponse').fill('Je ramènerais les durées à la même unité.');
  const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const result=await (await submitted).json();
  assert.equal(result.nextExercise.kind,'flashcard');
  assert.equal(result.attempt.outcome,'submitted');
  await page.getByRole('heading',{name:'Corrigé de référence'}).waitFor();
  await page.getByRole('button',{name:'Continuer',exact:true}).click();
  await page.locator('.flashcard').getByRole('heading',{name:'Cadence',exact:true}).waitFor();
});

test('Chrome chains two practical cases, aided then independent, and resumes the second',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,mechanics:{course,notions}}=records;
  const path='/api/domains/'+domain.id+'/courses/'+course.id+'/sections/'+notions[0].sectionId+'/notions';
  const send=(method,url,body)=>app.inject({method,url,headers:{...localHeaders,'content-type':'application/json'},
    ...(body===undefined?{}:{payload:JSON.stringify(body)})});
  const first={context:'La fonction affine f vérifie f(0)=4 et f(3)=10.',
    instruction:'Justifie le calcul de la pente de f.',criteria:['Comparer les deux variations'],
    hint:'Repère ce qui change dans les abscisses et dans les images.\nRapporte ensuite les deux variations entre elles.',
    referenceAnswer:'La pente vaut 2 car (10 − 4) / (3 − 0) = 2.'};
  const second={context:'La fonction affine g vérifie g(1)=8 et g(4)=2.',
    instruction:'Calcule la pente de g sans indice.',criteria:['Vérifier le signe du résultat'],
    referenceAnswer:'La pente vaut −2 car (2 − 8) / (4 − 1) = −2.'};
  const a=await send('POST',path,{name:'Pente guidée',practicalCase:first});
  const b=await send('POST',path,{name:'Pente en autonomie',practicalCase:second});
  assert.equal(a.statusCode,201,a.body);assert.equal(b.statusCode,201,b.body);
  const aId=a.json().notion.id,bId=b.json().notion.id;
  const invalid=await send('POST','/api/revision/sessions',{courseId:course.id,notionIds:[aId,notions[0].id],formatPreference:'practical_case'});
  assert.equal(invalid.statusCode,422);
  await page.goto(origin+'/revision?courseId='+course.id);
  await page.getByRole('checkbox',{name:/Pente guidée/}).check();
  await page.getByRole('checkbox',{name:/Pente en autonomie/}).check();
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Cas pratique/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  const start=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const turn=await (await start).json();
  assert.equal(turn.session.exerciseCount,2);
  assert.equal(turn.exercise.notionId,aId);
  assert(!JSON.stringify(turn).includes(first.referenceAnswer));
  assert(!JSON.stringify(turn).includes(second.instruction));
  const [firstHint,secondHint]=first.hint.split('\n');
  await page.getByText('Voir un indice',{exact:true}).click();
  await page.getByText(firstHint,{exact:true}).waitFor();
  assert.equal(await page.getByText(secondHint,{exact:true}).count(),0);
  await page.getByLabel('Ta réponse').fill('Je commence par comparer les valeurs.');
  await page.getByRole('button',{name:'Indice suivant',exact:true}).click();
  await page.getByText(secondHint,{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Ta réponse').inputValue(),'Je commence par comparer les valeurs.');
  assert.equal(await page.getByText(first.referenceAnswer,{exact:true}).count(),0);
  const before=await send('GET','/api/revision/sessions/'+turn.session.id);
  assert.equal(before.json().session.attempts.length,0);
  await page.getByLabel('Ta réponse').fill('Je calcule 6 divisé par 3.');
  const sent=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const result=await (await sent).json();
  assert.equal(result.nextExercise.notionId,bId);
  assert.equal(result.openQuestionFeedback.support,first.referenceAnswer);
  assert(!JSON.stringify(result).includes(second.referenceAnswer));
  await page.getByRole('button',{name:'Continuer',exact:true}).click();
  await page.getByText('Cas pratique 2 sur 2',{exact:true}).waitFor();
  assert.equal(await page.getByText('Voir un indice',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  const resumed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/resume'));
  await page.getByRole('button',{name:/Reprendre la session « Mécanique locale »/}).click();
  const onResume=await (await resumed).json();
  assert.deepEqual(onResume.exercise,result.nextExercise);
  assert(!JSON.stringify(onResume).includes(second.referenceAnswer));
  await page.getByLabel('Ta réponse').fill('La pente est négative : moins six sur trois.');
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  await page.getByText(second.referenceAnswer,{exact:true}).waitFor();
  await page.getByRole('button',{name:'Voir le bilan'}).click();
  const history=await send('GET','/api/revision/sessions/'+turn.session.id+'/history');
  assert.equal(history.statusCode,200,history.body);
  assert.deepEqual(history.json().entries.map(e=>[e.notionId,e.format,e.outcome]),[
    [aId,'practical_case','submitted'],[bId,'practical_case','submitted'],
  ]);
});

test('Chrome saves one written answer to a local open question and reveals only the reference afterward',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {app,page,origin,records}=setup;
  await page.goto(origin+'/revision?courseId='+records.optics.course.id);
  await page.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('radio',{name:/Question ouverte/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  const start=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const started=await start;
  assert.equal(started.status(),200);
  const startedPayload=await started.json();
  assert.equal(startedPayload.exercise.kind,'open_question');
  assert(!JSON.stringify(startedPayload).includes('L’angle réfléchi est égal à l’angle incident.'));
  const panel=page.getByRole('article',{name:/Explique.*Loi de la réflexion/});
  await panel.getByRole('heading',{name:/Explique.*Loi de la réflexion/}).waitFor();
  assert.equal(await panel.getByText('Contenu de référence',{exact:true}).count(),0);
  assert.equal(await panel.getByRole('button',{name:'Enregistrer ma réponse'}).isDisabled(),true);
  await panel.getByLabel('Ta réponse').fill('Les deux angles sont égaux si l’on mesure depuis la normale.');
  const received=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await panel.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const attempt=await received;
  assert.equal(attempt.status(),200);
  assert.equal((await attempt.json()).attempt.kind,'open_question');
  const payload=attempt.request().postDataJSON(),attemptPath=new URL(attempt.url()).pathname;
  const replay=await app.inject({method:'POST',url:attemptPath,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
  assert.equal(replay.statusCode,200,replay.body);
  assert.equal(replay.json().replayed,true);
  assert.equal(replay.json().session.attempts.length,1);
  assert.equal(replay.json().openQuestionFeedback.support,'L’angle réfléchi est égal à l’angle incident.');
  const changed=await app.inject({method:'POST',url:attemptPath,headers:{...localHeaders,'content-type':'application/json'},
    payload:JSON.stringify({...payload,responseText:'Réponse modifiée après enregistrement.'})});
  assert.equal(changed.statusCode,409);

  await panel.getByRole('heading',{name:'Contenu de référence',exact:true}).waitFor();
  await panel.getByText('L’angle réfléchi est égal à l’angle incident.',{exact:true}).waitFor();
  await panel.getByText(/Compare ta réponse au support enregistré/).waitFor();
  await panel.getByRole('button',{name:'Voir le bilan'}).click();
  const past=page.locator('.revision-session').filter({hasText:'Optique locale'}).first();
  await past.getByText('Voir les réponses enregistrées',{exact:true}).click();
  await past.getByRole('listitem').filter({hasText:/Question ouverte · Réponse enregistrée/}).waitFor();
});

test('Chrome prepares two open questions and keeps their answers isolated',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {app,page,origin,records}=setup,{course,notions}=records.optics;
  const two=notions.slice(0,2);
  assert(two.every(notion=>Boolean(notion.definition)));
  const four=await app.inject({method:'POST',url:'/api/revision/sessions',headers:{...localHeaders,'content-type':'application/json'},
    payload:{courseId:course.id,notionIds:[...two.map(notion=>notion.id),randomUUID(),randomUUID()],formatPreference:'open_question'}});
  assert.equal(four.statusCode,400);
  const illegalPick=await app.inject({method:'POST',url:'/api/revision/sessions',headers:{...localHeaders,'content-type':'application/json'},
    payload:{courseId:course.id,notionIds:two.map(notion=>notion.id),formatPreference:'open_question',openQuestionPick:{sourceId:randomUUID(),blockId:'b0001'}}});
  assert.equal(illegalPick.statusCode,400);
  await page.goto(origin+'/revision?courseId='+course.id);
  const form=page.getByRole('region',{name:'Séance sur mesure'});
  const catalog=await app.inject({method:'GET',url:'/api/revision/materials',headers:localHeaders});
  const catalogCourse=catalog.json().courses.find(entry=>entry.id===course.id);
  const twoIds=new Set(two.map(notion=>notion.id));
  const order=catalogCourse.notions.filter(notion=>twoIds.has(notion.id)).reverse();
  assert.equal(order.length,2);
  for(const notion of order)await form.getByRole('checkbox',{name:new RegExp(notion.name)}).check();
  await form.getByRole('radio',{name:/Question ouverte/}).check();
  await form.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  assert.equal(await page.getByRole('article',{name:/Explique/}).count(),0);
  assert.deepEqual(await form.getByRole('list',{name:'Ordre des questions ouvertes'}).getByRole('listitem').allTextContents(),
    order.map(notion=>notion.name));
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await form.getByRole('button',{name:'Démarrer',exact:true}).click();
  const turn=await (await started).json();
  assert.equal(turn.session.exerciseCount,2);
  assert.equal(turn.exercise.kind,'open_question');
  assert.equal(turn.exercise.notionId,order[0].id);
  const first=two.find(notion=>notion.id===turn.exercise.notionId),second=two.find(notion=>notion.id!==turn.exercise.notionId);
  assert(first&&second);
  assert(!JSON.stringify(turn).includes(first.definition));
  assert(!JSON.stringify(turn).includes(second.definition));
  for(const [index,notion] of [first,second].entries()){
    const panel=page.getByRole('article',{name:new RegExp('Explique.*'+notion.title)});
    await panel.waitFor();
    await panel.getByLabel('Ta réponse').fill('Ma réponse à cet exercice.');
    await panel.getByRole('button',{name:'Enregistrer ma réponse'}).click();
    await panel.getByText(notion.definition,{exact:true}).waitFor();
    if(index===0) assert.equal(await panel.getByText(second.definition,{exact:true}).count(),0);
    await panel.getByRole('button',{name:index===0?'Continuer':'Voir le bilan',exact:true}).click();
    if(index===0){
      await page.getByRole('button',{name:'Mettre en pause',exact:true}).click();
      const resumed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/resume'));
      await page.getByRole('button',{name:/Reprendre la session « Optique locale »/}).click();
      const resumedTurn=await (await resumed).json();
      assert.equal(resumedTurn.exercise.notionId,order[1].id);
      assert(!JSON.stringify(resumedTurn).includes(second.definition));
    }
  }
  await page.getByRole('region',{name:'Après la question ouverte'}).waitFor();
  const history=await app.inject({method:'GET',url:'/api/revision/sessions/'+turn.session.id+'/history',headers:localHeaders});
  assert.deepEqual(history.json().entries.map(entry=>[entry.notionId,entry.format,entry.outcome]),
    [[first.id,'open_question','submitted'],[second.id,'open_question','submitted']]);
});

test('adaptive revision mixes an open question and a flashcard without exposing the answer early',async t=>{
  const setup=await fixture(t,true,1,false,false,true);if(!setup)return;
  const {app,page,origin,records}=setup;
  page.setDefaultTimeout(5000);
  await page.goto(origin+'/revision?courseId='+records.optics.course.id);
  await page.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('checkbox',{name:/Réfraction/}).check();
  await page.getByRole('radio',{name:/^Adaptatif/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  assert.equal(await page.getByRole('article',{name:/Explique/}).count(),0);
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const reply=await started;
  assert.equal(reply.status(),200);
  const turn=await reply.json();
  assert.equal(turn.exercise.kind,'open_question');
  assert.equal(turn.session.exerciseCount,2);
  const choices=records.optics.notions.slice(0,2);
  const tested=choices.find(notion=>notion.id===turn.exercise.notionId);
  assert(tested);
  const remaining=choices.find(notion=>notion.id!==tested.id);
  assert(remaining);
  assert(!JSON.stringify(turn).includes(tested.definition));
  const panel=page.getByRole('article',{name:turn.exercise.prompt,exact:true});
  const draft='Ma réponse à la question sur cette notion.';
  await panel.getByLabel('Ta réponse').fill(draft);
  const pauseResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/pause'));
  await page.getByRole('button',{name:'Mettre en pause',exact:true}).click();
  assert.equal((await pauseResponse).status(),200);
  const paused=await app.inject({method:'GET',url:'/api/revision/sessions/'+turn.session.id,headers:localHeaders});
  assert.equal(paused.json().session.attempts.length,0);
  assert(!paused.body.includes(draft));
  await page.getByRole('button',{name:/Reprendre la session « Optique locale »/}).click();
  await panel.getByLabel('Ta réponse').waitFor();
  assert.equal(await panel.getByLabel('Ta réponse').inputValue(),draft);
  assert.equal(await panel.getByText(tested.definition,{exact:true}).count(),0);
  await page.getByRole('button',{name:'Mettre en pause',exact:true}).click();
  await page.getByRole('button',{name:/Reprendre la session « Optique locale »/}).waitFor();
  await page.reload();
  await page.getByRole('button',{name:/Reprendre la session « Optique locale »/}).click();
  assert.equal(await panel.getByLabel('Ta réponse').inputValue(),'');
  await panel.getByLabel('Ta réponse').fill(draft);
  await panel.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  await panel.getByText(tested.definition,{exact:true}).waitFor();
  await panel.getByText(/Compare ta réponse au support enregistré/).waitFor();
  await panel.getByRole('button',{name:'Continuer',exact:true}).click();
  await page.locator('.flashcard').getByRole('heading',{name:remaining.title,exact:true}).waitFor();
});

test('Chrome proposes a distinct later date and only persists it after confirmation',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))writes.push(req.url());});
  await page.goto(origin+'/revision?courseId='+records.optics.course.id+'&tab=planning');
  const planning=page.getByRole('region',{name:'Mes révisions'});
  await openPlanningDetails(planning);
  const row=planning.locator('.planning-suggestions li').filter({has:page.getByRole('heading',{name:'Loi de la réflexion',exact:true})});
  const initialDate=await row.locator('time').getAttribute('datetime');
  await row.getByRole('button',{name:'Reporter',exact:true}).click();
  const proposedDate=await row.locator('p').filter({hasText:'Nouvelle date proposée'}).locator('time').getAttribute('datetime');
  assert(proposedDate>initialDate);
  assert.equal(writes.length,0);
  await row.getByRole('button',{name:'Annuler',exact:true}).click();
  assert.equal(writes.length,0);
  await row.getByRole('button',{name:'Reporter',exact:true}).click();
  await row.getByRole('button',{name:'Confirmer le report',exact:true}).click();
  await planning.getByRole('status').filter({hasText:'révision reportée au'}).waitFor();
  await row.getByText(/Report confirmé par toi/).waitFor();
  assert.equal(await row.locator('time').getAttribute('datetime'),proposedDate);
  assert.equal(writes.length,1);
  assert.match(writes[0],/\/api\/revision\/postponements$/);
  await page.reload();
  await row.getByText(/Report confirmé par toi/).waitFor();
  assert.equal(await row.locator('time').getAttribute('datetime'),proposedDate);
  assert.equal(writes.length,1);
  assert.equal(await page.locator('.flashcard, .ordered-exercise, .quiz-exercise').count(),0);
});

test('Chrome links to exact library notions and separates due dates from self-reported recall',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,optics,mechanics}=records;
  const reflection=optics.notions[0];
  const exact='/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+reflection.sectionId+'/notions/'+reflection.id;
  const commands=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))commands.push(req.url());});
  await page.setViewportSize({width:390,height:844});
  // E16-US13: what to review in this course sits in the « Infos et tags » tab of its workshop.
  await page.goto(origin+'/domains?domainId='+domain.id+'&courseId='+optics.course.id+'&tab=infos');
  const attention=page.getByRole('region',{name:'À revoir dans la bibliothèque'});
  const dates=attention.getByRole('region',{name:'Échéances du planning'});
  const recalls=attention.getByRole('region',{name:'Oublis et hésitations observés'});
  await page.getByText('Notions fragiles ou à revoir',{exact:true}).click();
  const link=dates.getByRole('link',{name:'Loi de la réflexion',exact:true});
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),exact);
  await dates.getByText('Sciences synthétiques › Optique locale › Module › Chapitre › Lois',{exact:true}).first().waitFor();
  await recalls.getByText('Aucun oubli ni hésitation dans cette vue.').waitFor();
  assert.equal(await attention.getByRole('link',{name:'Vitesse',exact:true}).count(),0,'scope excludes other courses');
  await link.click();
  await page.getByRole('heading',{name:'Loi de la réflexion',exact:true,level:1}).waitFor();
  assert.equal(commands.length,0,'opening the panel and linked notion must never start a revision or make any write');
  await page.goto(origin+'/revision?courseId='+optics.course.id);
  await page.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('radio',{name:/Flashcards uniquement/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const flash=page.locator('.flashcard');
  await flash.getByRole('button',{name:'Retourner la carte'}).click();
  await flash.getByRole('button',{name:'Avec hésitation'}).click();
  await page.getByRole('region',{name:'Prochaines révisions de cette séance'}).waitFor();
  const priorCommands=commands.length;
  await page.goto(origin+'/domains');
  await page.getByText('Notions fragiles ou à revoir',{exact:true}).click();
  const recallLink=recalls.getByRole('link',{name:'Loi de la réflexion',exact:true});
  await recallLink.waitFor();
  assert.equal(await recallLink.getAttribute('href'),exact);
  assert.equal(await dates.getByRole('link',{name:'Loi de la réflexion',exact:true}).count(),0,'upcoming is not due now');
  assert.equal(await dates.getByRole('link',{name:'Vitesse',exact:true}).count(),1);
  await recalls.getByText(/Rappel avec hésitation.*à la dernière réponse/).waitFor();
  await attention.getByText(/les échéances de ton planning de révision/).waitFor();
  assert.equal(commands.length,priorCommands,'reading attention from either scope is not a new attempt');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  // E1-US21: one self-assessed answer is only a discovery; a second, missed one makes the notion fragile for E10.
  const fragile=attention.getByRole('region',{name:'Notions fragiles'});
  await fragile.getByText('Aucune notion fragile selon le modèle de maîtrise dans cette vue.').waitFor();
  await page.goto(origin+'/revision?courseId='+optics.course.id);
  await page.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('radio',{name:/Flashcards uniquement/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await flash.getByRole('button',{name:'Retourner la carte'}).click();
  await flash.getByRole('button',{name:'À revoir',exact:true}).click();
  await page.getByRole('region',{name:'Prochaines révisions de cette séance'}).waitFor();
  const beforeFragile=commands.length;
  await page.goto(origin+'/domains?domainId='+domain.id+'&courseId='+optics.course.id+'&tab=infos');
  await page.getByText('Notions fragiles ou à revoir',{exact:true}).click();
  const fragileLink=fragile.getByRole('link',{name:'Loi de la réflexion',exact:true});
  await fragileLink.waitFor();
  assert.equal(await fragileLink.getAttribute('href'),exact);
  await fragile.getByText('Sciences synthétiques › Optique locale › Module › Chapitre › Lois',{exact:true}).waitFor();
  await fragile.getByText(/Score de maîtrise : \d+ sur 100 · score sous 50/).waitFor();
  const missingDomain=await app.inject({method:'GET',url:'/api/progress/fragile?domainId=00000000-0000-4000-8000-000000000000',headers:localHeaders});
  assert.equal(missingDomain.statusCode,404);
  await recalls.getByText('Aussi fragile',{exact:true}).waitFor();
  assert.equal(commands.length,beforeFragile,'reading fragile notions is not an attempt');
  const otherCourseFragile=await app.inject({method:'GET',url:'/api/progress/fragile?domainId='+domain.id+'&courseId='+mechanics.course.id,headers:localHeaders});
  assert.equal(otherCourseFragile.statusCode,200);
  assert.equal(otherCourseFragile.json().total,0,'the fragile notion stays in its own course');
  const wrongScope=await app.inject({method:'GET',url:'/api/revision/attention?timeZone=Europe%2FParis&courseId='+mechanics.course.id,headers:localHeaders});
  assert.equal(wrongScope.statusCode,400);
});

test('Chrome saves the chosen starting level and only uses it in a course after opt-in',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  await page.setViewportSize({width:390,height:844});
  // E16-US18: learning preferences live in Réglages.
  await page.goto(origin+'/reglages?section=apprentissage');
  const preference=page.getByRole('region',{name:'Mes préférences'});
  const level=tiles(preference,'Niveau de départ');
  assert.equal(await chosen(level),'');
  await choose(level,'intermediate');
  await preference.getByText('Niveau de départ enregistré.',{exact:true}).waitFor();
  await page.reload();
  assert.equal(await chosen(level),'intermediate');
  await page.goto(origin+'/domains?domainId='+records.domain.id);
  await page.getByRole('article').filter({has:page.getByRole('heading',{name:'Sciences synthétiques',exact:true,level:2})})
    .getByRole('button',{name:'Nouveau cours',exact:true}).click();
  const form=page.getByRole('form',{name:'Créer un cours'});
  const target=form.getByLabel(/^Niveau cible/);
  const suggestion=form.getByRole('button',{name:'Utiliser mon niveau de départ : Intermédiaire',exact:true});
  await suggestion.waitFor();
  assert.equal(await target.inputValue(),'');
  await suggestion.click();
  assert.equal(await target.inputValue(),'intermediate');
  await target.selectOption('advanced');
  assert.equal(await target.inputValue(),'advanced');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const response=await app.inject({method:'GET',url:'/api/domains/'+records.domain.id+'/courses',headers:localHeaders});
  assert.equal(response.statusCode,200);
  assert(response.json().courses.every(course=>course.level==='beginner'),'changing preference never changes any existing course');
});

test('Chrome saves multiple goals and updates the next actions without starting a session',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin}=setup;
  await page.setViewportSize({width:390,height:844});
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))writes.push(new URL(req.url()).pathname);});
  await page.goto(origin+'/reglages?section=apprentissage');
  const preferences=page.getByRole('region',{name:'Mes préférences'});
  const objectives=preferences.getByRole('group',{name:'Objectifs d’apprentissage'});
  const exam=objectives.getByRole('checkbox',{name:'Préparer un examen'});
  const maintenance=objectives.getByRole('checkbox',{name:'Entretenir mes connaissances'});
  await objectives.getByText('Aucun objectif renseigné.',{exact:true}).waitFor();
  await exam.check();
  const examAction=preferences.getByRole('link',{name:'Préparer une révision avant examen'});
  await examAction.waitFor();
  assert.equal(await examAction.getAttribute('href'),'/revision#plan-examen');
  await maintenance.check();
  const reviewAction=preferences.getByRole('link',{name:'Consulter les prochaines révisions'});
  await reviewAction.waitFor();
  await page.reload();
  await reviewAction.waitFor();
  assert(await exam.isChecked());
  assert(await maintenance.isChecked());
  await exam.uncheck();
  await examAction.waitFor({state:'hidden'});
  assert.equal(await objectives.getByRole('checkbox',{checked:true}).count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const stored=await app.inject({method:'GET',url:'/api/learning-preferences',headers:localHeaders});
  assert.deepEqual(stored.json().preferences.goals,['maintenance']);
  assert.deepEqual(writes,['/api/learning-preferences','/api/learning-preferences','/api/learning-preferences']);
  const external=await app.inject({method:'PATCH',url:'/api/learning-preferences',
    headers:{...localHeaders,'content-type':'application/json'},
    payload:{goals:['work'],expectedRevision:stored.json().preferences.revision}});
  assert.equal(external.statusCode,200);
  await exam.check();
  const conflict=preferences.getByRole('alert');
  await conflict.getByText(/Les préférences ont changé dans un autre onglet/).waitFor();
  assert(await exam.isDisabled());
  await conflict.getByRole('button',{name:'Relire les préférences'}).click();
  await preferences.getByRole('link',{name:'Choisir un domaine lié à mon travail'}).waitFor();
  assert(await objectives.getByRole('checkbox',{name:'Progresser au travail'}).isChecked());
  assert.equal(await exam.isChecked(),false);
  assert(writes.every(path=>path==='/api/learning-preferences'));
});

test('Chrome spreads the former personal dashboard over home, Progrès and Réglages without writes (E16-US18)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  await page.setViewportSize({width:390,height:844});
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))writes.push(new URL(req.url()).pathname);});
  // « Mon espace » is retired: its address leads home.
  const sessionsRead=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/revision/dashboard');
  await page.goto(origin+'/espace');
  await page.getByRole('heading',{name:'Bonjour',exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/');
  const open=page.getByRole('region',{name:'Révisions à reprendre'});
  await sessionsRead;
  await page.getByRole('link',{name:'Réviser maintenant',exact:true}).waitFor();
  assert.equal(await open.count(),0,'no open session, no block');
  await page.goto(origin+'/progres?tab=historique');
  const recent=page.getByRole('region',{name:'Cours récemment révisés'});
  await recent.getByText('Pas encore de cours révisé.',{exact:false}).waitFor();
  await page.goto(origin+'/reglages');
  const gameTheme=page.getByRole('group',{name:'Thème de gamification'}).getByRole('radio',{name:'Classique'});
  await page.waitForFunction(()=>document.querySelector('#settings-game ~ fieldset input:checked'));
  assert.equal(await gameTheme.isChecked(),true,'the game theme is a setting now');
  assert.equal(writes.length,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.goto(origin+'/revision?courseId='+records.optics.course.id);
  await page.getByRole('heading',{name:'Révision',exact:true}).waitFor();
  assert.equal(writes.length,0);
  await page.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('radio',{name:/Flashcards uniquement/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  await page.getByText('Session mise en pause. Tu peux la reprendre depuis les sessions ouvertes.').waitFor();
  const afterPause=writes.length;
  // A paused session comes back on the home page.
  await page.goto(origin+'/');
  await open.getByText(/Optique locale.*En pause.*0\/1 exercice enregistré/).waitFor();
  await open.getByRole('link',{name:'Retrouver mes séances ouvertes'}).click();
  await page.getByRole('heading',{name:'Révision',exact:true}).waitFor();
  assert.equal(writes.length,afterPause);
  await page.getByRole('button',{name:/Reprendre la session « Optique locale »/}).click();
  await page.getByRole('button',{name:'Retourner la carte'}).click();
  await page.getByRole('button',{name:'Avec hésitation'}).click();
  await page.getByRole('region',{name:'Prochaines révisions de cette séance'}).waitFor();
  const before=writes.length;
  // Verified activity, recent courses and XP rules live in Progrès › Historique.
  await page.goto(origin+'/progres?tab=historique');
  const course=recent.getByRole('link',{name:'Optique locale',exact:true});
  await course.waitFor();
  assert.equal(await course.getAttribute('href'),'/domains/'+records.domain.id+'/courses/'+records.optics.course.id);
  await page.getByRole('region',{name:'Activité vérifiée'}).getByText('1 séance terminée.',{exact:true}).waitFor();
  const xp=page.getByRole('region',{name:'Points d’expérience'});
  await xp.getByText(/^[1-9]\d* XP · niveau 1$/u).waitFor();
  await xp.getByText('Comment gagner des XP',{exact:true}).click();
  await xp.getByRole('rowheader',{name:'Exercice de révision terminé',exact:true}).waitFor();
  await xp.getByText(/^Derniers gains \(\d+\)$/u).click();
  await xp.getByText(/^\+1[05] XP · /u).first().waitFor();
  assert.equal(writes.length,before);
  await page.getByRole('region',{name:'Activité vérifiée'}).getByText(/ne suffisent pas à calculer un score de maîtrise/).waitFor();
  // Goals are chips in Réglages; each one stays a real checkbox for assistive technology.
  await page.goto(origin+'/reglages?section=apprentissage');
  const work=page.getByRole('group',{name:'Objectifs d’apprentissage'}).getByRole('checkbox',{name:'Progresser au travail'});
  await work.check();
  const gotoLibrary=page.getByRole('link',{name:'Choisir un domaine lié à mon travail',exact:true});
  await gotoLibrary.click();
  await page.getByRole('heading',{name:'Domaines de la bibliothèque',exact:true}).waitFor();
  assert.equal(writes.length,before+1);
  assert.equal(writes.at(-1),'/api/learning-preferences');
  // A planning failure never blocks the home page.
  await page.route(/\/api\/revision\/planning\?/,route=>route.abort(),{times:1});
  await page.goto(origin+'/');
  await page.getByRole('link',{name:'Continuer'}).waitFor();
  assert.equal(await page.getByRole('region',{name:/notions? à (?:revoir|découvrir).* aujourd’hui/}).count(),0,'no due block without planning');
  assert.equal(writes.length,before+1);
  // A failure to read open sessions is said, with a retry.
  await page.route(/\/api\/revision\/dashboard/,route=>route.abort(),{times:1});
  await page.reload();
  const failure=page.getByRole('alert').filter({hasText:'Tes séances ouvertes n’ont pas pu être lues'});
  await failure.getByRole('button',{name:'Réessayer'}).click();
  await failure.waitFor({state:'detached'});
});

test('Chrome creates a named local workspace and autosaves a valid rename without moving the library',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const writes=[];
  const path='/api/local-workspace';
  const library='/api/domains/'+records.domain.id+'/courses';
  const get=async url=>(await app.inject({method:'GET',url,headers:localHeaders})).json();
  const before=await get(library);
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))writes.push(new URL(req.url()).pathname);});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/reglages?section=espace');
  const workspace=page.getByRole('region',{name:'Espace personnel local'});
  const name=workspace.getByRole('textbox',{name:'Nom de l’espace'});
  await workspace.getByText('Aucun nom d’espace n’a été enregistré.',{exact:false}).waitFor();
  assert.equal(await name.inputValue(),'Mon espace');
  assert.equal((await get(path)).workspace,null);
  assert.deepEqual(writes,[]);
  await name.fill('   ');
  assert(await workspace.getByRole('button',{name:'Créer un espace personnel'}).isDisabled());
  await name.fill('Sujets de sciences');
  await workspace.getByRole('button',{name:'Créer un espace personnel'}).click();
  await workspace.getByText('Espace personnel créé.',{exact:true}).waitFor();
  await name.fill('Révisions de sciences');
  await workspace.getByText('Nom enregistré.',{exact:true}).waitFor();
  await page.reload();
  await workspace.getByText('Révisions de sciences',{exact:true}).waitFor();
  assert.deepEqual(writes,[path,path]);
  assert.equal((await get(path)).workspace.revision,2);
  assert.deepEqual(await get(library),before);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

test('Chrome reads a book in source order without marking study progress',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,dataDir}=setup;
  const store=await makeSourceStore(dataDir);
  const file=await store.create('livre-fictif.pdf','',Buffer.from('%PDF-1.4\n'),{kind:'pdf',title:'Livre fictif de lecture'});
  const first='Premier passage. '.repeat(50).padEnd(1200,' ');
  const second='Deuxième passage. '.repeat(45).padEnd(1200,' ');
  const last='Dernier passage. Fin.';
  await store.save({...file,status:'ready',prepared:{fullText:first+second+last,blocks:[
    {blockId:'b0001',kind:'chapter_title',text:'Chapitre de test',sourceRef:{page:1}},
  ],tableOfContents:[{blockId:'b0001',kind:'chapter_title',title:'Chapitre de test',sourceRef:{page:1}}]}});
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))writes.push(req.url());});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/sources/'+file.id);
  await page.getByText('Lire le livre dans l’ordre',{exact:true}).click();
  const reader=page.getByRole('region',{name:'Lecture dans l’ordre'});
  await reader.getByRole('status').getByText('Partie 1 sur 3.',{exact:true}).waitFor();
  await reader.getByText(/Premier passage/).waitFor();
  assert(await reader.getByRole('button',{name:'Partie précédente'}).isDisabled());
  await reader.getByRole('button',{name:'Partie suivante'}).click();
  await reader.getByRole('status').getByText('Partie 2 sur 3.',{exact:true}).waitFor();
  await reader.getByText(/Deuxième passage/).waitFor();
  await reader.getByRole('button',{name:'Partie suivante'}).click();
  await reader.getByRole('status').getByText('Partie 3 sur 3.',{exact:true}).waitFor();
  await reader.getByText('Dernier passage. Fin.',{exact:true}).waitFor();
  assert(await reader.getByRole('button',{name:'Partie suivante'}).isDisabled());
  assert.equal(await reader.getByRole('link',{name:'Consulter l’original',exact:true}).getAttribute('href'),'/api/sources/'+file.id+'/original');
  await reader.getByRole('button',{name:'Revenir au début du livre'}).click();
  await reader.getByText(/Premier passage/).waitFor();
  await page.getByText('Étudier comme un livre',{exact:true}).click();
  const study=page.getByRole('region',{name:'Parcours du livre'});
  await study.getByText('0/1 repères étudiés.',{exact:true}).waitFor();
  const partial=await store.create('livre-partiel.pdf','',Buffer.from('%PDF-1.4\n'),{kind:'pdf',title:'Livre fictif partiel'});
  await store.save({...partial,status:'partial',prepared:{blocks:[{blockId:'b0007',text:'Paragraphe conservé.',sourceRef:{page:5}}]}});
  await page.goto(origin+'/sources/'+partial.id);
  await page.getByText('Lire le livre dans l’ordre',{exact:true}).click();
  await reader.getByText('Paragraphe conservé.',{exact:true}).waitFor();
  await reader.getByText(/L’original reste la référence/).waitFor();
  assert.equal(await reader.getByRole('link',{name:'Voir la page 5 de l’original'}).getAttribute('href'),'/api/sources/'+partial.id+'/original#page=5');
  assert.equal(writes.length,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

test('Chrome shows the mastery score, states, history and course progression from real answers',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,optics}=records;
  const [,refraction,procedure]=optics.notions;
  const send=async(url,payload)=>{
    const r=await app.inject({method:'POST',url,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
    assert.ok(r.statusCode<300,r.body);return r.json();
  };
  async function answer(notion,formatPreference,respond){
    const sessionId=randomUUID();
    const prepared=(await send('/api/revision/sessions',{sessionId,courseId:optics.course.id,notionIds:[notion.id],formatPreference})).session;
    const turn=await send('/api/revision/sessions/'+sessionId+'/start',{expectedRevision:prepared.revision});
    assert.equal(turn.exercise.kind,formatPreference);
    await send('/api/revision/sessions/'+sessionId+'/attempts',{submissionId:randomUUID(),exerciseId:turn.exercise.id,expectedRevision:turn.session.revision,...respond(turn.exercise)});
  }
  const remembered=()=>({selfAssessment:'remembered'});
  await answer(procedure,'flashcard',remembered);
  await answer(procedure,'flashcard',remembered);
  await answer(procedure,'ordered_steps',exercise=>{
    const order=['Placer l’objectif','Faire la mise au point','Affiner'];
    return {orderedStepIds:order.map(start=>exercise.steps.find(step=>step.text.startsWith(start)).id)};
  });
  await answer(refraction,'flashcard',()=>({selfAssessment:'missed'}));
  await answer(refraction,'flashcard',()=>({selfAssessment:'hesitated'}));

  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+procedure.sectionId+'/notions/'+procedure.id);
  await page.getByRole('heading',{name:'Réglage du microscope',exact:true,level:1}).waitFor();
  await page.getByText('Activité d’apprentissage',{exact:true}).click();
  const statuses=page.getByRole('region',{name:'Statuts d’apprentissage'});
  await statuses.getByText('Oui : au moins une réponse juste ou un rappel « Retenu ».',{exact:true}).waitFor();
  await statuses.getByText('Oui : au moins une mise en ordre entièrement juste.',{exact:true}).waitFor();
  await statuses.getByText('Oui (maîtrisée).',{exact:true}).waitFor();
  const mastery=page.getByRole('region',{name:'Maîtrise'});
  await mastery.getByText('Débutant',{exact:true}).waitFor();
  assert.match(await mastery.innerText(),/État : Maîtrisée · score 100 \/ 100 sur 3 réponses prises en compte\./u);
  await mastery.getByText('Évolution du score (3)',{exact:true}).click();
  const points=await mastery.getByRole('listitem').allInnerTexts();
  assert.equal(points.length,3);
  assert.match(points[0],/100 \/ 100 · Maîtrisée$/u);
  assert.match(points[2],/100 \/ 100 · Découverte$/u);

  // E16-US13: the course mastery is in the « Infos et tags » tab of the course workshop.
  await page.goto(origin+'/domains?domainId='+domain.id+'&courseId='+optics.course.id+'&tab=infos');
  const card=page.locator('.course-workshop');
  await card.getByText('Progression du cours',{exact:true}).click();
  const progress=card.locator('details.mastery-progress');
  await progress.getByText(/Maîtrise 32 % · couverture 50 % · 1 maîtrisée sur 4/u).waitFor();
  await progress.getByText('Débutant',{exact:true}).waitFor();
  const row=progress.getByRole('row',{name:/^Chapitre \d/u});
  assert.match(await row.innerText(),/32 %\s+1 \/ 4\s+Non validé/u);
  assert.match(await progress.getByRole('list',{name:'Notions fragiles'}).innerText(),/^Réfraction · 27 \/ 100$/u);
  // E1-US20: the structure shows the E10 mastery of each module, chapter, section and notion, with the target level.
  await card.getByRole('tab',{name:'Plan'}).click();
  const structure=page.getByRole('region',{name:'Structure du cours « Optique locale »'});
  await structure.getByText(/au regard du niveau cible\s+Débutant/u).waitFor();
  await structure.getByText(/^Maîtrise 32 % · 1 maîtrisée sur 4 · 1 fragile · chapitre non validé$/u).waitFor();
  const procedureSection=page.locator('#course-node-'+procedure.sectionId);
  await procedureSection.getByRole('button',{name:'Voir les notions de la section',exact:true}).click();
  const procedureCard=procedureSection.locator('li.domains-card').filter({has:page.getByText('Réglage du microscope',{exact:true})});
  await procedureCard.getByText('Maîtrise : Maîtrisée · 100 / 100',{exact:true}).waitFor();
  await page.goto(origin+'/domains?domainId='+domain.id);
  await page.getByText('Progression du domaine',{exact:true}).click();
  const byCourse=page.getByRole('list',{name:'Progression par cours'});
  await byCourse.getByText(/Optique locale/u).waitFor();
  assert.match(await byCourse.innerText(),/Optique locale \(niveau cible : Débutant\)\s*Maîtrise 32 %/u);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

test('Chrome deletes a notion only after an inline confirmation and updates the structure at once (E1-US08)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,optics}=records;
  const [,refraction]=optics.notions;
  let dialogs=0;page.on('dialog',dialog=>{dialogs++;void dialog.dismiss();});
  await page.goto(origin+'/domains?domainId='+domain.id+'&courseId='+optics.course.id);
  const card=page.locator('.course-workshop');
  const structure=page.getByRole('region',{name:'Structure du cours « Optique locale »'});
  await structure.getByText(/sur 4/u).first().waitFor();
  const section=page.locator('#course-node-'+refraction.sectionId);
  await section.getByRole('button',{name:'Voir les notions de la section',exact:true}).click();
  const notion=section.locator('li.domains-card').filter({has:page.getByText('Réfraction',{exact:true})});
  // Cancelling changes nothing.
  await notion.getByRole('button',{name:'Supprimer la notion',exact:true}).click();
  const confirmation=notion.getByRole('group',{name:'Supprimer la notion « Réfraction » ?'});
  await confirmation.getByText(/Les sources importées sont conservées\./u).waitFor();
  await confirmation.getByRole('button',{name:'Annuler la suppression',exact:true}).click();
  await notion.getByRole('button',{name:'Supprimer la notion',exact:true}).waitFor();
  // Confirming removes it from the section and the structure aggregates, without any browser dialog.
  await notion.getByRole('button',{name:'Supprimer la notion',exact:true}).click();
  await confirmation.getByRole('button',{name:'Confirmer la suppression',exact:true}).click();
  await section.getByText('Notion « Réfraction » supprimée de ta bibliothèque active.',{exact:true}).waitFor();
  assert.equal(await section.getByText('Réfraction',{exact:true}).count(),0);
  await structure.getByText(/sur 3/u).first().waitFor();
  assert.equal(dialogs,0);
  const gone=await app.inject({method:'GET',headers:localHeaders,
    url:'/api/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+refraction.sectionId+'/notions/'+refraction.id});
  assert.equal(gone.statusCode,404);
});

test('Chrome deletes a section, a course and a domain after confirmations that name what is affected (E1-US08)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const {domain,optics}=records;
  const [,refraction]=optics.notions;
  let dialogs=0;page.on('dialog',dialog=>{dialogs++;void dialog.dismiss();});
  await page.goto(origin+'/domains?domainId='+domain.id+'&courseId='+optics.course.id);
  const card=page.locator('.course-workshop');
  const section=page.locator('#course-node-'+refraction.sectionId);
  const remove=section.getByRole('button',{name:/^Supprimer la section « /u});
  await remove.click();
  const confirmation=section.getByRole('group',{name:/^Supprimer la section « .+ » \?$/u});
  await confirmation.getByText(/Seront aussi retirés de ta bibliothèque active : ses notions\./u).waitFor();
  await confirmation.getByRole('button',{name:'Confirmer la suppression',exact:true}).click();
  await page.getByText(/^Section « .+ » supprimée de ta bibliothèque active\.$/u).waitFor();
  // The status can be announced just before the tree re-renders: wait for the node to leave the DOM.
  await page.locator('#course-node-'+refraction.sectionId).waitFor({state:'detached'});
  const notion=await app.inject({method:'GET',headers:localHeaders,
    url:'/api/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+refraction.sectionId+'/notions/'+refraction.id});
  assert.equal(notion.statusCode,404);

  await card.getByRole('tab',{name:'Paramètres'}).click();
  await card.getByRole('button',{name:'Supprimer le cours « Optique locale »',exact:true}).click();
  const course=card.getByRole('group',{name:'Supprimer le cours « Optique locale » ?'});
  await course.getByRole('button',{name:'Confirmer la suppression',exact:true}).waitFor();
  assert.match(await course.innerText(),/Seront aussi retirés de ta bibliothèque active : toute sa structure \(1 module et 1 chapitre avec leurs notions\)\./u);
  await course.getByRole('button',{name:'Confirmer la suppression',exact:true}).click();
  await page.getByText('Cours « Optique locale » supprimé de ta bibliothèque active.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Optique locale',exact:true,level:4}).count(),0);

  const domainCard=page.locator('article.domains-card').filter({has:page.getByRole('heading',{name:domain.name,exact:true,level:2})});
  await domainCard.getByRole('button',{name:'Supprimer le domaine « '+domain.name+' »',exact:true}).click();
  const group=domainCard.getByRole('group',{name:'Supprimer le domaine « '+domain.name+' » ?'});
  await group.getByRole('button',{name:'Confirmer la suppression',exact:true}).click();
  await page.getByText('Domaine « '+domain.name+' » supprimé de ta bibliothèque active.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:domain.name,exact:true,level:2}).count(),0);
  const domains=await app.inject({method:'GET',headers:localHeaders,url:'/api/domains'});
  assert.equal(domains.json().domains.some(item=>item.id===domain.id),false);
  assert.equal(dialogs,0);
});

test('Chrome marks a synthetic notion read, keeps it after reload, undoes it, and reading alone never yields a score',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const {domain,optics}=records;
  const notion=optics.notions[1];
  const exact='/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+notion.sectionId+'/notions/'+notion.id;
  const markPath='/api'+exact+'/reading-mark';
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))writes.push(req.method()+' '+new URL(req.url()).pathname);});
  const noScore=async statuses=>{
    const text=await statuses.innerText();
    assert.doesNotMatch(text,/score|\d+\s*%|\b\d+\s*\/\s*\d+\b|\bpoints?\b/iu,'no score, percentage or grade is ever shown');
  };
  async function openPanel(){
    await page.getByRole('heading',{name:'Réfraction',exact:true,level:1}).waitFor();
    await page.getByText('Activité d’apprentissage',{exact:true}).click();
    const statuses=page.getByRole('region',{name:'Statuts d’apprentissage'});
    await statuses.waitFor();
    await statuses.getByText('Pas encore de réponse juste ni de rappel « Retenu ».',{exact:true}).waitFor();
    await statuses.getByText('Pas encore de mise en ordre entièrement juste.',{exact:true}).waitFor();
    await statuses.getByText('Pas encore.',{exact:true}).waitFor();
    const mastery=page.getByRole('region',{name:'Maîtrise'});
    await mastery.getByText('Débutant',{exact:true}).waitFor();
    await mastery.getByText(/aucun score tant qu’aucune réponse ne compte/u).waitFor();
    const recall=page.getByRole('region',{name:'Rappels déclarés'});
    await recall.getByText('Aucun rappel déclaré pour cette notion.',{exact:true}).waitFor();
    return statuses;
  }
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+exact);
  let statuses=await openPanel();
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  await noScore(statuses);
  assert.equal(writes.length,0,'opening the notion and its evidence never marks it');

  await statuses.getByRole('button',{name:'Marquer comme lu'}).click();
  await statuses.getByRole('status').getByText('Notion marquée comme lue.',{exact:true}).waitFor();
  await statuses.getByText(/^Marquée comme lue par toi le /u).waitFor();
  await page.getByRole('region',{name:'Maîtrise'}).getByText('Découverte',{exact:true}).waitFor();
  assert.equal(await statuses.getByRole('button',{name:'Annuler le marquage lu'}).getAttribute('aria-pressed'),'true');
  await noScore(statuses);
  assert.deepEqual(writes,['PATCH '+markPath]);

  await page.reload();
  statuses=await openPanel();
  await statuses.getByText(/^Marquée comme lue par toi le /u).waitFor();
  await noScore(statuses);
  assert.equal(writes.length,1,'reloading does not write');

  await statuses.getByRole('button',{name:'Annuler le marquage lu'}).click();
  await statuses.getByRole('status').getByText('Marquage lu annulé.',{exact:true}).waitFor();
  await page.reload();
  statuses=await openPanel();
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  await statuses.getByText('Historique du marquage lu (2)',{exact:true}).click();
  const history=await statuses.getByRole('listitem').allInnerTexts();
  assert.equal(history.length,2);
  assert.match(history[0],/Marquage lu annulé$/u);
  assert.match(history[1],/Marquée comme lue$/u);
  await noScore(statuses);
  assert.deepEqual(writes,['PATCH '+markPath,'PATCH '+markPath]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

// Two notions with distinct reading revisions (A=2 not marked, B=0) and a gate that holds one chosen
// reading-mark PATCH: `forward` applies it on the real server first, `conflict` answers a synthetic 409
// without reaching the server. Every reading-mark PATCH sent by the page is recorded with its body.
async function delayedReadingMarks({app,page,records}){
  const {domain,optics}=records;
  const [b,a]=[optics.notions[0],optics.notions[1]];
  const id=n=>({domainId:domain.id,courseId:optics.course.id,sectionId:n.sectionId,notionId:n.id});
  const exact=n=>'/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+n.sectionId+'/notions/'+n.id;
  const markPath=n=>'/api'+exact(n)+'/reading-mark';
  const call=async(method,url,payload)=>{
    const r=await app.inject({method,url,headers:{...localHeaders,...(payload===undefined?{}:{'content-type':'application/json'})},
      ...(payload===undefined?{}:{payload:JSON.stringify(payload)})});
    assert([200,201].includes(r.statusCode),url+' '+r.body);return r.json();
  };
  const serverReading=async n=>(await call('GET','/api'+exact(n)+'/learning-evidence')).reading;
  // An A → B typed link gives a real client-side navigation where only the route params change.
  await call('POST','/api'+exact(a)+'/links',{target:id(b),note:'',relation:'related'});
  // Give A a revision B cannot share: A=2 (not marked), B=0.
  await call('PATCH',markPath(a),{read:true,expectedRevision:0});
  await call('PATCH',markPath(a),{read:false,expectedRevision:1});
  assert.equal((await serverReading(a)).revision,2);
  assert.equal((await serverReading(b)).revision,0);

  const patches=[];
  let hold=null;
  page.on('request',req=>{if(req.method()==='PATCH'&&new URL(req.url()).pathname.endsWith('/reading-mark'))
    patches.push({path:new URL(req.url()).pathname,body:JSON.parse(req.postData()??'{}')});});
  // Registered after the fixture route, so it runs first; anything not held falls back to the real API.
  await page.route('**/reading-mark',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='PATCH'||!hold||hold.path!==path){await route.fallback();return;}
    const current=hold;hold=null;
    let response;
    if(current.mode==='forward'){
      const r=await app.inject({method:'PATCH',url:path,headers:{...localHeaders,'content-type':'application/json'},payload:request.postData()??''});
      response={status:r.statusCode,body:r.body};
    }else response={status:409,body:JSON.stringify({error:{code:'READING_MARK_CHANGED',message:'Conflit synthétique retardé.'}})};
    current.reached();
    await current.gate;
    // The page may already have aborted this request: Playwright then rejects the fulfillment.
    await route.fulfill({status:response.status,contentType:'application/json',body:response.body}).catch(()=>{});
    current.delivered();
  });
  function holdNext(n,mode){
    let release,reached,delivered;
    const gate=new Promise(r=>{release=r;});
    const reachedP=new Promise(r=>{reached=r;}),deliveredP=new Promise(r=>{delivered=r;});
    hold={path:markPath(n),mode,gate,reached,delivered};
    return {release,reached:reachedP,delivered:deliveredP};
  }
  async function openPanel(name){
    await page.getByRole('heading',{name,exact:true,level:1}).waitFor();
    // E16-US16: on the notion page the learning activity sits in the « S’exercer » tab; elsewhere it is a folded panel.
    const practice=page.getByRole('tab',{name:'S’exercer'});
    if(await practice.count())await practice.click();
    else{
      const summary=page.getByText('Activité d’apprentissage',{exact:true});
      if(!await summary.evaluate(node=>(node.parentElement instanceof HTMLDetailsElement)&&node.parentElement.open))await summary.click();
    }
    const statuses=page.getByRole('region',{name:'Statuts d’apprentissage'});
    await statuses.waitFor();
    return statuses;
  }
  const settle=()=>page.waitForTimeout(400);
  return {a,b,id,exact,markPath,serverReading,patches,holdNext,openPanel,settle};
}

test('Chrome keeps a delayed reading-mark response, notice and error on the notion that sent it',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin}=setup;
  const {a,b,exact,markPath,serverReading,patches,holdNext,openPanel,settle}=await delayedReadingMarks(setup);

  // 1. A success that reaches the server, delayed until after the learner has moved to B.
  await page.goto(origin+exact(a)+'?tab=liens');
  let statuses=await openPanel(a.name);
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  const first=holdNext(a,'forward');
  await statuses.getByRole('button',{name:'Marquer comme lu'}).click();
  await first.reached;
  assert.equal(await statuses.getByRole('button',{name:'Marquer comme lu'}).isDisabled(),true,'A is busy while its write is pending');
  await page.getByRole('tab',{name:'Liens'}).click();
  await page.getByRole('link',{name:'Ouvrir '+b.name}).click();
  statuses=await openPanel(b.name);
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  first.release();await first.delivered;await settle();
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  assert.equal(await statuses.getByText('Notion marquée comme lue.',{exact:true}).count(),0,'A’s notice never appears on B');
  assert.equal(await statuses.getByRole('alert').count(),0);
  assert.equal(await statuses.getByRole('button',{name:'Marquer comme lu'}).isEnabled(),true,'B is not blocked by A’s request');
  assert.equal(await statuses.getByRole('button',{name:'Marquer comme lu'}).getAttribute('aria-pressed'),'false');
  const aAfter=await serverReading(a);
  assert.equal(aAfter.status,'read','the write that reached the server stays applied');
  assert.equal(aAfter.revision,3);
  assert.equal((await serverReading(b)).revision,0,'B was never written by A’s completion');
  assert.deepEqual(patches,[{path:markPath(a),body:{read:true,expectedRevision:2}}],'no replay of A’s toggle');

  // 2. B’s own toggle uses B’s path and revision, never A’s.
  await statuses.getByRole('button',{name:'Marquer comme lu'}).click();
  await statuses.getByRole('status').getByText('Notion marquée comme lue.',{exact:true}).waitFor();
  assert.deepEqual(patches[1],{path:markPath(b),body:{read:true,expectedRevision:0}});
  assert.equal((await serverReading(b)).revision,1);

  // 3. A delayed conflict from B must not surface on A (nor trigger a reload/retry there) after going back.
  const second=holdNext(b,'conflict');
  await statuses.getByRole('button',{name:'Annuler le marquage lu'}).click();
  await second.reached;
  await page.goBack();
  statuses=await openPanel(a.name);
  await statuses.getByText(/^Marquée comme lue par toi le /u).waitFor();
  second.release();await second.delivered;await settle();
  assert.equal(await page.getByText('Conflit synthétique retardé.').count(),0,'B’s late error never appears on A');
  assert.equal(await statuses.getByRole('alert').count(),0);
  assert.equal(await statuses.getByText('Marquage lu annulé.',{exact:true}).count(),0);
  await statuses.getByText(/^Marquée comme lue par toi le /u).waitFor();
  assert.equal(patches.length,3,'B’s failed toggle is not retried');
  assert.equal((await serverReading(b)).status,'read','the synthetic failure never reached the server');

  // 4. A’s next toggle uses A’s fresh revision.
  await statuses.getByRole('button',{name:'Annuler le marquage lu'}).click();
  await statuses.getByRole('status').getByText('Marquage lu annulé.',{exact:true}).waitFor();
  assert.deepEqual(patches[3],{path:markPath(a),body:{read:false,expectedRevision:3}});
  assert.equal(patches.length,4);
});

test('Chrome scopes a still-mounted LearningEvidence to its identity when a delayed PATCH settles after A → B',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin}=setup;
  const {a,b,id,markPath,serverReading,patches,holdNext,openPanel,settle}=await delayedReadingMarks(setup);
  // The route remounts the whole notion page, so this harness keeps the reusable component itself mounted
  // and only changes its `identity` prop: the guarantee must hold without any help from the parent.
  const out=await mkdtemp(join(tmpdir(),'knowledge-evidence-harness-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  const {build}=await import('vite');
  const {default:react}=await import('@vitejs/plugin-react');
  await build({configFile:false,root:join(here,'..'),logLevel:'silent',plugins:[react()],
    build:{outDir:out,emptyOutDir:true,minify:false,rollupOptions:{input:join(here,'learning-evidence-harness.tsx'),
      output:{entryFileNames:'harness.js',inlineDynamicImports:true}}}});
  const ids=JSON.stringify({a:id(a),b:id(b)});
  await page.route(origin+'/harness**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/harness/harness.js'){await route.fulfill({status:200,contentType:mime('x.js'),body:await readFile(join(out,'harness.js'))});return;}
    await route.fulfill({status:200,contentType:mime('x.html'),body:'<!doctype html><html lang="fr"><body><div id="root"></div>'+
      '<script>window.__evidenceIds='+ids+'</script><script type="module" src="/harness/harness.js"></script></body></html>'});
  });
  const show=async name=>{
    await page.getByRole('button',{name:'Afficher '+name,exact:true}).click();
    return openPanel('Notion '+name);
  };

  // 1. A's success reaches the server but its response is held until B is displayed in the same instance.
  await page.goto(origin+'/harness');
  let statuses=await openPanel('Notion A');
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  const first=holdNext(a,'forward');
  await statuses.getByRole('button',{name:'Marquer comme lu'}).click();
  await first.reached;
  statuses=await show('B');
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  first.release();await first.delivered;await settle();
  await statuses.getByText(/^Pas marquée comme lue\./u).waitFor();
  assert.equal(await statuses.getByText('Notion marquée comme lue.',{exact:true}).count(),0,'A’s notice never appears on B');
  assert.equal(await statuses.getByRole('alert').count(),0);
  const bButton=statuses.getByRole('button',{name:'Marquer comme lu'});
  assert.equal(await bButton.isEnabled(),true,'B is not blocked by A’s pending request');
  assert.equal(await bButton.getAttribute('aria-pressed'),'false','A’s mark never lands on B');
  assert.equal((await serverReading(a)).revision,3,'A’s server-side toggle is kept');
  assert.deepEqual(patches,[{path:markPath(a),body:{read:true,expectedRevision:2}}],'no replay of A’s toggle');

  // 2. B's own toggle uses B's revision, never A's.
  await bButton.click();
  await statuses.getByRole('status').getByText('Notion marquée comme lue.',{exact:true}).waitFor();
  assert.deepEqual(patches[1],{path:markPath(b),body:{read:true,expectedRevision:0}});

  // 3. B's held conflict settles after A is back: no error, notice or conflict reload on A.
  const second=holdNext(b,'conflict');
  await statuses.getByRole('button',{name:'Annuler le marquage lu'}).click();
  await second.reached;
  statuses=await show('A');
  await statuses.getByText(/^Marquée comme lue par toi le /u).waitFor();
  const reads=[];
  page.on('request',req=>{if(req.method()==='GET'&&req.url().endsWith('/learning-evidence'))reads.push(req.url());});
  second.release();await second.delivered;await settle();
  assert.equal(await page.getByText('Conflit synthétique retardé.').count(),0,'B’s late error never appears on A');
  assert.equal(await statuses.getByRole('alert').count(),0);
  assert.equal(await statuses.getByText('Marquage lu annulé.',{exact:true}).count(),0);
  assert.equal(reads.length,0,'B’s conflict does not trigger a reload of A');
  assert.equal(patches.length,3,'B’s failed toggle is not retried');

  // 4. A's next toggle uses A's fresh revision.
  await statuses.getByRole('button',{name:'Annuler le marquage lu'}).click();
  await statuses.getByRole('status').getByText('Marquage lu annulé.',{exact:true}).waitFor();
  assert.deepEqual(patches[3],{path:markPath(a),body:{read:false,expectedRevision:3}});
  assert.equal(patches.length,4);
});

test('Chrome reads only section content with an on-device French voice and stops on navigation',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    const trace=[];
    let current=null;
    const engine=new EventTarget();
    Object.assign(engine,{available:true,paused:false,pending:false,speaking:false,
      getVoices(){return [{lang:'fr-FR',localService:false},...(this.available?[{lang:'fr-CA',localService:true}]:[])];},
      speak(u){current=u;this.speaking=true;trace.push({text:u.text,lang:u.lang,local:u.voice.localService});},
      pause(){this.paused=true;trace.push('pause');},
      resume(){this.paused=false;trace.push('resume');},
      cancel(){this.speaking=false;trace.push('stop');const old=current;current=null;old?.onerror?.();},
      finish(){const old=current;current=null;this.speaking=false;old?.onend?.();},
    });
    Object.defineProperty(window,'speechSynthesis',{value:engine});
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {constructor(text){this.text=text;}}});
    window.audioTest={engine,trace};
  });
  await page.goto(origin+'/domains/'+records.domain.id+'/courses/'+records.optics.course.id);
  await page.getByRole('link',{name:'Commencer',exact:true}).click();
  const audio=page.getByRole('region',{name:'Lecture audio de la section'});
  const listen=audio.getByRole('button',{name:'Écouter cette section'});
  await listen.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.audioTest.trace),[]);
  await page.evaluate(()=>{window.audioTest.engine.available=false;window.audioTest.engine.dispatchEvent(new Event('voiceschanged'));});
  await audio.getByText('Lecture audio indisponible : aucune voix française locale détectée.').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.audioTest.trace),[]);
  await page.evaluate(()=>{window.audioTest.engine.available=true;window.audioTest.engine.dispatchEvent(new Event('voiceschanged'));});
  await listen.click();
  await audio.getByRole('button',{name:'Mettre en pause la lecture audio'}).click();
  await audio.getByRole('button',{name:'Reprendre la lecture audio'}).click();
  await page.evaluate(()=>{for(let i=0;i<30;i++)window.audioTest.engine.finish();});
  await audio.getByText('Lecture audio terminée.').waitFor();
  const trace=await page.evaluate(()=>window.audioTest.trace);
  assert.deepEqual(trace.slice(0,3),[{text:'Lois',lang:'fr-CA',local:true},'pause','resume']);
  const excerpts=trace.filter(x=>typeof x==='object');
  assert(excerpts.some(x=>x.text.includes('L’angle réfléchi est égal à l’angle incident.')));
  assert(excerpts.some(x=>x.text.includes('Faire la mise au point')));
  assert(excerpts.every(x=>x.local&&x.lang==='fr-CA'&&x.text.length<=200));
  await listen.click();
  await audio.getByRole('button',{name:'Arrêter la lecture audio'}).click();
  await listen.click();
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await listen.waitFor();
  await listen.click();
  await page.evaluate(()=>{window.audioTest.engine.available=false;window.audioTest.engine.dispatchEvent(new Event('voiceschanged'));});
  await audio.getByText('Lecture audio indisponible : aucune voix française locale détectée.').waitFor();
  await page.evaluate(()=>{window.audioTest.engine.available=true;window.audioTest.engine.dispatchEvent(new Event('voiceschanged'));});
  await listen.click();
  await page.getByRole('link',{name:'Retour au cours'}).click();
  await page.waitForFunction(()=>window.audioTest.trace.filter(x=>x==='stop').length===4);
});

test('Chrome shows the explicitly declared relation citation in the map, never inferring it from a notion',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  await page.setViewportSize({width:390,height:844});
  const [a,b]=records.optics.notions;
  const base='/domains/'+records.domain.id+'/courses/'+records.optics.course.id+'/sections/'+a.sectionId+'/notions/';
  const sourced=await app.inject({method:'PATCH',url:'/api'+base+b.id,headers:{...localHeaders,'content-type':'application/json'},
    payload:{expectedRevision:b.revision,sources:[{kind:'document',label:'Manuel fictif',locator:'page 8',url:'https://example.test/optique#page=8'}]}});
  assert.equal(sourced.statusCode,200,sourced.body);
  await page.goto(origin+base+a.id+'?tab=liens');
  const links=page.getByRole('region',{name:'Relations directes'});
  await links.getByRole('button',{name:'Ajouter un lien'}).click();
  const form=page.getByRole('form',{name:'Créer un lien entre notions'});
  await form.getByLabel('Notion à relier').selectOption(b.id);
  await form.getByRole('button',{name:'Créer le lien'}).click();
  await links.getByRole('button',{name:'Ouvrir la cartographie'}).click();
  const map=links.getByRole('region',{name:'Cartographie relationnelle'});
  await map.getByRole('button',{name:/Réfraction/}).click();
  await map.getByText('Aucune source déclarée pour ce lien.').waitFor();
  assert.equal(await map.getByRole('link',{name:'Manuel fictif'}).count(),0);
  const sourcePicker=links.getByLabel('Source du lien avec Réfraction');
  await sourcePicker.selectOption({label:'Document : Manuel fictif · page 8 · https://example.test/optique#page=8'});
  await links.getByRole('button',{name:'Enregistrer la source du lien'}).click();
  const sourceLink=map.getByRole('link',{name:'Manuel fictif'});
  await sourceLink.waitFor();
  assert.equal(await sourceLink.getAttribute('href'),'https://example.test/optique#page=8');
  assert.equal(await sourceLink.getAttribute('target'),'_blank');
  await map.getByText('page 8',{exact:false}).waitFor();
  await page.reload();
  await links.getByRole('button',{name:'Ouvrir la cartographie'}).click();
  await map.getByRole('button',{name:/Réfraction/}).click();
  await sourceLink.waitFor();
  await sourcePicker.selectOption('');
  const endpoint='/api'+base+a.id+'/links';
  const [{id,revision}]=(await app.inject({method:'GET',url:endpoint,headers:localHeaders})).json().links;
  const remote=await app.inject({method:'PATCH',url:endpoint+'/'+id,headers:{...localHeaders,'content-type':'application/json'},
    payload:{expectedRevision:revision,note:'Justification ajoutée dans une autre session'}});
  assert.equal(remote.statusCode,200,remote.body);
  const save=links.getByRole('button',{name:'Enregistrer la source du lien'});
  await save.click();
  await links.getByRole('button',{name:'Voir la version enregistrée'}).click();
  await links.getByRole('button',{name:'Garder mes choix sans enregistrer la source'}).click();
  await links.getByText('Choix de source non enregistré.').waitFor();
  await sourceLink.waitFor();
  await save.click();
  await map.getByText('Aucune source déclarée pour ce lien.').waitFor();
  await map.getByText(/Justification ajoutée dans une autre session/).waitFor();
  await sourcePicker.selectOption({label:'Document : Manuel fictif · page 8 · https://example.test/optique#page=8'});
  const removeSource=await app.inject({method:'PATCH',url:'/api'+base+b.id,headers:{...localHeaders,'content-type':'application/json'},
    payload:{expectedRevision:sourced.json().notion.revision,sources:[]}});
  assert.equal(removeSource.statusCode,200,removeSource.body);
  await save.click();
  await links.getByRole('button',{name:'Actualiser les sources de ce lien'}).click();
  await links.getByText('Source choisie indisponible. Choisis une autre référence ou retire la sélection.').waitFor();
  assert.equal(await save.isEnabled(),false);
  await map.getByRole('link',{name:'Ouvrir la notion sélectionnée'}).click();
  await page.waitForURL('**/notions/'+b.id);
});

test('Chrome filters real saved attempts by notion and format from the relation map without recording activity',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup,{course,notions}=records.optics;
  const [a,b,c]=notions;
  const write=async(method,url,payload)=>{
    const res=await app.inject({method,url,headers:{...localHeaders,'content-type':'application/json'},payload});
    assert([200,201].includes(res.statusCode),res.body);
    return res.json();
  };
  const entry='/api/revision/sessions';
  async function attempt(courseId,notionId,formatPreference,fields){
    const {session}=await write('POST',entry,{sessionId:randomUUID(),courseId,notionIds:[notionId],formatPreference});
    const turn=await write('POST',entry+'/'+session.id+'/start',{expectedRevision:session.revision});
    return await write('POST',entry+'/'+session.id+'/attempts',{expectedRevision:turn.session.revision,exerciseId:turn.exercise.id,
      submissionId:randomUUID(),...fields(turn.exercise)});
  }
  await attempt(course.id,a.id,'flashcard',()=>({selfAssessment:'remembered'}));
  await attempt(course.id,c.id,'ordered_steps',exercise=>({orderedStepIds:exercise.steps.map(step=>step.id)}));
  await attempt(records.mechanics.course.id,records.mechanics.notions[0].id,'flashcard',()=>({selfAssessment:'hesitated'}));
  const scope={domainId:records.domain.id,courseId:course.id,sectionId:a.sectionId};
  const base='/domains/'+scope.domainId+'/courses/'+course.id+'/sections/'+a.sectionId+'/notions/';
  for(const notionId of [b.id,c.id]){
    await write('POST','/api'+base+a.id+'/links',{target:{...scope,notionId}});
  }
  const exact=await app.inject({method:'GET',url:'/api'+base+c.id+'/revision-attempts',headers:localHeaders});
  assert.equal(exact.statusCode,200,exact.body);
  const assessment=exact.json();
  assert.equal(assessment.notionId,c.id);assert.equal(assessment.total,1);
  assert.deepEqual(Object.keys(assessment.items[0]).sort(),['attemptId','format','mode','outcome','submittedAt'].sort());
  assert.equal(assessment.items[0].mode,'recorded-order');
  assert.equal((await app.inject({method:'GET',url:'/api'+base+records.mechanics.notions[0].id+'/revision-attempts',headers:localHeaders})).statusCode,404);
  const requests=[];
  page.on('request',req=>{if(req.url().includes('/api/'))requests.push({method:req.method(),url:req.url()});});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+base+a.id+'?tab=liens');
  const relations=page.getByRole('region',{name:'Relations directes'});
  await relations.getByRole('button',{name:'Ouvrir la cartographie'}).click();
  const map=relations.getByRole('region',{name:'Cartographie relationnelle'});
  assert.equal(requests.filter(req=>req.url.endsWith('/revision-attempts')).length,0);
  await map.getByRole('button',{name:'Afficher les exercices associés'}).click();
  const center=map.getByRole('region',{name:'Exercices associés à « Loi de la réflexion »'});
  await center.getByText(/Flashcard · Retenu selon toi/).waitFor();
  assert.equal(await center.getByText(/Hésitation/).count(),0);
  await center.getByLabel('Filtrer les exercices par format').selectOption('ordered_steps');
  await center.getByText('Aucun exercice affiché dans ce format.').waitFor();
  await map.getByRole('button',{name:/Réfraction/}).click();
  await map.getByRole('region',{name:'Exercices associés à « Réfraction »'}).getByText('Aucun exercice enregistré pour cette notion.').waitFor();
  await map.getByRole('button',{name:/Réglage du microscope/}).click();
  const target=map.getByRole('region',{name:'Exercices associés à « Réglage du microscope »'});
  await target.getByText(/Mise en ordre · .*Ordre enregistré dans la notion/).waitFor();
  assert.equal(await target.getByText(/Retenu selon toi/).count(),0);
  assert.deepEqual(requests.filter(req=>req.method!=='GET'),[]);
  await target.getByRole('link',{name:'Ouvrir les révisions de ce cours'}).click();
  await page.waitForURL('**/revision?courseId='+course.id);
  assert.equal(await page.locator('.flashcard, .ordered-exercise, .quiz-exercise').count(),0);
});

test('Chrome shows recorded imports, reading, saved notes, exercises and revisions without leaking note text',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records,dataDir}=setup,{course,notions}=records.optics;
  const domainId=records.domain.id;
  const {sectionId,id}=notions[0];
  const base='/api/domains/'+domainId+'/courses/'+course.id+'/sections/'+sectionId+'/notions/'+id;
  const write=async(method,url,payload)=>{
    const res=await app.inject({method,url,headers:{...localHeaders,'content-type':'application/json'},payload});
    assert([200,201].includes(res.statusCode),res.body);
    return res.json();
  };
  const doc=await (await makeSourceStore(dataDir)).create('journal-fictif.txt','',Buffer.from('Donnée de test'),{kind:'text',title:'Texte importé fictif'});
  await write('PATCH',base+'/reading-mark',{read:true,expectedRevision:0});
  await write('PATCH',base+'/learning-note',{text:'TEXTE DE NOTE NON EXPOSÉ',expectedRevision:0});
  const entry='/api/revision/sessions';
  const {session}=await write('POST',entry,{sessionId:randomUUID(),courseId:course.id,notionIds:[id],formatPreference:'flashcard'});
  const turn=await write('POST',entry+'/'+session.id+'/start',{expectedRevision:session.revision});
  await write('POST',entry+'/'+session.id+'/attempts',{expectedRevision:turn.session.revision,exerciseId:turn.exercise.id,
    submissionId:randomUUID(),selfAssessment:'hesitated'});
  const scope=new URLSearchParams({domainId,courseId:course.id}).toString();
  const api=await app.inject({method:'GET',url:'/api/local-activity?'+scope,headers:localHeaders});
  assert.equal(api.statusCode,200,api.body);
  assert(!api.body.includes('TEXTE DE NOTE NON EXPOSÉ'));
  assert(!api.body.includes('hesitated'));
  assert.deepEqual(new Set(api.json().entries.map(x=>x.kind)),new Set(['reading','note','exercise','revision']));
  assert.equal((await app.inject({method:'GET',url:'/api/local-activity?domainId='+domainId,headers:localHeaders})).statusCode,400);
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname.startsWith('/api/'))writes.push(req.url());});
  await page.setViewportSize({width:390,height:844});
  // E16-US18: the activity history is open in Progrès › Historique.
  await page.goto(origin+'/progres?tab=historique');
  const view=page.getByRole('region',{name:'Mes activités récentes'});
  const imports=view.getByRole('link',{name:'Texte importé fictif'});
  await imports.waitFor();
  assert.equal((await imports.getAttribute('href'))?.split('?')[0],'/sources/'+doc.id);
  const selector=view.getByLabel('Activité à consulter');
  await selector.selectOption(domainId+':'+course.id);
  const recorded=view.getByRole('list',{name:'Activités enregistrées'});
  await recorded.getByText(/Marquage lu déclaré/).waitFor();
  await recorded.getByText(/Dernier enregistrement de la note/).waitFor();
  await recorded.getByText(/Flashcard, rappel déclaré/).waitFor();
  await recorded.getByText(/Séance terminée/).waitFor();
  assert.equal(await recorded.getByText(/TEXTE DE NOTE NON EXPOSÉ/).count(),0);
  await view.getByLabel('Type d’activité').selectOption('note');
  assert.equal(await recorded.getByRole('listitem').count(),1);
  const target=recorded.getByRole('link',{name:'Loi de la réflexion'});
  assert.equal((await target.getAttribute('href'))?.split('?')[0],base.slice(4));
  await selector.selectOption(domainId+':'+records.empty.course.id);
  await view.getByText('Aucune activité à afficher ici.',{exact:false}).waitFor();
  assert.deepEqual(writes,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});


const docxFixture=new URL('../../../tests/fixtures/office.docx',import.meta.url);
const nativeS1Port=Number(process.env.KNOWLEDGE_TEST_S1_PORT??0);
const wordMime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
for(const mode of ['simulated','native'])test('Chrome imports and cites a DOCX with S1 '+mode,{skip:mode==='native'&&!nativeS1Port},async t=>{
  let s1Port=nativeS1Port;
  if(mode==='simulated'){
    const title='Synthetic geometry', passage='triangle ALTITUDE EXERCISE';
    const fullText=title+'\n'+passage;
    const s1=createServer((req,res)=>{
      req.resume();
      req.once('end',()=>{
        if(req.method!=='POST'||req.url!=='/v1/document/prepare'||!req.headers['content-type']?.startsWith('multipart/form-data;')){
          res.writeHead(400,{'connection':'close'}).end();return;
        }
        res.writeHead(200,{'content-type':'application/json','connection':'close'}).end(JSON.stringify({
        sourceKind:'file',fileFormat:'docx',fullText,metadata:{wordCount:5},
        blocks:[
          {blockId:'b0001',kind:'section_title',fullTextRange:{start:0,end:title.length,unit:'character',format:'plain'}},
          {blockId:'b0002',kind:'paragraph',fullTextRange:{start:title.length+1,end:fullText.length,unit:'character',format:'plain'}},
        ],
        processingLimits:[{code:'UNREADABLE_ZONE',message:'Une zone fictive ne peut pas être lue.'}],
        }));
      });
    });
    await new Promise((resolve,reject)=>{s1.once('error',reject);s1.listen(0,'127.0.0.1',resolve);});
    t.after(()=>new Promise(resolve=>s1.close(resolve)));
    s1Port=s1.address().port;
  }
  const setup=await fixture(t,false,s1Port);if(!setup)return;
  const {page,origin,app}=setup;
  await page.setViewportSize({width:390,height:844});
  const fixtureBytes=await readFile(docxFixture);
  await page.goto(origin+'/sources');
  const file=page.getByLabel('Fichier à importer',{exact:true});
  const submit=page.getByRole('button',{name:'Importer le document Word',exact:true});
  await file.setInputFiles({name:'ancien.doc',mimeType:'application/msword',buffer:fixtureBytes});
  await submit.click();
  await page.getByText('Choisis un document Word .doc ou .docx valide.',{exact:false}).waitFor();
  assert.deepEqual((await app.inject({method:'GET',url:'/api/sources',headers:localHeaders})).json().sources,[]);
  await file.setInputFiles({name:'Géométrie fictive.docx',mimeType:wordMime,buffer:fixtureBytes});
  await submit.click();
  await page.getByRole('heading',{name:'Géométrie fictive.docx',exact:true}).waitFor();
  const textBox=page.getByLabel('Contenu du texte extrait',{exact:true});
  await textBox.waitFor();
  assert.match(await textBox.textContent(),/triangle ALTITUDE EXERCISE/);
  const blocks=page.getByRole('region',{name:'Passages et références',exact:true});
  const cited=blocks.getByRole('listitem').filter({hasText:'triangle ALTITUDE EXERCISE'}).first();
  await cited.getByRole('button',{name:'Repérer le passage dans le texte extrait'}).click();
  assert.match(await page.evaluate(()=>getSelection()?.toString()),/triangle ALTITUDE EXERCISE/);
  if(mode==='simulated'){
    await page.getByRole('heading',{name:'Limites de la préparation',exact:true}).waitFor();
  }else{
    assert.match(await blocks.textContent(),/Synthetic geometry/);
    assert.match(await blocks.textContent(),/Side lengths are hypothetical/);
    assert.match(await blocks.textContent(),/Hypothetical base/);
  }
  const original=page.getByRole('link',{name:'Télécharger le document Word original'});
  const originalPath=await original.getAttribute('href');
  assert.match(originalPath,/^\/api\/sources\/[^/]+\/original$/);
  const download=await app.inject({method:'GET',url:originalPath,headers:localHeaders});
  assert.equal(download.statusCode,200);
  assert.equal(download.headers['content-type'],wordMime);
  assert.match(download.headers['content-disposition'],/^attachment;/);
  assert.deepEqual(download.rawPayload,fixtureBytes);
  await page.reload();
  await page.getByRole('heading',{name:'Géométrie fictive.docx',exact:true}).waitFor();
  assert.match(await textBox.textContent(),/triangle ALTITUDE EXERCISE/);
  if(mode==='native'){
    const legacyBytes=await readFile(new URL('../../../tests/fixtures/office.doc',import.meta.url));
    await page.goto(origin+'/sources');
    await page.getByLabel('Fichier à importer',{exact:true}).setInputFiles({name:'Ancien support.doc',mimeType:'application/msword',buffer:legacyBytes});
    await page.getByRole('button',{name:'Importer le document Word',exact:true}).click();
    await page.getByRole('heading',{name:'Ancien support.doc',exact:true}).waitFor();
    assert.match(await page.getByLabel('Contenu du texte extrait',{exact:true}).textContent(),/triangle ALTITUDE EXERCISE/);
    const legacyPath=await page.getByRole('link',{name:'Télécharger le document Word original'}).getAttribute('href');
    const legacyDownload=await app.inject({method:'GET',url:legacyPath,headers:localHeaders});
    assert.equal(legacyDownload.headers['content-type'],'application/msword');
    assert.deepEqual(legacyDownload.rawPayload,legacyBytes);
  }
});

test('Chrome opens an exact versioned source passage from an adopted course plan',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {app,page,origin,quiz,dataDir}=setup;
  await page.setViewportSize({width:390,height:844});
  const data=await makeSourceStore(dataDir);
  const title='Exemple Word synthétique';
  const text='Le coefficient directeur vaut 2.';
  const stored=await data.create('affine.docx','',await readFile(docxFixture),{kind:'docx',title});
  await data.save({...stored,status:'ready',prepared:{fullText:text,
    blocks:[{blockId:'b0001',kind:'paragraph',text,fullTextRange:{start:0,end:text.length,unit:'character',format:'plain'}}]}});
  const course=quiz.course;
  const root='/api/domains/'+course.domainId+'/courses/'+course.id;
  const post=async(path,payload)=>{
    const resp=await app.inject({method:'POST',url:path,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
    assert.equal(resp.statusCode,200,resp.body);return resp.json();
  };
  const proposal=(await post(root+'/plan-proposals/s3-mock',{sourceIds:[stored.id],targetLevel:'beginner'})).proposal;
  assert.equal(proposal.adoption.eligible,true);
  await post(root+'/plan-proposals/s3-mock/apply',{proposalId:proposal.adoption.proposalId,confirm:true});
  await page.goto(origin+'/domains?'+new URLSearchParams({domainId:course.domainId,courseId:course.id}));
  const link=page.getByRole('link',{name:'Ouvrir le passage 1 dans affine.docx',exact:true});
  await link.click();
  const focus=page.locator('#source-block-b0001');
  await assertFocused(page,focus,'the requested source block is focused on arrival');
  assert.match(await focus.textContent(),/Passage cité.*coefficient directeur vaut 2/i);
  const url=page.url();
  await page.reload();
  await assertFocused(page,focus,'the same link is addressable after reload');
  // Replace the prepared generation but keep its reused block ID, as S1 can do.
  const current=await data.get(stored.id);
  const changed='Ce nouveau texte ne doit pas être présenté comme la citation.';
  await data.save({...current,prepared:{fullText:changed,blocks:[{blockId:'b0001',kind:'paragraph',text:changed,
    fullTextRange:{start:0,end:changed.length,unit:'character',format:'plain'}}]}});
  await page.goto(url);
  await page.getByText('Ce passage ne peut plus être vérifié dans la version actuelle.',{exact:false}).waitFor();
  assert.equal(await page.getByText('Passage cité',{exact:true}).count(),0);
  assert.equal(await focus.evaluate(el=>el===document.activeElement),false);
  await page.getByRole('link',{name:'Télécharger le document Word original'}).waitFor();
  await page.getByRole('link',{name:'Retour au cours',exact:true}).click();
  assert.match(page.url(),new RegExp('courseId='+course.id));
});

async function openModelPlanPanel(page,origin,course){
  await page.goto(origin+'/domains?'+new URLSearchParams({domainId:course.domainId,courseId:course.id}));
  // E16-US13: the plan draft is a tool of the workshop « Plan » tab, opened on demand.
  const card=page.locator('.course-workshop');
  await card.getByRole('button',{name:'Préparer un plan depuis des sources'}).click();
  return card.getByRole('region',{name:'Préparer un plan depuis des sources'});
}

test('Chrome opens the exact versioned PDF block and retains the original page link',async t=>{
  const setup=await fixture(t,true,1,true);if(!setup)return;
  const {app,page,origin,quiz,dataDir,modelInputs}=setup;
  const {makePdf}=await import('../../../tests/fixtures/pdf.mjs');
  const store=await makeSourceStore(dataDir);
  const title='trajectoire.pdf';
  const text='Le rayon fictif traverse la surface.';
  const stored=await store.create(title,'',makePdf([['Synthetic trajectory',text]]),{kind:'pdf',title});
  await store.save({...stored,status:'ready',prepared:{fullText:text,
    blocks:[{blockId:'b0001',kind:'paragraph',text,sourceRef:{page:1},
      fullTextRange:{start:0,end:text.length,unit:'character',format:'plain'}}]}});
  const course=quiz.course;
  const plan=await openModelPlanPanel(page,origin,course);
  const model=plan.getByRole('region',{name:'Plan proposé par l’IA'});
  await plan.getByRole('checkbox',{name:new RegExp(title)}).check();
  await plan.getByLabel('Niveau cible de la proposition').selectOption('intermediate');
  await model.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true}).click();
  await model.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'}).click();
  await model.getByRole('heading',{name:'Plan fictif de validation navigateur'}).waitFor();
  const original=model.getByRole('link',{name:title+' · page 1',exact:true}).first();
  assert.match(await original.getAttribute('href'),/#page=1$/);
  const openCitation=async region=>{
    const passage=region.getByRole('link',{name:new RegExp('^'+title.replace(/[.]/g,'\\.')+' · passage \\d+ \\(nouvel onglet\\)$')}).first();
    assert.equal(await passage.getAttribute('target'),'_blank');
    assert.match(await passage.getAttribute('rel'),/noopener/);
    const opened=page.context().waitForEvent('page');
    await passage.click();
    return opened;
  };
  const pageBefore=page.url();
  const modelCitation=await openCitation(model);
  const modelFocus=modelCitation.locator('#source-block-b0001');
  await assertFocused(modelCitation,modelFocus,'the new tab focuses the exact PDF block, not the original page');
  assert.match(await modelFocus.textContent(),/Passage cité.*rayon fictif traverse/);
  const citedUrl=modelCitation.url();
  await modelCitation.reload();
  await assertFocused(modelCitation,modelFocus,'the PDF block link survives a refresh');
  await modelCitation.close();
  assert.equal(page.url(),pageBefore,'the preview remains open in the original tab');
  await model.getByRole('heading',{name:'Plan fictif de validation navigateur'}).waitFor();
  await model.getByRole('button',{name:'Préparer l’ajout de la structure'}).click();
  await model.getByRole('button',{name:'Confirmer l’ajout de la structure'}).waitFor();
  assert.equal(modelInputs.length,1,'navigation never reruns S3');
  const localPlan=await openModelPlanPanel(page,origin,course);
  await localPlan.getByRole('checkbox',{name:new RegExp(title)}).check();
  await localPlan.getByLabel('Niveau cible de la proposition').selectOption('intermediate');
  await localPlan.getByRole('button',{name:'Créer un plan de démonstration',exact:true}).click();
  const localResult=localPlan.getByRole('region',{name:'Plan de démonstration modifiable'});
  assert.match(await localResult.getByRole('link',{name:'· page 1',exact:true}).first().getAttribute('href'),/#page=1$/);
  const draftTitle=localResult.getByLabel('Titre du plan de démonstration');
  await draftTitle.fill('Titre ajusté avant consultation');
  const localCitation=await openCitation(localResult);
  await assertFocused(localCitation,localCitation.locator('#source-block-b0001'),'the local preview also opens the exact block separately');
  await localCitation.close();
  assert.equal(await draftTitle.inputValue(),'Titre ajusté avant consultation');
  assert.equal(modelInputs.length,1,'local preview and citation navigation do not contact the model');
  const focus=page.locator('#source-block-b0001');
  const root='/api/domains/'+course.domainId+'/courses/'+course.id;
  const post=async(path,payload)=>{
    const resp=await app.inject({method:'POST',url:path,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
    assert.equal(resp.statusCode,200,resp.body);return resp.json();
  };
  const proposal=(await post(root+'/plan-proposals/s3-mock',{sourceIds:[stored.id],targetLevel:'beginner'})).proposal;
  await post(root+'/plan-proposals/s3-mock/apply',{proposalId:proposal.adoption.proposalId,confirm:true});
  await page.goto(origin+'/domains?'+new URLSearchParams({domainId:course.domainId,courseId:course.id}));
  await page.getByRole('link',{name:'Ouvrir le passage 1 dans trajectoire.pdf',exact:true}).first().click();
  await assertFocused(page,focus,'the adopted chapter also opens the exact block');
  const changed='Ce nouveau texte ne doit pas être présenté comme la citation.';
  const current=await store.get(stored.id);
  await store.save({...current,prepared:{fullText:changed,blocks:[{...current.prepared.blocks[0],text:changed,
    fullTextRange:{start:0,end:changed.length,unit:'character',format:'plain'}}]}});
  await page.goto(citedUrl);
  await page.getByText('Ce passage ne peut plus être vérifié dans la version actuelle.',{exact:false}).waitFor();
  assert.equal(await page.getByText('Passage cité',{exact:true}).count(),0);
});

test('Chrome keeps S3 model preview hidden by default even if the simulator is available',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {page,origin,quiz,modelInputs}=setup;
  const loaded=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().endsWith('/plan-proposals/s3-model'));
  const panel=await openModelPlanPanel(page,origin,quiz.course);
  assert.equal((await (await loaded).json()).enabled,false);
  await panel.getByRole('button',{name:'Créer un plan de démonstration'}).waitFor();
  assert.equal(await panel.getByRole('region',{name:'Plan proposé par l’IA'}).count(),0);
  assert.equal(modelInputs.length,0);
});

test('Chrome S3 model pilot sends only the reviewed sources with fresh explicit consent',async t=>{
  const setup=await fixture(t,true,1,true);if(!setup)return;
  const {app,page,origin,quiz,dataDir,modelInputs}=setup;
  await page.setViewportSize({width:390,height:844});
  const data=await makeSourceStore(dataDir);
  const title='Source de remplacement fictive',text='Le vent résulte de différences de pression.';
  const stored=await data.create('source.txt','',Buffer.from(text),{kind:'text',title});
  await data.save({...stored,status:'ready',prepared:{fullText:text,
    blocks:[{blockId:'b0001',text,fullTextRange:{start:0,end:text.length,unit:'character',format:'plain'}}]}});
  const course=quiz.course;
  const url='/api/domains/'+course.domainId+'/courses/'+course.id+'/structure';
  const snapshot=async()=> (await app.inject({method:'GET',url,headers:localHeaders})).json();
  const before=await snapshot();
  const writes=[];
  page.on('request',req=>{
    if(req.method()==='POST')writes.push({path:new URL(req.url()).pathname,payload:req.postDataJSON()});
  });
  const panel=await openModelPlanPanel(page,origin,course);
  const pilot=panel.getByRole('region',{name:'Plan proposé par l’IA'});
  const inspect=pilot.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true});
  await inspect.waitFor();
  assert.equal(await inspect.isDisabled(),true);
  const first=panel.getByRole('checkbox',{name:/Manuel fictif : Optique/});
  await first.check();
  await panel.getByLabel('Niveau cible de la proposition').selectOption('beginner');
  await inspect.click();
  const review=pilot.getByRole('heading',{name:'Vérifier les sources avant envoi'});
  const confirm=pilot.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'});
  await assertFocused(page,review,'confirmation draws focus before any outgoing call');
  assert.equal(await pilot.getByText('Manuel fictif : Optique',{exact:true}).count(),1);
  assert.deepEqual(writes,[]);
  await pilot.getByRole('button',{name:'Annuler avant envoi'}).click();
  await assertFocused(page,inspect,'cancel returns focus to the review button');
  assert.equal(modelInputs.length,0);
  await inspect.click();
  const card=page.locator('.course-workshop');
  await card.getByRole('button',{name:'Masquer le brouillon de plan'}).click();
  await card.getByRole('button',{name:'Préparer un plan depuis des sources'}).click();
  await inspect.waitFor();
  assert.equal(await confirm.count(),0,'closing the planner discards confirmation');
  assert.deepEqual(writes,[]);

  await inspect.click();
  await first.uncheck();
  await panel.getByRole('checkbox',{name:new RegExp(title)}).check();
  assert.equal(await confirm.count(),0,'consent cannot transfer to a changed selection');
  assert.deepEqual(writes,[]);
  await inspect.click();
  await assertFocused(page,review,'replacement selection must be reviewed');
  await confirm.click();
  const output=pilot.getByRole('heading',{name:'Plan fictif de validation navigateur'});
  await assertFocused(page,output,'a valid read-only preview is focused after response');
  assert.equal(modelInputs.length,1);
  assert.deepEqual(modelInputs[0].sources.map(item=>item.sourceId),[stored.id]);
  assert.deepEqual(writes,[{path:url.replace('/structure','/plan-proposals/s3-model'),
    payload:{sourceIds:[stored.id],targetLevel:'beginner',authorizeSourceText:true}}]);
  assert.equal(await confirm.count(),0,'a second request needs a new confirmation');
  assert.equal(await pilot.getByRole('button',{name:/Intégrer/}).count(),0);
  assert.match(await pilot.getByRole('link',{name:new RegExp(title)}).getAttribute('href'),/block=b0001/);
  assert.deepEqual(await snapshot(),before);

  await page.route('**/plan-proposals/s3-model',async route=>{
    if(route.request().method()!=='POST')return route.fallback();
    const response=await app.inject({method:'POST',url:new URL(route.request().url()).pathname,
      headers:{...localHeaders,'content-type':'application/json'},payload:route.request().postDataBuffer()});
    const {proposal}=response.json();
    proposal.executionMode='mock';proposal.title='Sortie mal étiquetée';
    await route.fulfill({status:response.statusCode,json:{proposal}});
  },{times:1});
  await inspect.click();
  await confirm.click();
  await pilot.getByRole('alert').filter({hasText:'La réponse reçue ne correspond pas à la demande'}).waitFor();
  assert.equal(await pilot.getByRole('heading',{name:'Sortie mal étiquetée'}).count(),0);
  await output.waitFor();
  assert.deepEqual(await snapshot(),before);
  await first.check();
  const outdated=pilot.getByText('Cet aperçu correspond à une sélection précédente.',{exact:false});
  await outdated.waitFor();
  const exportButton=pilot.getByRole('button',{name:'Télécharger l’aperçu en texte'});
  assert.equal(await exportButton.isDisabled(),true);
  assert.equal(await confirm.count(),0);
  assert.equal(modelInputs.length,2,'changing the selection does not send its texts');
  await inspect.click();
  await assertFocused(page,review,'both selected sources must be reviewed again');
  const reviewRegion=pilot.getByRole('complementary',{name:'Vérifier les sources avant envoi'});
  await reviewRegion.getByText('Manuel fictif : Optique',{exact:true}).waitFor();
  await reviewRegion.getByText(title,{exact:true}).waitFor();
  await confirm.click();
  await outdated.waitFor({state:'hidden'});
  assert.equal(modelInputs.length,3);
  assert.equal(modelInputs[2].sources.length,2);
  assert.deepEqual(new Set(modelInputs[2].sources.map(item=>item.sourceId)),new Set([stored.id,quiz.sourceId]));
  const coverage=pilot.getByRole('region',{name:'Couverture des sources'});
  const cited=coverage.getByRole('listitem').filter({hasText:title});
  await cited.getByText('Citée dans une partie.',{exact:false}).waitFor();
  await coverage.getByRole('listitem').filter({hasText:'Manuel fictif : Optique'}).getByText(/Citée dans/).waitFor();
  await coverage.getByRole('button',{name:'Voir la première citation de '+title}).click();
  const part=pilot.locator('li[id*="part-"]').filter({has:page.getByRole('link',{name:new RegExp(title)})}).first();
  await assertFocused(page,part,'coverage jumps to the first actual citation without another model call');
  const download=page.waitForEvent('download');
  await exportButton.click();
  const file=await download;
  assert.equal(file.suggestedFilename(),'knowledge-apercu-plan.txt');
  const exported=await readFile(await file.path(),'utf8');
  assert.match(exported,/Plan fictif de validation navigateur/);
  assert.match(exported,/Source : Manuel fictif : Optique/);
  assert.match(exported,/Source : Source de remplacement fictive/);
  assert.match(exported,/Couverture des sources :/);
  assert.match(exported,/Source de remplacement fictive : Citée dans une partie\./);
  assert.match(exported,/aucun ajout au cours/);
  assert.equal(modelInputs.length,3,'export sends nothing to the model');
  assert.deepEqual(await snapshot(),before);
  const report=pilot.getByRole('button',{name:'Signaler cet aperçu',exact:true});
  await report.click();
  const reason=pilot.getByLabel('Motif du signalement');
  const submit=pilot.getByRole('button',{name:'Enregistrer le signalement'});
  await assertFocused(page,reason,'opening the report focuses the mandatory reason');
  assert.equal(await submit.isDisabled(),true);
  await reason.selectOption('other');
  assert.equal(await submit.isDisabled(),true);
  await pilot.getByRole('button',{name:'Annuler le signalement'}).click();
  assert.equal(writes.filter(w=>w.path.endsWith('/report')).length,0);
  await report.click();
  await reason.selectOption('inaccurate');
  await pilot.getByLabel('Commentaire (facultatif)').fill('Motif fictif de validation.');
  const reporting=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/s3-model/report'));
  await submit.click();
  const saved=await reporting;
  assert.equal(saved.status(),201,await saved.text());
  const receipt=(await saved.json()).reportId;
  await pilot.getByText('Signalement enregistré dans Knowledge.',{exact:true}).waitFor();
  const storedReport=JSON.parse(await readFile(join(dataDir,'model-preview-reports',receipt+'.json'),'utf8'));
  assert.equal(storedReport.content.title,'Plan fictif de validation navigateur');
  assert.equal(storedReport.reason,'inaccurate');
  assert.equal(writes.filter(w=>w.path.endsWith('/report')).length,1);
  assert.equal(modelInputs.length,3,'reporting does not contact the model');
  assert.deepEqual(await snapshot(),before);
  await page.reload();
  await page.locator('.course-workshop').getByRole('button',{name:'Préparer un plan depuis des sources'}).click();
  await pilot.getByRole('heading',{name:'Plan proposé par l’IA'}).waitFor();
  assert.equal(await output.count(),0,'a reload does not retain the preview');
  assert.equal(await confirm.count(),0);
});

test('Chrome can exclude unsourced generated chapters without losing the sourced structure',async t=>{
  const setup=await fixture(t,true,1,true);if(!setup)return;
  const {app,page,origin,quiz,modelOptions,modelInputs}=setup;
  modelOptions.generatedChapter=true;
  const course=quiz.course,root='/api/domains/'+course.domainId+'/courses/'+course.id;
  const reading=async()=> (await app.inject({method:'GET',url:root+'/structure',headers:localHeaders})).json();
  const baseline=await reading(),writes=[];
  page.on('request',req=>{
    if(req.method()==='POST'&&new URL(req.url()).pathname.endsWith('/s3-model/apply'))writes.push(req.postDataJSON());
  });
  const panel=await openModelPlanPanel(page,origin,course);
  const model=panel.getByRole('region',{name:'Plan proposé par l’IA'});
  await panel.getByRole('checkbox',{name:/Manuel fictif : Optique/}).check();
  await panel.getByLabel('Niveau cible de la proposition').selectOption('beginner');
  const generate=async()=>{
    await model.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true}).click();
    const waiting=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/s3-model'));
    await model.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'}).click();
    const got=await waiting;
    assert.equal(got.status(),200,await got.text());
    return (await got.json()).proposal.structureApplication.proposalId;
  };
  const prepare=model.getByRole('button',{name:'Préparer l’ajout de la structure'});
  const confirm=model.getByRole('button',{name:'Confirmer l’ajout de la structure'});
  const exclude=model.getByRole('checkbox',{name:'Exclure les chapitres sans référence source'});
  const tree=model.getByRole('list',{name:'Plan exact à ajouter'});
  modelOptions.generatedOnly=true;
  const noSources=await generate();
  await prepare.click();
  await exclude.check();
  await model.getByText('Il ne reste aucun chapitre à ajouter.',{exact:true}).waitFor();
  assert.equal(await confirm.isDisabled(),true);
  assert.deepEqual(writes,[]);
  const direct=await app.inject({method:'POST',url:root+'/plan-proposals/s3-model/apply',
    headers:{...localHeaders,'content-type':'application/json'},
    payload:{proposalId:noSources,confirm:true,omitUnsourcedChapters:true}});
  assert.equal(direct.statusCode,422,direct.body);
  assert.equal(direct.json().error.code,'S3_PLAN_NO_SOURCED_CHAPTERS');
  assert.deepEqual(await reading(),baseline);
  await model.getByRole('button',{name:'Annuler l’ajout de la structure'}).click();
  modelOptions.generatedOnly=false;
  await generate();
  await prepare.click();
  assert.equal(await exclude.isChecked(),false,'cancelling never carries an exclusion to a new proposal');
  await tree.getByText('Chapitre : Transition fictive générée',{exact:true}).waitFor();
  await exclude.check();
  assert.equal(await tree.getByText('Chapitre : Transition fictive générée',{exact:true}).count(),0);
  assert.deepEqual(writes,[]);
  assert.deepEqual(await reading(),baseline);
  const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/s3-model/apply'));
  await confirm.click();
  const result=await submitted;
  assert.equal(result.status(),200,await result.text());
  await model.getByRole('status').filter({hasText:'Structure ajoutée au cours'}).waitFor();
  assert.equal(writes.length,1);
  assert.equal(writes[0].omitUnsourcedChapters,true);
  assert.equal(modelInputs.length,2,'filter and apply never call the model');
  const {nodes}=await reading(),old=new Set(baseline.nodes.map(node=>node.id));
  const added=nodes.filter(node=>!old.has(node.id));
  assert.equal(added.filter(node=>node.kind==='chapter').length,1);
  assert(added.some(node=>node.kind==='section'&&node.origin.refs.some(ref=>ref.sourceId===quiz.sourceId&&ref.blockId==='b0001')));
  assert(!added.some(node=>node.name==='Transition fictive générée'));
});

test('Chrome adds the model plan structure only on confirmation and keeps exact citations',async t=>{
  const setup=await fixture(t,true,1,true);if(!setup)return;
  const {app,page,origin,quiz,dataDir,modelInputs,modelOptions}=setup;
  modelOptions.notions=true;
  modelOptions.generatedChapter=true;
  const course=quiz.course;
  const url='/api/domains/'+course.domainId+'/courses/'+course.id+'/structure';
  const snapshot=async()=> (await app.inject({method:'GET',url,headers:localHeaders})).json();
  const before=await snapshot(),applyRequests=[];
  page.on('request',req=>{
    if(req.method()==='POST'&&new URL(req.url()).pathname.endsWith('/s3-model/apply'))applyRequests.push(req.postDataJSON());
  });
  const panel=await openModelPlanPanel(page,origin,course);
  const pilot=panel.getByRole('region',{name:'Plan proposé par l’IA'});
  await panel.getByRole('checkbox',{name:/Manuel fictif : Optique/}).check();
  const level=panel.getByLabel('Niveau cible de la proposition');
  const generate=async()=>{
    await pilot.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true}).click();
    await pilot.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'}).click();
  };
  await level.selectOption('beginner');
  await generate();
  const prepare=pilot.getByRole('button',{name:'Préparer l’ajout de la structure'});
  const confirm=pilot.getByRole('button',{name:'Confirmer l’ajout de la structure'});
  await prepare.click();
  await assertFocused(page,pilot.getByRole('heading',{name:'Vérifier la structure à ajouter'}),'move focus to explicit confirmation');
  assert.equal(applyRequests.length,0);
  assert.deepEqual(await snapshot(),before);
  await level.selectOption('intermediate');
  assert.equal(await confirm.count(),0,'a changed selection cannot apply a previous preview');
  await generate();
  await prepare.click();
  await pilot.getByRole('button',{name:'Annuler l’ajout de la structure'}).click();
  assert.equal(applyRequests.length,0);
  await prepare.click();
  const exactTree=pilot.getByRole('list',{name:'Plan exact à ajouter'});
  await exactTree.waitFor();
  const generated=exactTree.getByRole('listitem').filter({has:page.getByText('Chapitre : Transition fictive générée',{exact:true})}).last();
  await generated.getByText('Sans référence source',{exact:false}).waitFor();
  const outline=await exactTree.locator(':scope > li').evaluateAll(modules=>modules.map(module=>({
    label:module.querySelector(':scope > strong')?.textContent,
    chapters:[...module.querySelectorAll(':scope > ol > li')].map(chapter=>({
      label:chapter.querySelector(':scope > span')?.textContent,
      sections:[...chapter.querySelectorAll(':scope > ol > li')].map(section=>section.textContent),
    })),
  })));
  assert.equal(applyRequests.length,0);
  assert.deepEqual(await snapshot(),before,'reading the exact tree does not create sections');
  await confirm.click();
  await pilot.getByRole('status').filter({hasText:'Structure ajoutée au cours'}).waitFor();
  assert.equal(applyRequests.length,1);
  assert.deepEqual(Object.keys(applyRequests[0]).sort(),['confirm','proposalId']);
  assert.equal(applyRequests[0].confirm,true);
  assert.equal(modelInputs.length,2,'confirmation does not contact the model');
  const {nodes}=await snapshot();
  const added=nodes.filter(node=>!before.nodes.some(previous=>previous.id===node.id));
  assert.deepEqual(outline,added.filter(node=>node.kind==='module').map(module=>({
    label:'Module : '+module.name,
    chapters:added.filter(chapter=>chapter.kind==='chapter'&&chapter.parentId===module.id).map(chapter=>({
      label:'Chapitre : '+chapter.name,
      sections:added.filter(section=>section.kind==='section'&&section.parentId===chapter.id).map(section=>'Section : '+section.name),
    })),
  })),'the approved tree contains exactly the persisted hierarchy and titles');
  const section=added.find(node=>node.kind==='section');
  assert(section,'only a real source heading creates a section');
  const openNew=pilot.getByRole('link',{name:'Ouvrir la première section ajoutée (nouvel onglet)'});
  await openNew.waitFor();
  assert.equal(await openNew.getAttribute('target'),'_blank');
  const sectionUrl=new URL(await openNew.getAttribute('href'),origin);
  assert.equal(sectionUrl.searchParams.get('sectionId'),section.id);
  assert.equal(sectionUrl.pathname,`/domains/${course.domainId}/courses/${course.id}`);
  assert.equal(section.origin.disclosure,'Plan proposé par IA (S3)');
  assert.deepEqual(section.origin.refs.map(ref=>[ref.sourceId,ref.blockId]),[[quiz.sourceId,'b0001']]);
  const notions=await app.inject({method:'GET',url:url.replace('/structure','/sections/'+section.id+'/notions'),headers:localHeaders});
  assert.equal(notions.statusCode,200,notions.body);
  assert.deepEqual(notions.json().notions,[]);
  assert.equal(await confirm.count(),0,'the consumed proposal cannot be submitted again');

  await pilot.getByRole('button',{name:'Préparer l’ajout de « Gradient de pression fictif »'}).click();
  const notionForm=pilot.getByRole('complementary',{name:'Préparer l’ajout de « Gradient de pression fictif »'});
  const destination=notionForm.getByLabel('Section de destination');
  await notionForm.getByText('Section issue du plan proposée', {exact:false}).waitFor();
  assert.equal(await destination.inputValue(),section.id,'the exact section created from the matching plan block is proposed');
  const beforeConfirmation=await app.inject({method:'GET',url:url.replace('/structure','/sections/'+section.id+'/notions'),headers:localHeaders});
  assert.deepEqual(beforeConfirmation.json().notions,[],'the proposed destination does not add a notion');
  await destination.selectOption('');
  assert(await notionForm.getByRole('button',{name:'Confirmer l’ajout de cette notion'}).isDisabled(),'the learner may clear the suggested section');
  await destination.selectOption(section.id);
  await notionForm.getByRole('button',{name:'Confirmer l’ajout de cette notion'}).click();
  await notionForm.getByRole('link',{name:'Ouvrir la notion'}).waitFor();
  const afterNotion=await app.inject({method:'GET',url:url.replace('/structure','/sections/'+section.id+'/notions'),headers:localHeaders});
  assert.equal(afterNotion.statusCode,200,afterNotion.body);
  const addedNotions=afterNotion.json().notions;
  assert.equal(addedNotions.length,1);
  assert.equal(addedNotions[0].name,'Gradient de pression fictif');
  assert.deepEqual(addedNotions[0].planOrigin.refs,section.origin.refs.map(({sourceId,blockId,preparedVersion})=>({sourceId,blockId,preparedVersion})));
  assert.equal(modelInputs.length,2,'adding the notion does not regenerate the preview');
  const notion=addedNotions[0],[ref]=notion.planOrigin.refs;
  const sourceReference={domainId:course.domainId,courseId:course.id,...ref};
  assert.equal(new URL(await openNew.getAttribute('href'),origin).href,sectionUrl.href,'adopting a notion keeps the preview and the section link');
  await page.goto(sectionUrl.href);
  await assertFocused(page,page.locator('#reader-section'),'explicit direct link focuses the section from the model plan');
  assert.equal(await page.locator('#reader-section').textContent(),section.name);
  await page.getByText(/^Sources de la section/).click();
  const addedCitation=page.getByRole('list',{name:'Passages sources de la section'}).getByRole('link').first();
  const addedCitationUrl=new URL(await addedCitation.getAttribute('href'),origin);
  assert.equal(addedCitationUrl.pathname,'/sources/'+quiz.sourceId);
  assert.equal(addedCitationUrl.searchParams.get('block'),'b0001');
  await page.getByRole('link',{name:'Ouvrir la fiche « Gradient de pression fictif »'}).click();
  const notionRevision=page.getByRole('link',{name:'Réviser cette notion'});
  await notionRevision.waitFor();
  const revisionUrl=new URL(await notionRevision.getAttribute('href'),origin);
  assert.equal(revisionUrl.searchParams.get('courseId'),course.id);
  assert.equal(revisionUrl.searchParams.get('notionId'),notion.id);
  const preparationWrites=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision'))preparationWrites.push(req.url());});
  await notionRevision.click();
  const selectedNotion=page.getByRole('group',{name:'Notions disponibles'}).getByRole('checkbox',{name:/Gradient de pression fictif/});
  await selectedNotion.waitFor();
  assert.equal(await selectedNotion.isChecked(),true);
  assert.equal(await page.getByRole('button',{name:'Démarrer',exact:true}).count(),0);
  assert.deepEqual(preparationWrites,[]);
  await page.goto(origin+'/revision?courseId='+course.id+'&notionId=ffffffff-ffff-4fff-8fff-ffffffffffff');
  await page.getByText('Cette notion n’est pas disponible pour la révision de ce cours.',{exact:false}).waitFor();
  assert.equal(await selectedNotion.isChecked(),false,'an unknown notion cannot preselect a different notion');
  await page.goto(revisionUrl.href);
  await selectedNotion.waitFor();
  assert.equal(await selectedNotion.isChecked(),true);
  assert.deepEqual(preparationWrites,[]);
  await page.getByRole('radio',{name:/Question ouverte/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const turn=await (await started).json();
  assert.equal(turn.exercise.kind,'open_question');
  assert.equal(turn.exercise.notionId,notion.id);
  assert(!JSON.stringify(turn).includes(ref.preparedVersion));
  assert.equal(await page.getByRole('link',{name:'Ouvrir le passage source'}).count(),0);
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  const resumed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/resume'));
  await page.getByRole('button',{name:/Reprendre la session/}).click();
  const current=await (await resumed).json();
  assert.deepEqual(current.exercise,turn.exercise);
  const sent=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await page.getByLabel('Ta réponse').fill('Je décris le gradient avec mes propres mots.');
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const submitted=await sent;
  const outcome=await submitted.json();
  assert.equal(submitted.status(),200,JSON.stringify(outcome));
  assert.deepEqual(outcome.openQuestionFeedback.sourceReference,sourceReference);
  assert.notEqual(outcome.openQuestionFeedback.support,notion.definition);
  assert.equal(outcome.attempt.outcome,'submitted');
  assert.equal(Object.hasOwn(outcome.attempt,'correct'),false);
  const sourceLink=page.getByRole('link',{name:'Ouvrir le passage source'});await sourceLink.waitFor();
  const href=new URL(await sourceLink.getAttribute('href'),origin);
  assert.equal(href.pathname,'/sources/'+ref.sourceId);
  assert.equal(href.searchParams.get('block'),ref.blockId);
  assert.equal(href.searchParams.get('version'),ref.preparedVersion);
  assert.equal(href.searchParams.get('courseId'),course.id);
  const replay=await app.inject({method:'POST',url:new URL(submitted.url()).pathname,
    headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(submitted.request().postDataJSON())});
  assert.equal(replay.statusCode,200,replay.body);
  assert.equal(replay.json().replayed,true);
  assert.deepEqual(replay.json().openQuestionFeedback.sourceReference,sourceReference);
  const priorWrites=preparationWrites.length;
  await page.getByRole('button',{name:'Voir le bilan',exact:true}).click();
  const next=page.getByRole('region',{name:'Après la question ouverte'});
  await next.getByText('elle ne fixe pas de prochaine date.',{exact:false}).waitFor();
  const nextSource=next.getByRole('link',{name:'Relire le passage source de cette question'});
  assert.equal(new URL(await nextSource.getAttribute('href'),origin).href,href.href);
  assert.equal(preparationWrites.length,priorWrites,'showing the follow-up does not write');
  await next.getByRole('button',{name:'Préparer un nouveau rappel de cette notion'}).click();
  assert.equal(await selectedNotion.isChecked(),true);
  assert.equal(await page.getByRole('button',{name:'Démarrer',exact:true}).count(),1);
  assert.equal(preparationWrites.length,priorWrites,'the next recap does not write or start a question');
  await page.goto(origin+'/revision?tab=historique');
  const past=page.locator('.revision-session').filter({hasText:'Gradient de pression fictif'});
  await past.getByText('Voir les réponses enregistrées',{exact:true}).click();
  const originalPassage=past.getByRole('link',{name:'Relire le passage cité dans cet exercice'});
  await originalPassage.waitFor();
  assert.equal(new URL(await originalPassage.getAttribute('href'),origin).href,href.href);
  const history=await app.inject({method:'GET',url:'/api/revision/sessions/'+turn.session.id+'/history',headers:localHeaders});
  assert.equal(history.statusCode,200,history.body);
  assert.deepEqual(history.json().entries[0].sourceReference,sourceReference);
  assert(!history.body.includes('Je décris le gradient'),'the history returns no answer text');
  assert(!history.body.includes(outcome.openQuestionFeedback.support),'the history returns no excerpt');
  assert.equal(preparationWrites.length,priorWrites,'reading history does not write');
  await originalPassage.click();
  const passage=page.locator('#source-block-'+ref.blockId);
  await assertFocused(page,passage,'opens and focuses the exact cited block');
  assert.match(await passage.textContent(),/La lumière change de direction/u);
  const sources=await makeSourceStore(dataDir);
  const old=await sources.get(ref.sourceId);
  const text='Ce nouveau passage n’a jamais été cité dans la notion.';
  await sources.save({...old,prepared:{fullText:text,blocks:[{blockId:ref.blockId,text,kind:'paragraph',
    fullTextRange:{start:0,end:text.length,unit:'character',format:'plain'}}]}});
  const stale=await app.inject({method:'POST',url:'/api/revision/sessions',
    headers:{...localHeaders,'content-type':'application/json'},
    payload:JSON.stringify({courseId:course.id,notionIds:[notion.id],formatPreference:'open_question'})});
  assert.equal(stale.statusCode,422,stale.body);
  assert(!stale.body.includes(text),'a different generation is never substituted');
});

test('Chrome requires an explicit cited passage for a question with several references',async t=>{
  const setup=await fixture(t,true,1,false,false,true);if(!setup)return;
  const {app,page,origin,quiz,dataDir}=setup;
  const {course,sourceId}=quiz;
  const sectionId=quiz.notion.sectionId;
  const sources=await makeSourceStore(dataDir);
  const stored=await sources.preparedSnapshot(sourceId);
  assert(stored?.preparedVersion);
  const refs=stored.prepared.blocks.map(({blockId})=>({sourceId,blockId,preparedVersion:stored.preparedVersion}));
  assert.deepEqual(refs.map(ref=>ref.blockId),['b0001','b0002']);
  const notionStore=await makeNotionStore(dataDir,async (d,c,s)=>{
    assert.deepEqual([d,c,s],[course.domainId,course.id,sectionId]);
  });
  const {notion}=await notionStore.createFromModelPlan(course.domainId,course.id,sectionId,
    {name:'Optique à deux passages',definition:'Définition enregistrée, sans substitution au passage.'},
    {kind:'s3-model-plan',adoptionKey:'e'.repeat(64),refs},async()=>{});
  const send=(payload)=>app.inject({method:'POST',url:'/api/revision/sessions',
    headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
  const base={courseId:course.id,notionIds:[notion.id],formatPreference:'open_question'};
  assert.equal((await send({...base,openQuestionPick:{sourceId,blockId:'b9999'}})).statusCode,422);
  await page.goto(origin+'/revision?courseId='+course.id);
  await page.getByRole('checkbox',{name:/Optique à deux passages/}).check();
  await page.getByRole('radio',{name:/Question ouverte/}).check();
  await openRevisionOptions(page);
  const pick=page.getByRole('group',{name:'Passage à utiliser pour la question ouverte'});
  assert.equal(await pick.getByRole('radio',{name:'Choix automatique'}).isChecked(),true);
  assert.equal(await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).isDisabled(),false);
  assert.equal(await pick.getByText(stored.prepared.blocks[1].text,{exact:true}).count(),0);
  await pick.getByRole('radio',{name:/Passage 2/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByText(/Passage choisi/).waitFor();
  const preparing=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/api/revision/sessions'));
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const request=(await preparing).postDataJSON();
  const turn=await (await started).json();
  assert.deepEqual(request.openQuestionPick,{sourceId,blockId:'b0002'});
  assert(!JSON.stringify(turn).includes(stored.prepared.blocks[1].text));
  const same=await send(request);
  assert.equal(same.statusCode,201,same.body);
  assert.equal(same.json().session.id,turn.session.id);
  assert.equal((await send({...base,sessionId:request.sessionId})).statusCode,409);
  assert.equal((await send({...request,openQuestionPick:{sourceId,blockId:'b0001'}})).statusCode,409);
  await page.getByLabel('Ta réponse').fill('J’explique le phénomène avec mes mots.');
  const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const result=await (await submitted).json();
  assert.deepEqual(result.openQuestionFeedback.sourceReference,{...refs[1],domainId:course.domainId,courseId:course.id});
  assert.equal(result.openQuestionFeedback.support,stored.prepared.blocks[1].text);
  const link=page.getByRole('link',{name:'Ouvrir le passage source'});
  await link.waitFor();
  assert.equal(new URL(await link.getAttribute('href'),origin).searchParams.get('block'),'b0002');
});

test('Chrome S3 model pilot shows source-bound notions and links as read-only suggestions, exported and reported',async t=>{
  const setup=await fixture(t,true,1,true);if(!setup)return;
  const {app,page,origin,quiz,dataDir,modelInputs,modelOptions}=setup;
  modelOptions.notions=true;
  modelOptions.links=true;
  modelOptions.tags=true;
  const course=quiz.course;
  const tagInventory=async()=> (await app.inject({method:'GET',url:'/api/tags',headers:localHeaders})).json().tags;
  for(const body of [
    {label:'Pression',description:'Mesure dans un fluide fictif.',scope:{kind:'course',domainId:course.domainId,courseId:course.id}},
    {label:'Pression',description:'Contexte homonyme de groupe fictif.',scope:{kind:'global'}},
  ]){
    const tag=await app.inject({method:'POST',url:'/api/tags',headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(body)});
    assert.equal(tag.statusCode,201,tag.body);
  }
  const tagsBefore=await tagInventory();
  const structure='/api/domains/'+course.domainId+'/courses/'+course.id+'/structure';
  const snapshot=async()=> (await app.inject({method:'GET',url:structure,headers:localHeaders})).json();
  const before=await snapshot();
  const panel=await openModelPlanPanel(page,origin,course);
  const pilot=panel.getByRole('region',{name:'Plan proposé par l’IA'});
  await panel.getByRole('checkbox',{name:/Manuel fictif : Optique/}).check();
  await panel.getByLabel('Niveau cible de la proposition').selectOption('beginner');
  await pilot.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true}).click();
  await pilot.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'}).click();
  await pilot.getByRole('heading',{name:'Plan fictif de validation navigateur'}).waitFor();
  assert.equal(modelInputs.length,1);

  const notions=pilot.getByRole('region',{name:'Notions suggérées'});
  await notions.waitFor();
  await notions.getByText('Elles ne sont pas ajoutées automatiquement.',{exact:false}).waitFor();
  await notions.getByText('Gradient de pression fictif',{exact:true}).waitFor();
  await notions.getByText('Définition fictive tirée du passage cité.',{exact:false}).waitFor();
  const cited=notions.getByRole('list',{name:'Passages cités pour la notion Gradient de pression fictif'});
  assert.match(await cited.getByRole('link',{name:/Manuel fictif : Optique/}).getAttribute('href'),/block=b0001/);
  assert.equal(await pilot.getByRole('button',{name:/Intégrer|Adopter/}).count(),0,'no adoption action is offered');
  const tags=pilot.getByRole('region',{name:'Tags suggérés pour ce cours'});
  await tags.getByText('Un tag a le même libellé et le même contexte écrits.').waitFor();
  await tags.getByText(/Contexte homonyme de groupe fictif/).waitFor();
  const prepareReuse=tags.getByRole('button',{name:'Préparer la réutilisation'});
  const prepareCreate=tags.getByRole('button',{name:'Préparer un nouveau tag du cours'});
  const confirmTag=tags.getByRole('button',{name:'Confirmer l’association du tag'});
  assert.equal(await confirmTag.count(),0);
  await prepareReuse.click();
  await tags.getByRole('button',{name:'Annuler le tag'}).click();
  assert.deepEqual(await tagInventory(),tagsBefore);
  const links=pilot.getByRole('region',{name:'Liens simples suggérés'});
  await links.getByText('Gradient de pression fictif ↔ Différence de pression fictive',{exact:true}).waitFor();
  const prepareLink=links.getByRole('button',{name:'Préparer le lien'});
  const confirmLink=links.getByRole('button',{name:'Confirmer l’ajout de ce lien'});
  assert.equal(await confirmLink.count(),0);
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/s3-model/notion-links'))writes.push(req.postDataJSON());});
  await prepareLink.click();
  await links.getByRole('button',{name:'Annuler le lien'}).click();
  assert.equal(writes.length,0);
  await prepareLink.click();
  await confirmLink.click();
  await links.getByRole('alert').filter({hasText:'Ajoute d’abord les deux notions à ce cours.'}).waitFor();
  assert.deepEqual(await snapshot(),before,'showing notions and links writes nothing to the course');

  const download=page.waitForEvent('download');
  await pilot.getByRole('button',{name:'Télécharger l’aperçu en texte'}).click();
  const exported=await readFile(await (await download).path(),'utf8');
  assert.match(exported,/Notions suggérées dans l’aperçu initial/);
  assert.match(exported,/- Gradient de pression fictif : Définition fictive tirée du passage cité\./);
  assert.match(exported,/Passage cité : Manuel fictif : Optique/);

  assert.match(exported,/Gradient de pression fictif ↔ Différence de pression fictive/);
  assert.match(exported,/Pression · Gradient de pression fictif : Mesure dans un fluide fictif/);
  assert.doesNotMatch(exported,/Contexte homonyme de groupe fictif/);
  await pilot.getByRole('button',{name:'Signaler cet aperçu',exact:true}).click();
  await pilot.getByLabel('Motif du signalement').selectOption('inaccurate');
  const reporting=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/s3-model/report'));
  await pilot.getByRole('button',{name:'Enregistrer le signalement'}).click();
  const saved=await reporting;
  assert.equal(saved.status(),201,await saved.text());
  const report=await readFile(join(dataDir,'model-preview-reports',(await saved.json()).reportId+'.json'),'utf8');
  const parsed=JSON.parse(report);
  assert.deepEqual(parsed.content.modules.flatMap(module=>module.items).flatMap(item=>item.suggestedNotions??[]),
    [{label:'Gradient de pression fictif',definition:'Définition fictive tirée du passage cité.'},{label:'Différence de pression fictive'}]);
  assert.deepEqual(parsed.content.linkLabels,[{from:'Gradient de pression fictif',to:'Différence de pression fictive'}]);
  assert.deepEqual(parsed.content.tagLabels,[{notion:'Gradient de pression fictif',label:'Pression',context:'Mesure dans un fluide fictif.'},
    {notion:'Gradient de pression fictif',label:'Optique graphique',context:'Propagation de la lumière fictive.'}]);
  assert.doesNotMatch(report,/Contexte homonyme de groupe fictif/);
  assert.deepEqual(await tagInventory(),tagsBefore);
  assert(!report.includes('b0001')&&!report.includes('notion-fictive-1')&&!report.includes('La lumière'),
    'the report stores no notion references, ids or source text');
  assert.equal(modelInputs.length,1,'export and report do not contact the model');
  assert.deepEqual(await snapshot(),before);

  const notionRows=async()=> (await app.inject({method:'GET',url:quiz.notionEndpoint,headers:localHeaders})).json().notions;
  const previous=await notionRows();
  const prepare=notions.getByRole('button',{name:'Préparer l’ajout de « Gradient de pression fictif »'});
  await prepare.click();
  const adoption=notions.getByRole('complementary',{name:'Préparer l’ajout de « Gradient de pression fictif »'});
  const confirm=adoption.getByRole('button',{name:'Confirmer l’ajout de cette notion'});
  assert.equal(await confirm.isDisabled(),true);
  await adoption.getByLabel('Section de destination').selectOption(quiz.notion.sectionId);
  assert.deepEqual(await notionRows(),previous,'selecting a destination alone writes nothing');
  const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/notions/from-s3-model'));
  await confirm.click();
  const adoptionResult=await response;
  assert.equal(adoptionResult.status(),201,await adoptionResult.text());
  const open=adoption.getByRole('link',{name:'Ouvrir la notion'});
  await open.waitFor();
  const adopted=(await notionRows()).find(item=>item.name==='Gradient de pression fictif');
  assert(adopted?.planOrigin?.refs.some(ref=>ref.sourceId===quiz.sourceId&&ref.blockId==='b0001'));
  assert.match(await open.getAttribute('href'),new RegExp(adopted.id));
  assert.equal((await notionRows()).length,previous.length+1);
  assert.equal(modelInputs.length,1,'confirming a notion never invokes the model');
  assert.deepEqual(await snapshot(),before,'one notion does not modify the structure');
  await adoption.getByRole('button',{name:'Fermer le résultat'}).click();
  const reopen=notions.getByRole('link',{name:'Ouvrir « Gradient de pression fictif »'});
  await reopen.waitFor();
  assert.match(await reopen.getAttribute('href'),new RegExp(adopted.id));
  assert.equal(await prepare.count(),0,'confirmed notion is no longer offered for another write');
  assert.equal((await notionRows()).length,previous.length+1);

  const tagRows=async()=> {
    const params=new URLSearchParams({domainId:course.domainId,courseId:course.id,sectionId:quiz.notion.sectionId});
    const result=await app.inject({method:'GET',url:'/api/tag-associations/notion/'+adopted.id+'?'+params,headers:localHeaders});
    assert.equal(result.statusCode,200,result.body);
    return result.json().tags;
  };
  assert.deepEqual(await tagRows(),[]);
  await prepareReuse.click();
  assert.deepEqual(await tagRows(),[]);
  await confirmTag.click();
  await tags.getByRole('status').filter({hasText:'Tag associé à la notion'}).first().waitFor();
  const exact=tagsBefore.find(tag=>tag.scope.kind==='course');
  assert.equal((await tagRows())[0].id,exact.id);
  assert.deepEqual(await tagInventory(),tagsBefore);
  await prepareCreate.click();
  await confirmTag.click();
  await tags.getByRole('status').filter({hasText:'Tag associé à la notion'}).nth(1).waitFor();
  const createdTag=(await tagRows()).find(tag=>tag.label==='Optique graphique');
  assert.deepEqual(createdTag.scope,{kind:'course',domainId:course.domainId,courseId:course.id});
  assert.equal((await tagInventory()).length,tagsBefore.length+1);
  assert.equal(modelInputs.length,1,'confirming tags never invokes the model');

  const relationRows=async()=> (await app.inject({method:'GET',url:quiz.notionEndpoint+'/'+adopted.id+'/links',headers:localHeaders})).json().links;
  assert.deepEqual(await relationRows(),[]);
  const prepareSecond=notions.getByRole('button',{name:'Préparer l’ajout de « Différence de pression fictive »'});
  await prepareSecond.click();
  const second=notions.getByRole('complementary',{name:'Préparer l’ajout de « Différence de pression fictive »'});
  await second.getByLabel('Section de destination').selectOption(quiz.notion.sectionId);
  await second.getByRole('button',{name:'Confirmer l’ajout de cette notion'}).click();
  await second.getByRole('link',{name:'Ouvrir la notion'}).waitFor();
  const counterpart=(await notionRows()).find(item=>item.name==='Différence de pression fictive');
  assert(counterpart);
  await second.getByRole('button',{name:'Fermer le résultat'}).click();
  assert.deepEqual(await relationRows(),[]);
  await prepareLink.click();
  assert.deepEqual(await relationRows(),[]);
  const addingLink=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/s3-model/notion-links'));
  await confirmLink.click();
  const addedLink=await addingLink;
  assert.equal(addedLink.status(),201,await addedLink.text());
  await links.getByRole('status').filter({hasText:'Lien simple ajouté au cours'}).waitFor();
  const savedLinks=await relationRows();
  assert.equal(savedLinks.length,1);
  assert.equal(savedLinks[0].relation,'related');
  assert.equal(savedLinks[0].target.notionId,counterpart.id);
  const payload=writes.at(-1),url='/api/domains/'+course.domainId+'/courses/'+course.id+'/plan-proposals/s3-model/notion-links';
  async function sendLink(payload){return app.inject({method:'POST',url,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});}
  assert.equal((await sendLink({...payload,confirm:false})).statusCode,400);
  assert.equal((await sendLink({...payload,relation:'prerequisite'})).statusCode,400);
  assert.equal((await sendLink({...payload,toNotionId:'notion-foreign'})).statusCode,409);
  assert.equal((await sendLink({...payload,fromNotionId:payload.toNotionId,toNotionId:payload.fromNotionId})).json().error.code,'DUPLICATE_NOTION_LINK');
  assert.deepEqual(await relationRows(),savedLinks);
  assert.equal(modelInputs.length,1,'confirming a link never invokes the model');

  await page.route('**/plan-proposals/s3-model',async route=>{
    if(route.request().method()!=='POST')return route.fallback();
    const response=await app.inject({method:'POST',url:new URL(route.request().url()).pathname,
      headers:{...localHeaders,'content-type':'application/json'},payload:route.request().postDataBuffer()});
    const {proposal}=response.json();
    const item=proposal.modules.flatMap(module=>module.items).find(candidate=>candidate.suggestedNotions);
    item.suggestedNotions[0].refs[0].blockId='b9999';
    await route.fulfill({status:response.statusCode,json:{proposal}});
  },{times:1});
  await pilot.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true}).click();
  await pilot.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'}).click();
  await pilot.getByRole('alert').filter({hasText:'La réponse reçue ne correspond pas à la demande'}).waitFor();
  assert.deepEqual(await snapshot(),before);

  // The added notion itself, not just its section, now supplies the cited passage for revision.
  await page.goto(origin+'/revision?courseId='+course.id);
  await page.getByRole('checkbox',{name:/Gradient de pression fictif/}).check();
  await page.getByRole('radio',{name:/QCM simulé/i}).check();
  assert.equal(await page.getByRole('group',{name:/Passage à utiliser/}).count(),0,'a single passage needs no choice');
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const exercise=page.locator('.quiz-exercise');
  await exercise.getByText(/QCM simulé : quel extrait/i).waitFor();
  await exercise.getByRole('radio',{name:quiz.text}).check();
  await exercise.getByRole('button',{name:/Valider/i}).click();
  await exercise.getByRole('heading',{name:'Réponse correcte'}).waitFor();
});

test('Chrome invalidates plan adoption consent after changing the selected scope',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {app,page,origin,quiz}=setup;
  page.setDefaultTimeout(5000);
  const panel=await openModelPlanPanel(page,origin,quiz.course);
  const source=panel.getByRole('checkbox',{name:/Manuel fictif : Optique/});
  const level=panel.getByLabel('Niveau cible de la proposition');
  const integration=panel.getByRole('button',{name:'Intégrer le plan',exact:true});
  const confirm=panel.getByRole('button',{name:'Confirmer l’intégration du plan',exact:true});
  const structure='/api/domains/'+quiz.course.domainId+'/courses/'+quiz.course.id+'/structure';
  const snapshot=async()=> (await app.inject({method:'GET',url:structure,headers:localHeaders})).json();
  const before=await snapshot(),apply=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/s3-mock/apply'))apply.push(req.url());});
  await source.check();
  await level.selectOption('beginner');
  await panel.getByRole('button',{name:'Créer un plan de démonstration'}).click();
  await integration.click();
  await confirm.waitFor();
  await level.selectOption('intermediate');
  assert.equal(await confirm.count(),0);
  assert.equal(await integration.isDisabled(),true);
  await panel.getByText('Cette proposition correspond à une sélection précédente.',{exact:false}).waitFor();
  assert.deepEqual(apply,[]);
  assert.deepEqual(await snapshot(),before);
  await level.selectOption('beginner');
  assert.equal(await confirm.count(),0,'returning to the previous level does not restore consent');
  await integration.click();
  await confirm.waitFor();
  await source.uncheck();
  assert.equal(await confirm.count(),0);
  assert.equal(await integration.isDisabled(),true);
  assert.deepEqual(apply,[]);
  assert.deepEqual(await snapshot(),before);
  await source.check();
  await panel.getByRole('button',{name:'Créer un plan de démonstration'}).click();
  await integration.click();
  const applying=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/s3-mock/apply'));
  await confirm.click();
  const response=await applying;
  const payload=await response.json();
  assert.equal(response.status(),200,JSON.stringify(payload));
  assert.equal(apply.length,1);
  const added=payload.applied.nodes.find(node=>node.kind==='section');
  assert(added,'the fictitious source must yield an attested section');
  const open=panel.getByRole('link',{name:'Ouvrir la première section ajoutée',exact:true});
  assert.equal(new URL(await open.getAttribute('href'),origin).searchParams.get('sectionId'),added.id);
  await open.click();
  await assertFocused(page,page.locator('#reader-section'),'the newly added section receives focus');
  assert.equal(await page.locator('#reader-section').textContent(),added.name);
  await page.getByText(/^Sources de la section/).click();
  const cited=page.getByRole('list',{name:'Passages sources de la section'}).getByRole('link').first();
  const address=new URL(await cited.getAttribute('href'),origin);
  assert.equal(address.pathname,'/sources/'+quiz.sourceId);
  assert.equal(address.searchParams.get('block'),'b0001');
  assert.match(address.searchParams.get('version'),/^[0-9a-f]{64}$/);
  await cited.click();
  const passage=page.locator('#source-block-b0001');
  await assertFocused(page,passage,'the exact cited block receives focus from the reader');
  assert.match(await passage.textContent(),/Passage cité.*La lumière change de direction/);
});

test('Chrome suggests a section and creates one sourced notion only after confirmation',async t=>{
  const s2=createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.equal(req.method,'POST');
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({documentId:input.document.documentId,conceptCandidates:[
      {label:'Changement de milieu',definition:'Passage d’un milieu à un autre.',sourceBlockIds:['b0001']},
    ]}));
  });
  await new Promise((ok,fail)=>{s2.once('error',fail);s2.listen(0,'127.0.0.1',ok);});
  t.after(()=>new Promise((ok,fail)=>s2.close(err=>err?fail(err):ok())));
  const setup=await fixture(t,true,1,false,false,false,false,s2.address().port);if(!setup)return;
  const {app,page,origin,quiz}=setup;
  page.setDefaultTimeout(5000);
  const domainId=quiz.course.domainId,courseId=quiz.course.id,sectionId=quiz.notion.sectionId;
  const sourceId=quiz.sourceId,sourcePath='/api/sources/'+sourceId;
  const analysis=await app.inject({method:'POST',url:sourcePath+'/concept-candidates',
    headers:{...localHeaders,'content-type':'application/json'},payload:'{}'});
  assert.equal(analysis.statusCode,200,analysis.body);
  const structure='/api/domains/'+domainId+'/courses/'+courseId+'/structure';
  const json=async url=>(await app.inject({method:'GET',url,headers:localHeaders})).json();
  const section=(await json(structure)).nodes.find(n=>n.id===sectionId);
  assert(section);
  const add=async name=>{
    const response=await app.inject({method:'POST',url:structure,headers:{...localHeaders,'content-type':'application/json'},
      payload:{kind:'section',parentId:section.parentId,name}});
    assert.equal(response.statusCode,201,response.body);
    return response.json().node;
  };
  const alternate=await add('Section choisie');
  const other=await add('Autre destination possible');
  const alternateEndpoint=structure.replace('/structure','/sections/'+alternate.id+'/notions');
  const snapshot=async()=>Promise.all([structure,quiz.notionEndpoint,alternateEndpoint].map(json));
  const before=await snapshot();
  const writes=[];
  page.on('request',req=>{if(req.method()!=='GET'&&new URL(req.url()).pathname!==sourcePath+'/qualified-notions')writes.push(req.url());});
  await page.goto(origin+'/sources/'+sourceId);
  await page.getByRole('button',{name:'Choisir un cours à comparer'}).click();
  await page.getByLabel('Domaine de comparaison').selectOption(domainId);
  await page.getByLabel('Cours de comparaison').selectOption(courseId);
  const compared=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/qualified-notions'));
  await page.getByRole('button',{name:'Rapprocher avec ce cours'}).click();
  const response=await compared;
  const payload=await response.json();
  assert.equal(response.status(),200,JSON.stringify(payload));
  assert.deepEqual(payload.notions[0].placements.map(place=>[place.sectionId,place.matchedBlockIds]),[[sectionId,['b0001']]]);
  const hint=page.getByRole('list',{name:'Sections avec un passage commun'}).getByRole('link');
  assert.equal(new URL(await hint.getAttribute('href'),origin).searchParams.get('sectionId'),sectionId);
  await hint.click();
  await assertFocused(page,page.locator('#reader-section'),'the suggested section receives focus');
  assert.equal(await page.locator('#reader-section').textContent(),section.name);
  assert.deepEqual(writes,[]);
  assert.deepEqual(await snapshot(),before);

  const command={domainId,courseId,sectionId,candidateKey:payload.notions[0].candidateKey,confirm:true,expectedDecisionRevision:0,
    placement:'suggested',expectedStructureRevision:payload.structureRevision};
  const adoptPath=sourcePath+'/qualified-notions/adopt';
  const post=fields=>app.inject({method:'POST',url:adoptPath,headers:{...localHeaders,'content-type':'application/json'},payload:fields});
  assert.equal((await post({...command,confirm:false})).statusCode,400);
  assert.equal((await post({...command,candidateKey:'f'.repeat(64)})).statusCode,409);
  assert.equal((await post({...command,sectionId:randomUUID(),placement:'manual'})).statusCode,409);
  assert.equal((await post({...command,sectionId:alternate.id})).statusCode,409,'manual section cannot masquerade as suggestion');
  assert.equal((await post({...command,sectionId:alternate.id,placement:'manual',expectedStructureRevision:0})).statusCode,409);
  assert.deepEqual(await snapshot(),before);
  await page.goBack();
  await page.getByRole('button',{name:'Choisir un cours à comparer'}).click();
  await page.getByLabel('Domaine de comparaison').selectOption(domainId);
  await page.getByLabel('Cours de comparaison').selectOption(courseId);
  await page.getByRole('button',{name:'Rapprocher avec ce cours'}).click();
  const prepare=page.getByRole('button',{name:'Préparer l’ajout dans cette section'});
  await page.getByRole('button',{name:'Garder en attente'}).click();
  await page.getByText('En attente',{exact:true}).waitFor();
  assert.equal(await prepare.count(),0);
  assert.equal((await post(command)).statusCode,409,'cannot adopt an intentionally deferred candidate');
  const decisionPath=sourcePath+'/qualified-notions/decision';
  const wrongRevision=await app.inject({method:'POST',url:decisionPath,headers:{...localHeaders,'content-type':'application/json'},
    payload:{domainId,courseId,candidateKey:command.candidateKey,status:'ignored',expectedRevision:0}});
  assert.equal(wrongRevision.statusCode,409);
  await page.getByRole('button',{name:'Rapprocher avec ce cours'}).click();
  await page.getByText('En attente',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Remettre à traiter'}).click();
  await page.getByRole('button',{name:'Ignorer',exact:true}).click();
  await page.getByText('Ignorée',{exact:true}).waitFor();
  assert.equal(await prepare.count(),0);
  await page.getByRole('button',{name:'Rapprocher avec ce cours'}).click();
  await page.getByText('Ignorée',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Remettre à traiter'}).click();
  await prepare.click();
  const confirm=page.getByRole('button',{name:'Confirmer l’ajout'});
  await assertFocused(page,confirm,'creation requires a separate confirmation');
  assert.equal((await post(command)).statusCode,409,'old confirmation cannot authorize creation after restoring a decision');
  assert.deepEqual(await snapshot(),before);
  await page.getByRole('button',{name:'Annuler l’ajout'}).click();
  assert.equal(await confirm.count(),0);
  await page.getByRole('button',{name:'Choisir une autre section'}).click();
  const pick=page.getByLabel('Autre section du cours');
  assert.equal(await pick.locator('option[value="'+sectionId+'"]').count(),0,'the suggested section is not listed as an alternative');
  await pick.selectOption(other.id);
  await page.getByRole('button',{name:'Vérifier ce choix'}).click();
  await confirm.waitFor();
  await pick.selectOption(alternate.id);
  assert.equal(await confirm.count(),0,'changing the destination invalidates confirmation');
  assert.deepEqual(await snapshot(),before);
  await page.getByRole('button',{name:'Vérifier ce choix'}).click();
  await page.getByRole('group',{name:'Vérifier l’ajout de la notion'}).getByText(/Section choisie/).waitFor();
  const creation=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(adoptPath));
  await confirm.click();
  const created=await creation;
  const receipt=await created.json();
  assert.equal(created.status(),201,JSON.stringify(receipt));
  assert.equal(receipt.notion.sectionId,alternate.id);
  assert.equal(receipt.notion.detectionOrigin.preparedVersion,payload.preparedVersion);
  assert.deepEqual(receipt.notion.detectionOrigin.blockIds,['b0001']);
  const replay=await post({...command,sectionId:alternate.id,placement:'manual',expectedDecisionRevision:4});
  assert.equal(replay.statusCode,200,replay.body);
  assert.equal(replay.json().notion.id,receipt.notion.id);
  const after=await snapshot();
  assert.deepEqual(after[0],before[0]);
  assert.deepEqual(after[1],before[1]);
  assert.equal(after[2].notions.length,before[2].notions.length+1);
  await page.getByRole('link',{name:'Ouvrir la notion ajoutée'}).click();
  await page.getByRole('heading',{name:'Changement de milieu',exact:true}).waitFor();
  await page.getByRole('tab',{name:'Notes et sources'}).click();
  const cite=page.getByRole('list',{name:'Passages d’origine'}).getByRole('link',{name:'Passage 1'});
  assert.equal(new URL(await cite.getAttribute('href'),origin).searchParams.get('version'),payload.preparedVersion);
  await cite.click();
  await assertFocused(page,page.locator('#source-block-b0001'),'origin leads to the exact block');
});

test('Chrome saves study preferences and suggests, but never silently chooses, a review format',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  await page.setViewportSize({width:390,height:844});
  const writes=[];
  page.on('request',req=>{if(['POST','PATCH'].includes(req.method()))writes.push(new URL(req.url()).pathname);});
  // E16-US17: session choices are in « Révision », language and detail in « Apprentissage ».
  await page.goto(origin+'/reglages?section=revision');
  const settings=page.locator('.settings-pane:not([hidden])');
  const controls=[
    ['Révision','Format de révision préféré','flashcard'],
    ['Révision','Durée de séance préférée','short'],
    ['Révision','Moment du retour préféré','end'],
    ['Apprentissage','Langue d’apprentissage préférée','en'],
    ['Apprentissage','Niveau de détail préféré','detailed'],
  ];
  for(const [section,label,value] of controls){
    await page.getByRole('tab',{name:section}).click();
    const group=tiles(settings,label);
    assert.equal(await chosen(group),'');
    const saved=page.waitForResponse(res=>res.request().method()==='PATCH'&&res.url().endsWith('/api/learning-preferences'));
    await choose(group,value);
    assert.equal((await saved).status(),200);
    await settings.getByText('Préférences de séance enregistrées.',{exact:true}).waitFor();
    assert.equal(await chosen(group),value);
  }
  await page.reload();
  for(const [section,label,value] of controls){
    await page.getByRole('tab',{name:section}).click();
    assert.equal(await chosen(tiles(settings,label)),value);
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const loaded=(await app.inject({method:'GET',url:'/api/learning-preferences',headers:localHeaders})).json().preferences;
  assert.deepEqual(loaded.study,{format:'flashcard',pace:'short',language:'en',detail:'detailed',feedback:'end'});
  assert.equal(writes.length,5);
  await page.goto(origin+'/revision?courseId='+records.optics.course.id);
  await openRevisionOptions(page);
  const hint=page.getByRole('complementary',{name:'Repères de séance'});
  const use=hint.getByRole('button',{name:'Utiliser le format préféré pour cette séance'});
  await use.waitFor();
  assert.match(await hint.textContent(),/environ 5 min/);
  assert.match(await hint.textContent(),/Anglais/);
  assert.match(await hint.textContent(),/Détaillé/);
  assert.match(await hint.textContent(),/En fin de séance/);
  const adaptive=page.getByRole('radio',{name:/^Adaptatif/});
  const flashcards=page.getByRole('radio',{name:/Flashcards uniquement/});
  assert.equal(await adaptive.isChecked(),true);
  assert.equal(await flashcards.isChecked(),false);
  await use.click();
  assert.equal(await flashcards.isChecked(),true);
  await page.locator('#revision-course').selectOption(records.mechanics.course.id);
  assert.equal(await adaptive.isChecked(),true);
  assert.equal(await page.locator('.flashcard').count(),0);
  assert.deepEqual(writes,Array(5).fill('/api/learning-preferences'));
});

test('Chrome guides first use without writes until choice or explicit domain creation',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin}=setup;
  await page.setViewportSize({width:390,height:844});
  const writes=[];
  page.on('request',req=>{
    if(['POST','PATCH'].includes(req.method()))writes.push({method:req.method(),path:new URL(req.url()).pathname,payload:req.postDataJSON()});
  });
  const guide=page.locator('#knowledge-onboarding');
  const start=guide.getByRole('button',{name:'Démarrer le guide'});
  const standard=guide.getByRole('heading',{name:'Configurer mes débuts'});
  const stepOne=guide.getByRole('heading',{name:'1 sur 2 · Préférences et objectifs'});
  const stepTwo=guide.getByRole('heading',{name:'2 sur 2 · Premiers domaines'});
  const pause=guide.getByRole('button',{name:'Reprendre plus tard'});
  const resume=guide.getByRole('button',{name:'Reprendre le guide'});
  await page.goto(origin+'/reglages?section=espace');
  await standard.waitFor();
  await start.click();
  await assertFocused(page,stepOne,'start focuses the first step');
  assert.deepEqual(writes,[]);
  // E16-US17: in « Mon espace » the guide shows the preferences in its first step.
  const prefs=guide.getByRole('region',{name:'Mes préférences'});
  const level=tiles(prefs,'Niveau de départ');
  await choose(level,'advanced');
  await prefs.getByText('Niveau de départ enregistré.',{exact:true}).waitFor();
  await prefs.getByRole('checkbox',{name:'Préparer un examen'}).check();
  await prefs.getByText('Objectifs d’apprentissage enregistrés.',{exact:true}).waitFor();
  await choose(tiles(prefs,'Format de révision préféré'),'flashcard');
  await prefs.getByText('Préférences de séance enregistrées.',{exact:true}).waitFor();
  await pause.click();
  await page.reload();
  await resume.click();
  await stepOne.waitFor();
  assert.equal(await chosen(level),'advanced');
  assert.equal(await prefs.getByRole('checkbox',{name:'Préparer un examen'}).isChecked(),true);
  assert.equal(await chosen(tiles(prefs,'Format de révision préféré')),'flashcard');
  await guide.getByRole('button',{name:'Continuer vers les domaines'}).click();
  await assertFocused(page,stepTwo,'next focuses the domain step');
  const known=guide.getByRole('list',{name:'Domaines existants'});
  await known.getByRole('link',{name:'Sciences synthétiques'}).waitFor();
  await pause.click();
  await page.reload();
  await resume.click();
  await stepTwo.waitFor();
  assert.equal(writes.length,3,'skip, resume and navigation never create a domain or exercise');
  const input=guide.getByRole('textbox',{name:'Nom du premier domaine'});
  const create=guide.getByRole('button',{name:'Créer ce domaine'});
  await input.fill('Sciences synthétiques');
  await create.click();
  await guide.getByRole('alert').filter({hasText:'Un domaine porte déjà ce nom'}).waitFor();
  // Wait for the list instead of sampling it once: on a slow runner it may still be loading here.
  await known.getByRole('link',{name:'Sciences synthétiques',exact:true}).waitFor();
  assert.equal(await known.getByRole('link',{name:'Sciences synthétiques',exact:true}).count(),1);
  await input.fill('Mathématiques du pilote');
  await create.click();
  const added=known.getByRole('link',{name:'Mathématiques du pilote',exact:true});
  await added.waitFor();
  assert.match(await added.getAttribute('href'),/\/domains\?domainId=/);
  await guide.getByRole('button',{name:'Terminer le guide'}).click();
  await assertFocused(page,standard,'finish returns focus to the dashboard card');
  await page.reload();
  await guide.getByText('Ce guide est terminé.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const stored=(await app.inject({method:'GET',url:'/api/domains',headers:localHeaders})).json().domains;
  assert.equal(stored.filter(domain=>domain.name==='Mathématiques du pilote').length,1);
  assert.deepEqual(writes.map(item=>item.path),['/api/learning-preferences','/api/learning-preferences','/api/learning-preferences','/api/domains','/api/domains']);
  assert(writes.filter(item=>item.path==='/api/domains').every(item=>!Object.hasOwn(item.payload,'confirmDuplicate')));
  await guide.getByRole('button',{name:'Revoir le guide'}).click();
  await guide.getByRole('button',{name:'Continuer vers les domaines'}).click();
  await guide.getByRole('button',{name:'Terminer le guide'}).click();
  assert.equal(writes.length,5,'finishing without a domain is allowed and does not issue a write');
});

test('Chrome creates a notion from the map, then links it without creating a duplicate',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  page.setDefaultTimeout(7500);
  await page.setViewportSize({width:390,height:844});
  const base=records.optics.notions.find(item=>item.name==='Loi de la réflexion');
  const scope='/domains/'+records.domain.id+'/courses/'+records.optics.course.id+'/sections/'+base.sectionId+'/notions';
  const hub=scope+'/'+base.id;
  const get=async path=>(await app.inject({method:'GET',url:'/api'+path,headers:localHeaders})).json();
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST')writes.push(new URL(req.url()).pathname);});
  await page.goto(origin+hub+'?tab=liens');
  const map=page.getByRole('region',{name:'Cartographie relationnelle'});
  await map.getByRole('button',{name:'Ouvrir la cartographie'}).click();
  const launch=map.getByRole('button',{name:'Créer un nœud de connaissance'});
  await launch.click();
  const input=map.getByRole('textbox',{name:'Nom de la nouvelle notion'});
  await assertFocused(page,input,'opening creation focuses the name');
  await map.getByRole('button',{name:'Annuler la création'}).click();
  await assertFocused(page,launch,'cancelling restores focus');
  assert.deepEqual(writes,[]);
  await launch.click();

  await input.fill('Réfraction');
  await map.getByRole('button',{name:'Créer la notion',exact:true}).click();
  await map.getByRole('alert').filter({hasText:'Une notion porte déjà ce nom'}).waitFor();
  await input.fill('Angle critique');
  await map.getByRole('button',{name:'Créer la notion',exact:true}).click();
  await assertFocused(page,map.getByRole('heading',{name:'Notion créée : Angle critique'}),'successful creation focuses the next step');
  assert.deepEqual((await get(hub+'/links')).links,[], 'creation does not create an implicit link');
  const added=(await get(scope)).notions.find(item=>item.name==='Angle critique');
  assert(added);
  const openCreated=map.getByRole('link',{name:'Ouvrir la nouvelle notion'});
  assert.equal(await openCreated.getAttribute('href'),scope+'/'+added.id);
  await map.getByLabel('Relation depuis la notion centrale').selectOption('prerequisite_for');
  await map.getByLabel('Justification du lien (facultative)').fill('On étudie d’abord la réflexion.');
  const link=map.getByRole('button',{name:'Relier à la carte',exact:true});
  await page.route('**'+hub+'/links',async route=>{
    if(route.request().method()==='POST')await route.abort('failed');
    else await route.fallback();
  },{times:1});
  await link.click();
  await map.getByRole('alert').filter({hasText:'le lien n’a pas été confirmé'}).waitFor();
  assert.equal((await get(scope)).notions.filter(item=>item.name==='Angle critique').length,1);
  assert.deepEqual((await get(hub+'/links')).links,[]);
  // Simulate the resubmission succeeding but its response being lost after the real write.
  await page.route('**'+hub+'/links',async route=>{
    if(route.request().method()!=='POST')return route.fallback();
    const response=await app.inject({method:'POST',url:'/api'+hub+'/links',
      headers:{...localHeaders,'content-type':'application/json'},payload:route.request().postDataBuffer()});
    assert.equal(response.statusCode,201,response.body);
    await route.abort('failed');
  },{times:1});
  await link.click();
  // The lost answer makes the map re-read its links before showing the edge: allow a slow CI runner the time to do so.
  await map.getByRole('button',{name:/Angle critique.*Prérequis/}).waitFor({timeout:20000});
  assert.equal(await map.getByRole('button',{name:/Angle critique.*Prérequis/}).getAttribute('aria-pressed'),'true');
  await map.getByText('On étudie d’abord la réflexion.',{exact:false}).waitFor();
  const openNode=map.getByRole('link',{name:'Ouvrir la notion sélectionnée'});
  assert.equal(await openNode.getAttribute('href'),scope+'/'+added.id);
  assert.equal((await get(scope)).notions.filter(item=>item.name==='Angle critique').length,1);
  const stored=(await get(hub+'/links')).links;
  assert.equal(stored.length,1);assert.equal(stored[0].relation,'prerequisite_for');
  await page.reload();
  await map.getByRole('button',{name:'Ouvrir la cartographie'}).click();
  await map.getByRole('button',{name:/Angle critique.*Prérequis/}).click();
  await openNode.click();
  assert.equal(new URL(page.url()).pathname,scope+'/'+added.id);
  assert.deepEqual(writes,['/api'+scope,'/api'+scope,'/api'+hub+'/links','/api'+hub+'/links']);
});

test('Chrome proposes a read-only prerequisite path and refuses a circular graph',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  await page.setViewportSize({width:390,height:844});
  const [a,b,c,d]=['Loi de la réflexion','Réfraction','Réglage du microscope','Nettoyage du microscope']
    .map(name=>records.optics.notions.find(item=>item.name===name));
  const scope={domainId:records.domain.id,courseId:records.optics.course.id,sectionId:a.sectionId};
  const base='/domains/'+scope.domainId+'/courses/'+scope.courseId+'/sections/'+scope.sectionId+'/notions/';
  const edge=async(from,target,relation,note='')=>{
    const response=await app.inject({method:'POST',url:'/api'+base+from.id+'/links',headers:{...localHeaders,'content-type':'application/json'},
      payload:{target:{...scope,notionId:target.id},relation,note}});
    assert.equal(response.statusCode,201,response.body);
  };
  await edge(a,b,'prerequisite','Commencer par la réfraction.');
  await edge(b,c,'prerequisite','Lire la procédure avant.');
  await edge(a,d,'related');
  const writes=[];
  page.on('request',req=>{if(['POST','PATCH','DELETE'].includes(req.method()))writes.push(req.url());});
  await page.goto(origin+base+a.id+'?tab=liens');
  await page.getByText(/^Prérequis de la notion/).click();
  const panel=page.getByRole('region',{name:'Parcours selon les prérequis',exact:true});
  await panel.getByRole('button',{name:'Proposer un parcours selon les prérequis'}).click();
  const order=panel.getByRole('list',{name:'Notions dans l’ordre proposé'});
  await assertFocused(page,panel.getByRole('heading',{name:'Ordre de lecture proposé'}),'calculation focuses its result');
  assert.deepEqual(await order.getByRole('link').allTextContents(),[c.name,b.name,a.name]);
  // E12-US06: without measured mastery nothing is acquired, so the path starts with its first prerequisite.
  const start=panel.locator('p').filter({hasText:'Commencer par'}).filter({has:page.getByRole('link')});
  await start.waitFor();
  await panel.getByRole('status').filter({hasText:'Commencer par : '+c.name}).waitFor();
  assert.equal(await start.getByRole('link',{name:c.name,exact:true}).getAttribute('href'),base+c.id);
  assert.equal(await order.getByText('déjà acquis',{exact:false}).count(),0);
  await order.getByText('Maîtrise : Non commencée',{exact:false}).first().waitFor();
  assert.match(await order.textContent(),/Lire la procédure avant/);
  assert.equal(await order.getByRole('link',{name:c.name,exact:true}).getAttribute('href'),base+c.id);
  assert.equal(await order.getByRole('link',{name:d.name,exact:true}).count(),0);
  assert.deepEqual(writes,[]);
  await page.route('**'+base+c.id+'/links',route=>route.fulfill({status:503,json:{error:{message:'Indisponible'}}}),{times:1});
  await panel.getByRole('button',{name:'Recalculer le parcours'}).click();
  await panel.getByRole('heading',{name:'Parcours incomplet'}).waitFor();
  assert.equal(await order.count(),0);
  await panel.getByText('Prérequis impossibles à lire pour : Réglage du microscope.',{exact:false}).waitFor();
  await edge(c,a,'prerequisite');
  await panel.getByRole('button',{name:'Recalculer le parcours'}).click();
  await panel.getByRole('heading',{name:'Une boucle empêche de proposer un ordre'}).waitFor();
  assert.equal(await order.count(),0);
  assert.deepEqual(writes,[]);
});

test('Chrome checks declared prerequisite recalls without inventing a knowledge gap or starting practice',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup,{course,notions}=records.optics;
  await page.setViewportSize({width:390,height:844});
  const [main,missed,unpractised,unrelated]=['Loi de la réflexion','Réfraction','Réglage du microscope','Nettoyage du microscope']
    .map(name=>notions.find(item=>item.name===name));
  const scope={domainId:records.domain.id,courseId:course.id,sectionId:main.sectionId};
  const base='/domains/'+scope.domainId+'/courses/'+scope.courseId+'/sections/'+scope.sectionId+'/notions/';
  const post=async(path,payload)=>{
    const r=await app.inject({method:'POST',url:path,headers:{...localHeaders,'content-type':'application/json'},payload});
    assert([200,201].includes(r.statusCode),r.body);return r.json();
  };
  for(const [target,relation] of [[missed,'prerequisite'],[unpractised,'prerequisite'],[unrelated,'related']])
    await post('/api'+base+main.id+'/links',{target:{...scope,notionId:target.id},relation,note:'Vérifier cette base.'});
  const entry='/api/revision/sessions';
  const {session}=await post(entry,{sessionId:randomUUID(),courseId:course.id,notionIds:[missed.id],formatPreference:'flashcard'});
  const root=entry+'/'+session.id;
  const turn=await post(root+'/start',{expectedRevision:session.revision});
  await post(root+'/attempts',{expectedRevision:turn.session.revision,exerciseId:turn.exercise.id,submissionId:randomUUID(),selfAssessment:'missed'});

  const evidenceCalls=[],writes=[];
  page.on('request',req=>{
    const route=new URL(req.url()).pathname;
    if(route.endsWith('/learning-evidence'))evidenceCalls.push(route);
    if(['POST','PATCH','DELETE'].includes(req.method()))writes.push(route);
  });
  await page.goto(origin+base+main.id+'?tab=liens');
  await page.getByText(/^Prérequis de la notion/).click();
  const panel=page.getByRole('region',{name:'Bases à vérifier',exact:true});
  await panel.getByRole('heading',{name:'Bases à vérifier'}).waitFor();
  assert.deepEqual(evidenceCalls,[]);
  await panel.getByRole('button',{name:'Vérifier les rappels des prérequis'}).click();
  await assertFocused(page,panel.getByRole('heading',{name:'Résultat des rappels sur les prérequis'}),'results receive focus');
  const list=panel.getByRole('list',{name:'Rappels des prérequis'});
  const row=name=>list.getByRole('listitem').filter({has:page.getByRole('link',{name,exact:true})});
  await row(missed.name).getByText('Rappel déclaré non retenu',{exact:true}).waitFor();
  assert.equal(await row(missed.name).getByRole('link',{name:missed.name}).getAttribute('href'),base+missed.id);
  assert.equal(await row(missed.name).getByRole('link',{name:'Préparer une révision du cours'}).getAttribute('href'),'/revision?courseId='+course.id);
  await row(unpractised.name).getByText('Aucun rappel déclaré',{exact:true}).waitFor();
  assert.equal(await row(unpractised.name).getByRole('link',{name:'Préparer une révision du cours'}).count(),0);
  assert.equal(await row(unrelated.name).count(),0);
  assert.deepEqual(new Set(evidenceCalls),new Set(['/api'+base+missed.id+'/learning-evidence','/api'+base+unpractised.id+'/learning-evidence']));
  await page.route('**'+base+unpractised.id+'/learning-evidence',route=>route.fulfill({status:503,json:{error:{message:'Offline'}}}),{times:1});
  await panel.getByRole('button',{name:'Relire les rappels des prérequis'}).click();
  await row(unpractised.name).getByText('Activité non vérifiable',{exact:true}).waitFor();
  assert.equal(await row(unpractised.name).getByText('Aucun rappel déclaré',{exact:true}).count(),0);
  await post('/api'+base+unpractised.id+'/links',{target:{...scope,notionId:unrelated.id},relation:'prerequisite',note:'Base à connaître en amont.'});
  await panel.getByRole('checkbox',{name:'Inclure les prérequis indirects déclarés'}).check();
  await panel.getByRole('button',{name:'Vérifier les rappels des prérequis'}).click();
  await row(unrelated.name).getByText('Prérequis indirect, déclaré avant '+unpractised.name+'.',{exact:true}).waitFor();
  await row(unrelated.name).getByText('Pourquoi ce lien : Base à connaître en amont.',{exact:true}).waitFor();
  await panel.getByRole('checkbox',{name:'Afficher seulement les bases à revoir ou introuvables'}).check();
  await row(missed.name).getByText('Rappel déclaré non retenu',{exact:true}).waitFor();
  assert.equal(await row(unpractised.name).count(),0);
  assert.equal(await row(unrelated.name).count(),0);
  await post('/api'+base+unrelated.id+'/links',{target:{...scope,notionId:missed.id},relation:'prerequisite'});
  await post('/api'+base+missed.id+'/links',{target:{...scope,notionId:unpractised.id},relation:'prerequisite'});
  await panel.getByRole('button',{name:'Relire les rappels des prérequis'}).click();
  await panel.getByText('Une boucle empêche de vérifier les bases indirectes. Seuls les prérequis directs sont affichés.',{exact:true}).waitFor();
  assert.equal(await row(unrelated.name).count(),0);
  assert.deepEqual(writes,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

test('Chrome previews a copy photo locally and sends only the separately typed answer',async t=>{
  const setup=await fixture(t,true);if(!setup)return;
  const {page,origin,quiz}=setup;
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/revision?courseId='+quiz.course.id);
  await page.getByRole('checkbox',{name:/Réfraction pilote/}).check();
  await page.getByRole('radio',{name:/Question ouverte/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const panel=page.getByRole('region',{name:'Photo de ta copie'});
  const choose=panel.getByLabel('Choisir une photo (JPEG ou PNG)',{exact:true});
  await choose.waitFor();
  assert.equal(await panel.getByLabel('Prendre une photo',{exact:true}).getAttribute('capture'),'environment');
  const bytes=Buffer.from((await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=80;canvas.height=40;
    const context=canvas.getContext('2d');
    context.fillStyle='white';context.fillRect(0,0,80,40);context.fillStyle='black';context.fillText('2x - 3',8,20);
    return canvas.toDataURL('image/png').split(',')[1];
  })),'base64');
  const HTTP=[];
  page.on('request',req=>{if(/^https?:/.test(req.url()))HTTP.push({method:req.method(),url:req.url(),body:req.postData()});});
  await choose.setInputFiles({name:'copie-fictive.txt',mimeType:'text/plain',buffer:Buffer.from('bad')});
  await panel.getByRole('alert').filter({hasText:'JPEG ou PNG'}).waitFor();
  await choose.setInputFiles({name:'copie-fictive.png',mimeType:'image/png',buffer:bytes});
  const image=panel.getByRole('img',{name:'Aperçu de la photo de ta copie'});
  await image.waitFor();
  const firstUrl=await image.getAttribute('src');
  assert.match(firstUrl,/^blob:/);
  const el=await image.elementHandle();assert(el);
  await page.waitForFunction(node=>node.complete&&node.naturalWidth===80,el);
  assert.equal(await panel.getByRole('button',{name:'Transcrire la photo en texte'}).count(),0);
  assert.deepEqual(HTTP,[]);
  assert.equal(await page.getByRole('button',{name:'Enregistrer ma réponse'}).isDisabled(),true);
  await panel.getByRole('button',{name:'Retirer la photo'}).click();
  await assertFocused(page,choose,'removing the preview restores focus');
  assert.equal(await image.count(),0);
  assert.equal(await page.evaluate(async ref=>fetch(ref).then(()=>false,()=>true),firstUrl),true);
  assert.deepEqual(HTTP,[]);
  await choose.setInputFiles({name:'copie-fictive.png',mimeType:'image/png',buffer:bytes});
  await image.waitFor();
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  await page.getByRole('button',{name:/^Reprendre la session « Cours pilote QCM »/}).click();
  await choose.waitFor();
  assert.equal(await image.count(),0,'the photo is not kept when leaving the exercise');
  await choose.setInputFiles({name:'copie-fictive.png',mimeType:'image/png',buffer:bytes});
  await image.waitFor();
  await page.getByLabel('Ta réponse',{exact:true}).fill('2x - 3');
  const submit=page.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith('/attempts'));
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const body=(await submit).postDataJSON();
  assert.equal(body.responseText,'2x - 3');
  assert.deepEqual(Object.keys(body).sort(),['exerciseId','expectedRevision','responseText','submissionId']);
  assert(!JSON.stringify(HTTP).includes('copie-fictive'));
  assert(!JSON.stringify(HTTP).includes(bytes.toString('base64')));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

for(const mode of ['simulated','native','simulated after manual edit'])test(
  'Chrome uses a locally transcribed photo in a practical case only after verification (S1 '+mode+')',
  {skip:mode==='native'&&!nativeS1Port},async t=>{
  const native=mode==='native',edited=mode==='simulated after manual edit';
  const received=[];
  const s1=native?null:createServer((req,res)=>{
    received.push(req.headers['x-execution-mode']);req.resume();
    req.once('end',()=>res.writeHead(200,{'content-type':'application/json','connection':'close'}).end(JSON.stringify({
      sourceKind:'image',fullText:'2x + 3',processingLimits:[],
    })));
  });
  if(s1){
    await new Promise((resolve,reject)=>{s1.once('error',reject);s1.listen(0,'127.0.0.1',resolve);});
    t.after(()=>new Promise(resolve=>s1.close(resolve)));
  }
  const setup=await fixture(t,false,s1?s1.address().port:nativeS1Port,false,true,false,false,undefined,!native);if(!setup)return;
  const {app,page,origin,records,visualFeedbackInputs}=setup,{domain,mechanics:{course,notions}}=records;
  const material={context:'La copie contient une expression manuscrite.',
    instruction:'Justifie le signe devant le nombre trois.',criteria:['Vérifier le signe sur la copie'],
    referenceAnswer:'La soustraction est bien marquée par le signe moins.'};
  const form='/api/domains/'+domain.id+'/courses/'+course.id+'/sections/'+notions[0].sectionId+'/notions';
  const seeded=await app.inject({method:'POST',url:form,headers:{...localHeaders,'content-type':'application/json'},
    payload:JSON.stringify({name:'Cas de calcul manuscrit',practicalCase:material})});
  assert.equal(seeded.statusCode,201,seeded.body);
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/revision?courseId='+course.id);
  await page.getByRole('checkbox',{name:/Cas de calcul manuscrit/}).check();
  await openRevisionOptions(page);
  await page.getByRole('radio',{name:/Cas pratique/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  const started=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/start'));
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const turn=await (await started).json();
  assert.equal(turn.exercise.kind,'practical_case');
  assert(!JSON.stringify(turn).includes(material.referenceAnswer));
  await page.getByRole('button',{name:'Mettre en pause'}).click();
  const waiting=page.getByRole('button',{name:/Reprendre la session « Mécanique locale »/});await waiting.waitFor();
  const bytes=Buffer.from((await page.evaluate(native=>{
    const canvas=document.createElement('canvas');canvas.width=native?760:80;canvas.height=native?235:40;
    const context=canvas.getContext('2d');
    if(native){
      // A printed synthetic fixture, not a handwriting accuracy benchmark.
      context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height);context.fillStyle='black';
      context.font='52px Arial';
      context.fillText('Algebra calculation',48,84);
      context.fillText('2x - 3 = 7',48,159);
    }else context.fillText('2x - 3',8,20);
    return canvas.toDataURL('image/png').split(',')[1];
  },native)),'base64');
  const stale=await app.inject({method:'POST',url:'/api/revision/sessions/'+turn.session.id+'/visual-transcription',
    headers:{...localHeaders,'content-type':'image/png','x-knowledge-exercise-id':turn.exercise.id,
      'x-knowledge-session-revision':String(turn.session.revision),'x-knowledge-photo-authorization':'local-s1'},
    payload:bytes});
  assert.equal(stale.statusCode,409,stale.body);
  assert.deepEqual(received,[]);
  await waiting.click();
  const panel=page.getByRole('region',{name:'Photo de ta copie'});
  const answer=page.getByLabel('Ta réponse',{exact:true});
  await answer.fill('Mon calcul original');
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST')writes.push(new URL(req.url()).pathname);});
  await panel.getByLabel('Choisir une photo (JPEG ou PNG)',{exact:true}).setInputFiles({name:'copie-fictive.png',mimeType:'image/png',buffer:bytes});
  assert.deepEqual(writes,[]);assert.deepEqual(received,[]);
  const transcribed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/visual-transcription'));
  await panel.getByRole('button',{name:'Transcrire la photo en texte'}).click();
  const response=await transcribed;
  assert.equal(response.status(),200,await response.text());
  const draft=panel.getByLabel('Brouillon de transcription, à vérifier',{exact:true});
  await draft.waitFor();
  if(native){
    const text=await draft.inputValue();
    assert.match(text,/Algebra calculation/i);
    assert.match(text.replace(/[^\S\n]/g,''),/^2x[-−]3=7$/m);
    assert.doesNotMatch(text,/\[asset:image:/);
  }else assert.equal(await draft.inputValue(),'2x + 3');
  assert.equal(await answer.inputValue(),'Mon calcul original');
  assert.equal(await page.getByText(material.referenceAnswer,{exact:true}).count(),0);
  const replace=panel.getByRole('button',{name:'Remplacer ma réponse par le texte vérifié'});
  assert.equal(await replace.isDisabled(),true);
  await draft.fill('2x - 3');
  await panel.getByRole('checkbox',{name:'J’ai vérifié le texte et les signes'}).check();
  await replace.click();
  assert.equal(await answer.inputValue(),'2x - 3');
  if(edited){await answer.fill('2x + 3');await answer.fill('2x - 3');}
  if(s1)assert.deepEqual(received,['native']);
  assert.equal(writes.length,1);assert.match(writes[0],/\/visual-transcription$/);
  const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/attempts'));
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const sent=await submitted;
  assert.deepEqual(Object.keys(sent.request().postDataJSON()).sort(),['exerciseId','expectedRevision','responseText','submissionId']);
  const outcome=await sent.json();
  assert.equal(outcome.attempt.responseText,'2x - 3');
  assert.equal(outcome.attempt.outcome,'submitted');
  assert.equal(Object.hasOwn(outcome.attempt,'correct'),false);
  await page.getByText(material.referenceAnswer,{exact:true}).waitFor();
  assert.equal(await panel.count(),0);
  if(!native&&!edited){
    const feedback=page.getByRole('region',{name:'Retour sur ta transcription (simulation)'});
    await feedback.waitFor();
    assert.deepEqual(visualFeedbackInputs,[]);
    const returned=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/visual-feedback'));
    await feedback.getByRole('button',{name:'Demander un retour simulé sur le texte vérifié'}).click();
    const result=await returned;
    assert.equal(result.status(),200,await result.text());
    assert.deepEqual(result.request().postDataJSON(),{confirmedTranscription:true});
    await feedback.getByText('Le signe moins est présent.',{exact:true}).waitFor();
    await feedback.getByText('Écris ensuite le résultat.',{exact:false}).waitFor();
    assert.deepEqual(visualFeedbackInputs,[{schemaVersion:1,exerciseId:turn.exercise.id,
      verifiedTranscription:'2x - 3',criteria:[{id:'criterion-1',description:material.criteria[0]}]}]);
    assert.deepEqual(writes.slice(-2).map(p=>p.split('/').at(-1)),['attempts','visual-feedback']);
  }else if(edited){
    assert.equal(await page.getByRole('region',{name:'Retour sur ta transcription (simulation)'}).count(),0);
    assert.deepEqual(visualFeedbackInputs,[]);
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
});

test('Chrome OCR pilot requires separate upload and verification before replacing answer text',async t=>{
  const received=[];
  const s1=createServer((req,res)=>{
    received.push(req.headers['x-execution-mode']);req.resume();
    req.once('end',()=>res.writeHead(200,{'content-type':'application/json','connection':'close'}).end(JSON.stringify({
      sourceKind:'image',fullText:'2x + 3\n\n[asset:image:a001]',processingLimits:[],
    })));
  });
  await new Promise((resolve,reject)=>{s1.once('error',reject);s1.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>s1.close(resolve)));
  const setup=await fixture(t,true,s1.address().port,false,true);if(!setup)return;
  const {page,origin,quiz}=setup;
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/revision?courseId='+quiz.course.id);
  await page.getByRole('checkbox',{name:/Réfraction pilote/}).check();
  await page.getByRole('radio',{name:/Question ouverte/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif',exact:true}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  const panel=page.getByRole('region',{name:'Photo de ta copie'});
  const choose=panel.getByLabel('Choisir une photo (JPEG ou PNG)',{exact:true});
  await choose.waitFor();
  const bytes=Buffer.from((await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=80;canvas.height=40;
    const context=canvas.getContext('2d');context.fillText('2x - 3',8,20);
    return canvas.toDataURL('image/png').split(',')[1];
  })),'base64');
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST')writes.push(new URL(req.url()).pathname);});
  const answer=page.getByLabel('Ta réponse',{exact:true});
  await answer.fill('Mon calcul initial');
  await choose.setInputFiles({name:'copie-fictive.png',mimeType:'image/png',buffer:bytes});
  const upload=panel.getByRole('button',{name:'Transcrire la photo en texte'});
  await upload.waitFor();
  assert.deepEqual(received,[]);assert.deepEqual(writes,[]);
  await upload.click();
  const draft=panel.getByLabel('Brouillon de transcription, à vérifier',{exact:true});
  await assertFocused(page,draft,'the proposed text can be verified');
  assert.equal(await draft.inputValue(),'2x + 3');
  assert.equal(await answer.inputValue(),'Mon calcul initial');
  const replace=panel.getByRole('button',{name:'Remplacer ma réponse par le texte vérifié'});
  assert.equal(await replace.isDisabled(),true);
  const check=panel.getByRole('checkbox',{name:'J’ai vérifié le texte et les signes'});
  await check.check();
  await draft.fill('2x - 3');
  assert.equal(await check.isChecked(),false);
  assert.equal(await replace.isDisabled(),true);
  await check.check();
  await replace.click();
  assert.equal(await answer.inputValue(),'2x - 3');
  await assertFocused(page,answer,'using a checked transcription focuses the answer without submitting');
  assert.deepEqual(received,['native']);
  assert.equal(writes.length,1);assert.match(writes[0],/\/visual-transcription$/);
  let signalRequest,allowLate;
  const started=new Promise(resolve=>{signalRequest=resolve;});
  const held=new Promise(resolve=>{allowLate=resolve;});
  await page.route('**/sessions/*/visual-transcription',async route=>{
    signalRequest();await held;
    await route.fulfill({status:200,json:{mode:'native_ocr_draft',requiresConfirmation:true,limited:false,text:'Résultat arrivé trop tard'}}).catch(()=>{});
  },{times:1});
  await upload.click();await started;
  await panel.getByRole('button',{name:'Retirer la photo'}).click();
  allowLate();
  assert.equal(await draft.count(),0);
  assert.equal(await answer.inputValue(),'2x - 3');
  const final=page.waitForRequest(req=>req.method()==='POST'&&req.url().endsWith('/attempts'));
  await page.getByRole('button',{name:'Enregistrer ma réponse'}).click();
  const body=(await final).postDataJSON();
  assert.equal(body.responseText,'2x - 3');
  assert.deepEqual(Object.keys(body).sort(),['exerciseId','expectedRevision','responseText','submissionId']);
});
test('Chrome builds one model-pilot plan from two PDFs actually extracted by native S1',{skip:!nativeS1Port},async t=>{
  const {makePdf}=await import('../../../tests/fixtures/pdf.mjs');
  const setup=await fixture(t,true,nativeS1Port,true);if(!setup)return;
  const {app,page,origin,quiz,modelInputs}=setup;
  const course=quiz.course;
  const api='/api/domains/'+course.domainId+'/courses/'+course.id;
  const fixtureDocs=[
    {name:'Optique - document fictif.pdf',title:'Chapter 1 - Synthetic optics',line:'A synthetic ray crosses a liquid interface.'},
    {name:'Miroirs - document fictif.pdf',title:'Chapter 2 - Synthetic mirrors',line:'A synthetic mirror reflects the model ray.'},
  ];
  const imported=[];
  for(const sample of fixtureDocs){
    await page.goto(origin+'/sources');
    await page.getByLabel('Fichier à importer',{exact:true}).setInputFiles({
      name:sample.name,mimeType:'application/pdf',buffer:makePdf([[sample.title,sample.line]]),
    });
    await page.getByRole('button',{name:'Importer le PDF',exact:true}).click();
    await page.getByRole('heading',{name:sample.name,exact:true}).waitFor();
    await page.getByText(sample.line,{exact:false}).first().waitFor();
    const sourceId=new URL(page.url()).pathname.split('/').at(-1);
    const response=await app.inject({method:'GET',url:'/api/sources/'+sourceId,headers:localHeaders});
    assert.equal(response.statusCode,200,response.body);
    const {source}=response.json();
    assert.equal(source.status,'ready');
    assert.match(source.prepared.fullText,new RegExp(sample.line.slice(0,-1)));
    assert(source.prepared.blocks.some(block=>block.sourceRef?.page===1));
    imported.push({...sample,id:sourceId});
  }
  const plan=await openModelPlanPanel(page,origin,course);
  const model=plan.getByRole('region',{name:'Plan proposé par l’IA'});
  for(const {name} of imported)await plan.getByRole('checkbox',{name:new RegExp(name.replaceAll('.','\\.'))}).check();
  await plan.getByLabel('Niveau cible de la proposition').selectOption('intermediate');
  const snapshot=async()=> (await app.inject({method:'GET',url:api+'/structure',headers:localHeaders})).json();
  const baseline=await snapshot();
  await model.getByRole('button',{name:'Vérifier l’envoi des sources',exact:true}).click();
  assert.equal(modelInputs.length,0);
  await model.getByRole('button',{name:'Autoriser l’envoi et créer l’aperçu'}).click();
  await model.getByRole('heading',{name:'Plan fictif de validation navigateur'}).waitFor();
  assert.equal(modelInputs.length,1);
  assert.deepEqual(new Set(modelInputs[0].sources.map(item=>item.sourceId)),new Set(imported.map(item=>item.id)));
  for(const sample of imported){
    await model.getByRole('region',{name:'Couverture des sources'}).getByRole('listitem')
      .filter({hasText:sample.name}).getByText(/Citée dans/).waitFor();
    await model.getByRole('link',{name:sample.name+' · page 1',exact:true}).first().waitFor();
  }
  assert.deepEqual(await snapshot(),baseline);
  await model.getByRole('button',{name:'Préparer l’ajout de la structure'}).click();
  await model.getByRole('button',{name:'Confirmer l’ajout de la structure'}).click();
  await model.getByRole('status').filter({hasText:'Structure ajoutée au cours'}).waitFor();
  assert.equal(modelInputs.length,1);
  const persisted=await snapshot(),old=new Set(baseline.nodes.map(node=>node.id));
  const created=persisted.nodes.filter(node=>!old.has(node.id));
  const refs=created.flatMap(node=>node.origin?.refs??[]);
  for(const sample of imported)assert(refs.some(ref=>ref.sourceId===sample.id&&ref.page===1));
  assert(baseline.nodes.every(node=>persisted.nodes.some(candidate=>candidate.id===node.id)));
});

test('Chrome creates a course from a pasted text, reviews the AI plan on one screen and opens the first section (E16-US03, E16-US04)',async t=>{
  const {makeS1Stub}=await import('../../../tests/fixtures/s1-stub.mjs');
  const stub=makeS1Stub();await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve));t.after(()=>stub.close());
  const setup=await fixture(t,true,stub.address().port,true);if(!setup)return;
  const {app,page,origin,modelOptions,modelInputs}=setup;
  modelOptions.notions=true;modelOptions.generatedChapter=true;
  const call=(method,url)=>app.inject({method,url,headers:localHeaders});
  await page.goto(origin+'/creer');
  await page.getByText('Un texte',{exact:true}).click();
  await page.getByLabel('Texte à étudier').fill('Pression des fluides\n\nLa pression augmente avec la profondeur dans un fluide au repos.\n\nUn gradient de pression met le fluide en mouvement.');
  // The name is prefilled from the first line once React has re-rendered.
  const courseName=page.getByLabel('Nom du cours');
  for(let attempt=0;attempt<50&&await courseName.inputValue()!=='Pression des fluides';attempt++)await page.waitForTimeout(50);
  assert.equal(await courseName.inputValue(),'Pression des fluides','the name is prefilled from the first line');
  await page.getByLabel('Domaine').selectOption('new');
  await page.getByLabel('Nom du nouveau domaine').fill('Physique créée');
  await page.getByText(/transmis à l’IA.*vaut accord/).waitFor();
  await page.getByRole('button',{name:'Créer le cours'}).click();
  await page.getByRole('heading',{name:'Relire le cours proposé'}).waitFor({timeout:20000});
  assert.equal(modelInputs.length,1,'one plan request');
  // Everything selected by default, with its origin.
  const boxes=page.getByRole('checkbox');
  assert.ok(await boxes.count()>=4);
  for(const box of await boxes.all())assert.equal(await box.isChecked(),true);
  await page.getByText('Proposé par l’IA, sans source').waitFor();
  await page.getByText(/^Du document « Pression des fluides »/).first().waitFor();
  await page.getByRole('checkbox',{name:'Gradient de pression fictif'}).waitFor();
  // Rename the first chapter, drop the generated one, and keep the choice after a reload.
  const firstChapter=page.getByRole('textbox',{name:/^Nom du chapitre/}).first();
  await firstChapter.fill('Chapitre relu');
  await page.getByRole('checkbox',{name:'Garder le chapitre « Transition fictive générée »'}).uncheck();
  await page.reload();
  await page.getByRole('heading',{name:'Relire le cours proposé'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:/^Nom du chapitre/}).first().inputValue(),'Chapitre relu');
  assert.equal(await page.getByRole('checkbox',{name:'Garder le chapitre « Transition fictive générée »'}).isChecked(),false);
  await page.getByRole('button',{name:'Créer le cours'}).click();
  await page.waitForURL(/\/courses\/[^/?]+\?sectionId=/,{timeout:20000});
  const [,domainId,courseId]=/\/domains\/([^/]+)\/courses\/([^/?]+)/.exec(page.url());
  const nodes=(await call('GET',`/api/domains/${domainId}/courses/${courseId}/structure`)).json().nodes;
  assert.ok(nodes.some(node=>node.kind==='chapter'&&node.name==='Chapitre relu'));
  assert.ok(!nodes.some(node=>node.name==='Transition fictive générée'),'an unchecked chapter is not added');
  const sectionId=new URL(page.url()).searchParams.get('sectionId');
  const notions=(await call('GET',`/api/domains/${domainId}/courses/${courseId}/sections/${sectionId}/notions`)).json().notions;
  assert.deepEqual(notions.map(notion=>notion.name),['Gradient de pression fictif']);
  const sources=(await call('GET','/api/sources')).json().sources.filter(source=>/Pression des fluides/.test(source.context??''));
  assert.equal(sources.length,1,'the document is imported once and kept');
  assert.equal(await page.evaluate(()=>localStorage.getItem('knowledge.course-creation')),null,'the finished creation is forgotten');
});

test('Chrome revises today in one click, hides the menu during the session and ends with a summary (E16-US08)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin}=setup;
  await page.goto(origin+'/revision');
  const today=page.locator('.revision-today');
  await today.getByText('Révision du jour',{exact:true}).waitFor();
  const announced=Number((await today.locator('p').filter({hasText:/exercices? (?:adapté|variés)/}).textContent()).match(/^(\d+)/)[1]);
  assert.ok(announced>0,'the number of exercises is shown before starting');
  await today.getByRole('button',{name:'Réviser maintenant'}).click();
  const progress=page.getByRole('progressbar',{name:'Progression de la séance'});
  await progress.waitFor();
  assert.equal(await progress.getAttribute('aria-valuemax'),String(announced));
  assert.equal(await page.getByRole('navigation',{name:'Navigation principale'}).count(),0,'the menu is hidden during the session');
  for(let step=0;step<announced;step++){
    const flash=page.locator('.flashcard'),ordered=page.locator('.ordered-exercise');
    await flash.or(ordered).first().waitFor();
    if(await flash.count()){
      await flash.getByRole('button',{name:'Retourner la carte'}).click();
      await flash.getByRole('button',{name:step===0?'À revoir':'Je m’en souvenais'}).click();
    }else{
      await ordered.getByRole('button',{name:'Valider l’ordre'}).click();
      await ordered.getByRole('button',{name:/^(Continuer|Voir le bilan)$/}).click();
    }
    if(step+1<announced)await page.waitForFunction(value=>document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')===String(value),step+1);
  }
  const end=page.getByRole('region',{name:/Bien joué|Toutes les étoiles/});
  await end.waitFor();
  assert.ok(await page.getByRole('navigation',{name:'Navigation principale'}).count()>0,'the menu is back after the session');
  const review=end.getByRole('list',{name:'Notions à revoir'});
  if(await review.count()){
    await end.getByRole('button',{name:/^Revoir (ces notions|cette notion)$/}).click();
    await page.getByRole('heading',{name:/Récapitulatif/}).first().waitFor();
  }
});

test('Chrome lists AI proposals in one place, counts them and decides without leaving the list (E16-US05, E16-US11)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const course={kind:'course',domainId:records.domain.id,courseId:records.optics.course.id};
  const source={url:'https://example.org/optique',domain:'example.org',title:'Cours d’optique',dateKnown:false,sourceType:'article',reliabilityHint:.6,freshnessHint:null};
  const addition={id:randomUUID(),revision:1,target:course,origin:'deepen',framing:{subject:'Optique locale',infoType:'complement'},decision:'add',
    title:'Indice de réfraction',content:'L’indice mesure le ralentissement de la lumière.',reason:'Complète la loi de la réfraction.',confidence:.8,lowConfidence:false,
    relevance:{score:.8,link:.8,freshness:null,reliability:.6,pedagogy:.7},related:[],alreadyStudied:'no',sources:[source],status:'proposed',mode:'mock',
    newToReview:false,createdAt:'2026-12-10T10:00:00.000Z'};
  const notion=records.optics.notions[0];
  const annotation={id:randomUUID(),revision:1,type:'nuance',decision:'annotate',title:'Angle mesuré à la normale',passage:'L’angle se mesure.',
    explanation:'Préciser la référence de mesure.',reason:'Évite une confusion fréquente.',confidence:.7,lowConfidence:false,evidence:[],sources:[source],
    status:'proposed',mode:'llm',createdAt:'2026-12-11T10:00:00.000Z',
    target:{kind:'notion',domainId:records.domain.id,courseId:records.optics.course.id,sectionId:notion.sectionId,notionId:notion.id}};
  const patches=[];let additions=[addition],annotations=[annotation];
  await page.route(/\/api\/enrichments\?status=proposed$/,route=>route.fulfill({json:{additions}}));
  await page.route(/\/api\/critical-annotations\?status=proposed$/,route=>route.fulfill({json:{annotations}}));
  await page.route(/\/api\/(enrichments|critical-annotations)\/[0-9a-f-]+$/,async route=>{
    const body=route.request().postDataJSON();patches.push({url:route.request().url(),body});
    if(route.request().url().includes('/enrichments/')){additions=[];return route.fulfill({json:{addition:{...addition,...body,status:body.status??'modified',revision:2}}});}
    annotations=[];return route.fulfill({json:{annotation:{...annotation,status:body.status,revision:2}}});
  });
  await page.goto(origin+'/');
  const block=page.getByRole('region',{name:'2 propositions à traiter'});
  await block.waitFor();
  await page.getByRole('link',{name:/^Propositions.*2 en attente/}).filter({visible:true}).first().waitFor();
  await block.getByRole('link',{name:'Voir les propositions'}).click();
  await page.getByRole('heading',{name:'Propositions',level:1}).waitFor();
  await page.getByText('Résultats simulés.',{exact:true}).waitFor();
  const cards=page.locator('article.proposal');
  assert.equal(await cards.count(),2);
  assert.equal(await cards.first().getByRole('heading',{level:2}).textContent(),'Angle mesuré à la normale','newest first');
  await cards.nth(1).getByText('Simulé',{exact:true}).waitFor();
  await cards.nth(1).getByText(/Sciences synthétiques › Optique locale · source : Cours d’optique/).waitFor();
  await cards.first().getByRole('button',{name:'Accepter'}).click();
  await page.getByText('Acceptée : la remarque s’affiche dans la lecture.').waitFor();
  const enrichment=page.locator('article.proposal');
  await enrichment.getByRole('button',{name:'Modifier'}).click();
  await enrichment.getByLabel('Texte').fill('L’indice n = c / v mesure le ralentissement de la lumière.');
  await enrichment.getByRole('button',{name:'Enregistrer la modification'}).click();
  await page.getByText(/Modifiée et gardée/).waitFor();
  await page.getByText('Tout est traité.',{exact:true}).waitFor();
  assert.deepEqual(patches.map(item=>item.body),[
    {status:'validated',expectedRevision:1},
    {expectedRevision:1,title:'Indice de réfraction',content:'L’indice n = c / v mesure le ralentissement de la lumière.'},
  ]);
  await page.getByRole('link',{name:/^Propositions$/}).filter({visible:true}).first().waitFor();
});

test('Chrome shows progress as a themed path with level, streak, quests, badges and shop (E16-US09)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  await page.goto(origin+'/progres?courseId='+records.optics.course.id);
  await page.getByRole('heading',{name:'Progrès',level:1}).waitFor();
  const summary=page.getByRole('region',{name:'Résumé de tes progrès'});
  await summary.getByText(/^Niveau \d+$/).waitFor();
  await summary.getByText('Quêtes du jour',{exact:true}).waitFor();
  assert.match(await page.locator('.progress-page').getAttribute('data-theme'),/^classic$/);
  await page.getByRole('heading',{name:'Optique locale',level:2}).waitFor();
  const stations=page.locator('ol.progress-path > li');
  assert(await stations.count()>0,'each chapter is a step of the path');
  const current=page.locator('.progress-station.is-current');
  assert.equal(await current.count(),1,'one step says « tu es ici »');
  await current.getByText(/tu es ici/).waitFor();
  await current.getByRole('link',{name:/^(Commencer|Continuer|Relire)$/}).click();
  await page.waitForURL(/\/courses\/.+sectionId=/);
  await page.goto(origin+'/progres?courseId='+records.optics.course.id);
  await page.getByRole('link',{name:'Badges'}).click();
  await page.waitForURL(/tab=badges/);
  await page.getByRole('list',{name:'Badges'}).getByRole('listitem').first().waitFor();
  await page.getByRole('link',{name:'Boutique'}).click();
  await page.waitForURL(/tab=boutique/);
  await page.getByRole('link',{name:'Boutique'}).and(page.locator('[aria-current="page"]')).waitFor();

  // The theme changes words and colours, never the rules.
  await page.route(/\/api\/learning-preferences$/,route=>route.fulfill({json:{preferences:{startingLevel:null,goals:[],theme:'space',revision:3,updatedAt:null}}}));
  await page.goto(origin+'/progres?courseId='+records.optics.course.id);
  await page.locator('.progress-page[data-theme="space"]').waitFor();
  await page.getByRole('region',{name:'Résumé de tes progrès'}).getByText('Missions de bord',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Insignes'}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
});

test('Chrome lists documents in the library, opens the reading first and creates a course without a new import (E16-US10)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,dataDir}=setup;
  const store=await makeSourceStore(dataDir);
  const book=await store.create('grand-livre.pdf','',Buffer.from('%PDF-1.4\n'),{kind:'pdf',title:'Grand livre'});
  await store.save({...book,status:'ready',prepared:{fullText:'Premier chapitre. Second chapitre.',blocks:[
    {blockId:'b0001',kind:'chapter_title',text:'Premier chapitre',sourceRef:{page:1}},
    {blockId:'b0002',kind:'paragraph',text:'La lumière se propage en ligne droite.',sourceRef:{page:1}},
    {blockId:'b0003',kind:'chapter_title',text:'Second chapitre',sourceRef:{page:2}},
  ],tableOfContents:[{blockId:'b0001',kind:'chapter_title',title:'Premier chapitre',sourceRef:{page:1}},
    {blockId:'b0003',kind:'chapter_title',title:'Second chapitre',sourceRef:{page:2}}]}});
  const page2=await store.create('notes.txt','',Buffer.from('Notes'),{kind:'text',title:'Notes de cours'});
  await store.save({...page2,status:'ready',prepared:{fullText:'Notes',blocks:[{blockId:'n1',kind:'paragraph',text:'Notes'}],tableOfContents:[]}});
  const imports=[];
  page.on('request',req=>{if(req.method()==='POST'&&/\/api\/sources(\/(web|text|docx|image|media))?$/.test(new URL(req.url()).pathname))imports.push(req.url());});

  await page.goto(origin+'/bibliotheque?tab=documents');
  await page.getByRole('link',{name:'Documents'}).and(page.locator('[aria-current="page"]')).filter({visible:true}).first().waitFor();
  const grid=page.getByRole('list',{name:'Documents'});
  await grid.getByRole('article',{name:'grand-livre.pdf'}).getByText(/^PDF · /).waitFor();
  await page.getByLabel('Type de document').selectOption({label:'Texte'});
  await grid.getByRole('article',{name:'Notes de cours'}).waitFor();
  assert.equal(await grid.getByRole('article',{name:'grand-livre.pdf'}).count(),0,'the type filter hides the PDF');
  await page.getByRole('button',{name:'Effacer'}).click();
  await grid.getByRole('article',{name:'grand-livre.pdf'}).getByRole('link',{name:'grand-livre.pdf',exact:true}).click();

  await page.getByRole('heading',{name:'grand-livre.pdf',level:2}).waitFor();
  const outline=page.locator('#plan-source');
  await outline.getByText('Premier chapitre',{exact:true}).waitFor();
  const reading=await page.evaluate(()=>{
    const order=(selector)=>{const node=document.querySelector(selector);return node?[...document.querySelectorAll('#plan-source, .blocks, .book-study, .reader-study-title')].indexOf(node):-1;};
    return {outline:order('#plan-source'),blocks:order('.blocks'),study:order('.book-study')};
  });
  assert(reading.outline<reading.study&&reading.blocks<reading.study,'the reading and its table of contents come before the study tools');
  assert.equal(await page.getByText(/b000\d/).count(),0,'block ids are never shown');

  await page.getByText('Étudier comme un livre',{exact:true}).click();
  const steps=page.getByRole('list',{name:'Parcours du chapitre « Premier chapitre »'});
  await steps.getByText('Lire',{exact:false}).first().waitFor();
  await steps.getByRole('button',{name:'Se tester : Premier chapitre'}).waitFor();
  await steps.getByRole('button',{name:'Ajouter au cours : Premier chapitre'}).waitFor();

  await page.getByRole('link',{name:'Créer un cours avec ce document'}).click();
  await page.getByRole('heading',{name:'Créer un cours',level:1}).waitFor();
  await page.getByText(/À partir de/).getByText('« grand-livre.pdf »').waitFor();
  assert.equal(await page.getByLabel('Nom du cours').inputValue(),'Grand livre');
  assert.equal(await page.getByRole('radio',{name:'Un fichier'}).count(),0,'no new upload is offered');
  await page.getByRole('button',{name:'Créer le cours'}).click();
  await page.getByText(/Lecture du contenu · terminé/).waitFor();
  await page.getByText(/Ton cours est créé, sans plan|Relire le cours proposé|Analyse de sa structure/).first().waitFor();
  assert.deepEqual(imports,[],'the document is not imported a second time');
});

test('Chrome E16-US13/US14: editing a course opens its workshop, one tab per kind of work, kept in the address',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const {domain,optics}=records;
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/domains');
  // The domain list is a grid of cards: each course row offers reading and its workshop.
  const grid=page.getByRole('list',{name:'Liste des domaines'});
  await grid.getByRole('link',{name:'Lire le cours Optique locale',exact:true}).waitFor();
  await grid.getByRole('link',{name:'Ouvrir l’atelier du cours Optique locale',exact:true}).click();
  const workshop=page.getByRole('region',{name:'Optique locale',exact:true});
  await workshop.getByRole('heading',{name:'Optique locale',level:1}).waitFor();
  assert.equal(await page.getByRole('list',{name:'Liste des domaines'}).count(),0,'the workshop shows only this course');
  assert.equal(await workshop.getByRole('link',{name:'Lire ce cours'}).getAttribute('href'),'/domains/'+domain.id+'/courses/'+optics.course.id);
  assert.equal(await workshop.getByRole('link',{name:'Réviser ce cours'}).getAttribute('href'),'/revision?courseId='+optics.course.id);
  const tabs=workshop.getByRole('tablist',{name:'Atelier du cours'});
  assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(),['Plan','Sources','IA','Infos et tags','Paramètres']);
  const plan=tabs.getByRole('tab',{name:'Plan'});
  assert.equal(await plan.getAttribute('aria-selected'),'true');
  await workshop.getByRole('region',{name:'Structure du cours « Optique locale »'}).waitFor();
  // Keyboard: arrows move between tabs and the choice goes into the address.
  await plan.focus();
  await page.keyboard.press('ArrowRight');
  const sources=tabs.getByRole('tab',{name:'Sources'});
  await page.waitForURL(url=>url.searchParams.get('tab')==='sources');
  assert.equal(await sources.getAttribute('aria-selected'),'true');
  assert.equal(await sources.evaluate(el=>el===document.activeElement),true);
  await workshop.getByRole('link',{name:'Importer une source pour ce cours'}).waitFor();
  await page.keyboard.press('End');
  await page.waitForURL(url=>url.searchParams.get('tab')==='parametres');
  // Deletion stays apart, in the sensitive zone at the bottom of « Paramètres ».
  const danger=workshop.getByRole('region',{name:'Zone sensible'});
  await danger.getByRole('button',{name:'Supprimer le cours « Optique locale »',exact:true}).waitFor();
  await workshop.getByRole('button',{name:'Déplacer le cours : Optique locale'}).waitFor();
  assert.equal(await workshop.getByRole('button',{name:/Supprimer le cours/}).count(),1);
  await page.reload();
  assert.equal(await tabs.getByRole('tab',{name:'Paramètres'}).getAttribute('aria-selected'),'true','the tab survives a reload');
  await tabs.getByRole('tab',{name:'Plan'}).click();
  await page.waitForURL(url=>!url.searchParams.has('tab'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  // The breadcrumb leads back to the domain grid.
  await page.getByRole('navigation',{name:'Fil d’Ariane'}).getByRole('link',{name:domain.name,exact:true}).click();
  await page.getByRole('list',{name:'Liste des domaines'}).waitFor();
});

test('Chrome splits revision into four tabs and revises a planned course in one action (E16-US15)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const writes=[];
  page.on('request',req=>{if(req.method()==='POST'&&req.url().includes('/api/revision/'))writes.push(req.url());});
  await page.goto(origin+'/revision');
  const tabs=page.getByRole('tablist',{name:'Révision'});
  for(const name of ['Aujourd’hui','Planning','Sur mesure','Historique'])await tabs.getByRole('tab',{name}).waitFor();
  await tabs.getByRole('tab',{name:'Aujourd’hui',selected:true}).waitFor();
  await page.locator('.revision-today').getByText('Révision du jour',{exact:true}).waitFor();
  assert.equal(await page.locator('.revision-form').isVisible(),false,'the custom form waits in its own tab');
  await tabs.getByRole('tab',{name:'Aujourd’hui'}).focus();
  await page.keyboard.press('ArrowRight');
  await tabs.getByRole('tab',{name:'Planning',selected:true}).waitFor();
  await page.waitForURL(/tab=planning/);
  const exam=page.getByRole('button',{name:'Préparer un examen'});
  assert.equal(await exam.getAttribute('aria-expanded'),'false');
  assert.equal(await page.getByRole('region',{name:'Avant examen'}).count(),0,'the exam tool stays folded');
  await exam.click();
  await page.getByRole('region',{name:'Avant examen'}).waitFor();
  const course=records.optics.course.name;
  const review=page.getByRole('button',{name:new RegExp('^Réviser '+course+' \\(\\d+ notions? à (?:revoir|découvrir)[^)]*\\)$')});
  await review.click();
  await tabs.getByRole('tab',{name:'Sur mesure',selected:true}).waitFor();
  assert.equal(await page.locator('#revision-course').inputValue(),records.optics.course.id);
  assert.ok(await page.getByRole('group',{name:'Notions disponibles'}).getByRole('checkbox',{checked:true}).count()>0);
  assert.equal(writes.length,0,'choosing a course to revise starts nothing');
  await page.goto(origin+'/revision?tab=historique');
  await tabs.getByRole('tab',{name:'Historique',selected:true}).waitFor();
  await page.getByRole('heading',{name:'Terminées récemment'}).waitFor();
});

test('Chrome shows a notion text first, four tabs without folded bars, relation cards and an edit drawer (E16-US16)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin,records}=setup;
  const {domain,optics}=records;
  const notion=optics.notions[0];
  await page.goto(origin+'/domains/'+domain.id+'/courses/'+optics.course.id+'/sections/'+notion.sectionId+'/notions/'+notion.id);
  await page.getByRole('heading',{name:notion.name,exact:true,level:1}).waitFor();
  const tabs=page.getByRole('tablist',{name:'Autour de la notion'});
  for(const name of ['S’exercer','Liens','Notes et sources','Générer'])await tabs.getByRole('tab',{name}).waitFor();
  await page.getByRole('region',{name:'Statuts d’apprentissage'}).waitFor();
  const folded=async()=>page.locator('.linked-notion details:not(details details)').evaluateAll(nodes=>nodes.filter(node=>node.offsetParent!==null).length);
  assert.equal(await folded(),0,'no folded bar on the default view');
  await tabs.getByRole('tab',{name:'Liens'}).click();
  await page.waitForURL(/tab=liens/);
  await page.getByRole('region',{name:'Prérequis',exact:true}).waitFor();
  await page.getByRole('region',{name:'Ensuite',exact:true}).waitFor();
  await tabs.getByRole('tab',{name:'Notes et sources'}).click();
  await page.getByRole('textbox',{name:'Texte de la note'}).waitFor();
  const edit=page.getByRole('button',{name:'Modifier la notion'});
  await edit.click();
  const drawer=page.getByRole('complementary',{name:'Modifier « '+notion.name+' »'});
  await drawer.getByLabel('Nom de la notion').waitFor();
  assert.equal(await edit.getAttribute('aria-expanded'),'true');
  await page.keyboard.press('Escape');
  await drawer.waitFor({state:'hidden'});
  assert.equal(await edit.evaluate(node=>node===document.activeElement),true,'focus returns to « Modifier la notion »');
});

test('Chrome lays out settings in sections with illustrated choices and no short drop-down list (E16-US17)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin}=setup;
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/reglages');
  const sections=page.getByRole('tablist',{name:'Sections des réglages'});
  for(const name of ['Apparence','Apprentissage','Révision','Mon espace','Avancé']){
    await sections.getByRole('tab',{name}).click();
    await sections.getByRole('tab',{name,selected:true}).waitFor();
    await page.locator('.settings-pane:not([hidden]) .card').first().waitFor();
    if(name==='Apprentissage'||name==='Révision')await page.locator('.settings-pane:not([hidden]) .ws-tile').first().waitFor();
    const short=await page.locator('.settings-pane:not([hidden]) select').evaluateAll(nodes=>nodes.filter(node=>node.options.length<6).length);
    assert.equal(short,0,'no drop-down list for fewer than six options in '+name);
    const silent=await page.locator('.settings-pane:not([hidden]) .ws-tile').evaluateAll(nodes=>nodes.filter(node=>!node.querySelector('.ws-tile-hint')?.textContent?.trim()).length);
    assert.equal(silent,0,'every tile says what it changes in '+name);
  }
  await page.waitForURL(/section=avance/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.goto(origin+'/reglages');
  const theme=tiles(page,'Thème');
  await choose(theme,'dark');
  assert.equal(await chosen(theme),'dark');
});

test('Chrome imports from one drop zone that recognises the format and reads a document full width (E16-US19)',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {page,origin}=setup;
  const {makePdf}=await import('../../../tests/fixtures/pdf.mjs');
  await page.goto(origin+'/sources');
  const ways=page.getByRole('group',{name:'Je veux importer'});
  for(const name of ['Fichier','Page web','Texte brut'])await ways.getByRole('radio',{name,exact:true}).waitFor();
  assert.equal(await page.getByRole('group',{name:'Format de la source'}).count(),0,'no format to pick by hand');
  const file=page.getByLabel('Fichier à importer',{exact:true});
  await file.setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('x')});
  await page.getByText(/Ce format n’est pas pris en charge/).waitFor();
  await file.setInputFiles({name:'Lumière - document fictif.pdf',mimeType:'application/pdf',buffer:makePdf([['Chapter 1 - Light','A synthetic ray.']])});
  await page.getByText('PDF reconnu',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Importer le PDF',exact:true}).click();
  await page.getByRole('heading',{name:'Lumière - document fictif.pdf',exact:true}).waitFor();
  assert.equal(await page.locator('.sources-reading .reader').count(),1);
  assert.equal(await page.locator('.sources-home').isVisible(),false,'the document reads full width, without the import or the list beside it');
  await page.getByRole('link',{name:'Importer ou choisir un document'}).click();
  const recent=page.getByRole('region',{name:'Derniers documents'});
  await recent.getByRole('link',{name:/Lumière - document fictif\.pdf/}).waitFor();
  assert.equal(await recent.getByRole('link',{name:/^Tous les documents/}).getAttribute('href'),'/bibliotheque?tab=documents');
});
