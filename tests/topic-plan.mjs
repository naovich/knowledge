/* E3-US01 first slice acceptance: read-only S3 mock preview from a synthetic topic. Loopback services only. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const url=new URL(value);
  assert(url.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(url.hostname)&&!url.username&&!url.password);
  return url.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000),suffix=randomUUID().slice(0,8);

async function json(path,want,method='GET',body){
  const response=await fetch(api+path,{method,redirect:'error',signal:AbortSignal.timeout(timeout),
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}

const domain=(await json('/api/domains',201,'POST',{name:'Sujets E3-US01 '+suffix})).domain;
const courseRoot='/api/domains/'+domain.id+'/courses';
const course=(await json(courseRoot,201,'POST',{name:'Cours sujet '+suffix,level:'beginner'})).course;
const otherCourse=(await json(courseRoot,201,'POST',{name:'Autre cours '+suffix,level:'advanced'})).course;
const structure=courseRoot+'/'+course.id+'/structure';
const structureBefore=await json(structure,200);
const sourcesBefore=await json('/api/sources',200);

const channel=process.env.KNOWLEDGE_BROWSER_CHANNEL;
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:channel?{channel}:{})});
console.log('Navigateur : '+browser.browserType().name()+' '+browser.version()+(channel?' (canal '+channel+')':''));
const session=await browser.newContext();
await session.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const topicBodies=[],otherWrites=[];
  page.on('request',request=>{
    const pathname=new URL(request.url()).pathname;
    if(request.method()==='GET'||!pathname.startsWith('/api/'))return;
    if(pathname.endsWith('/plan-proposals/s3-mock/topic'))topicBodies.push(request.postDataJSON());
    else otherWrites.push(request.method()+' '+pathname);
  });
  async function openPlan(target=course){
    // E16-US13: each course is edited in its own workshop; switching course goes back through the domain grid.
    const current=new URL(page.url()).searchParams.get('courseId');
    if(current!==target.id){
      if(current)await page.getByRole('navigation',{name:'Fil d’Ariane'}).getByRole('link',{name:domain.name,exact:true}).click();
      await page.getByRole('link',{name:'Ouvrir l’atelier du cours '+target.name,exact:true}).first().click();
      await page.waitForURL(url=>url.searchParams.get('courseId')===target.id);
    }
    const courseCard=page.getByRole('region',{name:target.name,exact:true});
    const planToggle=courseCard.getByRole('button',{name:/^(Préparer un plan depuis des sources|Masquer le brouillon de plan)$/});
    if(await planToggle.getAttribute('aria-expanded')==='false')await planToggle.click();
    const panel=courseCard.getByRole('region',{name:'Préparer un plan depuis des sources'});
    return {panel,planToggle,topic:panel.getByRole('region',{name:'Préparer un plan depuis un sujet'})};
  }

  await page.goto(web+'/domains');
  let {panel,topic}=await openPlan();
  // The existing multi-source workflow stays present and unchanged next to the topic slice.
  await expect(panel.getByText('Plan automatique, sans IA.',{exact:false})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Créer la prévisualisation du plan'})).toBeVisible();
  await expect(panel.getByRole('button',{name:/^(Créer un plan de démonstration|Mode démonstration désactivé|Vérification du mode démonstration…)$/})).toBeVisible();
  await expect(topic.getByText('Mode démonstration, sans IA.',{exact:false})).toBeVisible();
  await expect(topic.getByText(/Aucun document n’est lu/)).toBeVisible();
  const previewButton=topic.getByRole('button',{name:'Prévisualiser depuis ce sujet'});
  await expect(previewButton).toBeEnabled();
  assert.equal(topicBodies.length,0,'opening the course never calls S3');

  // Client-side bounds: nothing is sent until topic, objective and level are valid.
  await previewButton.click();
  await expect(topic.getByRole('alert')).toContainText('Indique un sujet précis');
  await topic.getByLabel('Sujet',{exact:true}).fill('Marées synthétiques '+suffix);
  await previewButton.click();
  await expect(topic.getByRole('alert')).toContainText('Décris l’objectif');
  await topic.getByLabel('Objectif d’apprentissage').fill('Expliquer un cycle de marée synthétique sans source.');
  await previewButton.click();
  await expect(topic.getByRole('alert')).toContainText('Choisis explicitement le niveau cible');
  assert.equal(topicBodies.length,0,'invalid input is never sent');
  await topic.getByLabel('Niveau cible de l’aperçu').selectOption('intermediate');
  const topicField=topic.getByLabel('Sujet',{exact:true}),objectiveField=topic.getByLabel('Objectif d’apprentissage');
  await topicField.fill('Mathématiques');
  await objectiveField.fill('Comprendre les bases.');
  await previewButton.click();
  const question=topic.getByRole('heading',{name:'Par quelle partie du sujet veux-tu commencer ?'});
  await expect(question).toBeFocused();
  assert.equal(topicBodies.length,0,'asking for detail does not call S3');
  await expect(topic.getByRole('button',{name:'Garder cet objectif et prévisualiser'})).toBeEnabled();
  await topic.getByRole('button',{name:'Préciser mon objectif'}).click();
  await expect(objectiveField).toBeFocused();
  await expect(question).toHaveCount(0);
  await topicField.fill('Marées synthétiques '+suffix);
  await objectiveField.fill('Expliquer un cycle de marée synthétique sans source.');
  await previewButton.click();

  const preview=topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'});
  await expect(preview.getByText('Mode démonstration, sans IA · Simulation en lecture seule · Niveau Intermédiaire')).toBeVisible();
  await expect(preview.getByText('Sujet : Marées synthétiques '+suffix)).toBeVisible();
  await expect(preview.getByText(/contenu simulé, sans aucun document/)).toBeVisible();
  const steps=preview.locator('ol > li');
  const stepCount=await steps.count();
  assert.ok(stepCount>0,'the preview contains steps');
  await expect(preview.getByText('Origine : simulée sans document (mode démonstration).')).toHaveCount(stepCount);
  await expect(preview.getByText(/Provenance|bloc |page /)).toHaveCount(0);
  await expect(preview.locator('a')).toHaveCount(0);
  await expect(preview.getByRole('button',{name:/Intégrer|Conserver/})).toHaveCount(0);
  await expect(preview.getByText(/ajouter séparément son ébauche au cours, sans source/)).toBeVisible();
  const originalTitle=await preview.getByLabel('Titre de l’aperçu').inputValue();
  assert.match(originalTitle,new RegExp('intermediate learning plan: Marées synthétiques '+suffix));
  assert.deepEqual(topicBodies,[{topic:'Marées synthétiques '+suffix,objective:'Expliquer un cycle de marée synthétique sans source.',targetLevel:'intermediate'}]);

  // Local editing, with confirmation before regeneration replaces edits.
  await preview.getByLabel('Titre de l’aperçu').fill('Aperçu relu '+suffix);
  await expect(topic.getByRole('status')).toContainText('Modifications locales non conservées');
  const downloading=page.waitForEvent('download');
  await preview.getByRole('button',{name:'Télécharger l’aperçu en texte'}).click();
  const file=await downloading;
  assert.equal(file.suggestedFilename(),'knowledge-plan-sans-source.txt');
  const exported=await readFile(await file.path(),'utf8');
  assert.match(exported,new RegExp('Aperçu relu '+suffix));
  assert.match(exported,/Aperçu simulé, sans source/);
  assert.match(exported,/Niveau cible : Intermédiaire/);
  assert.equal(topicBodies.length,1,'export never submits the new local draft');
  assert.deepEqual(otherWrites,[]);
  await preview.getByRole('button',{name:'Régénérer l’aperçu'}).click();
  await topic.getByRole('button',{name:'Garder l’aperçu actuel'}).click();
  await expect(preview.getByLabel('Titre de l’aperçu')).toHaveValue('Aperçu relu '+suffix);
  assert.equal(topicBodies.length,1,'keeping the edited preview sends nothing');
  await preview.getByRole('button',{name:'Régénérer l’aperçu'}).click();
  await topic.getByRole('button',{name:'Remplacer l’aperçu modifié'}).click();
  await expect(preview.getByLabel('Titre de l’aperçu')).toHaveValue(originalTitle);
  assert.equal(topicBodies.length,2);

  // Cancel an in-flight request: the previous preview is kept.
  let releaseSlow;
  await page.route('**/plan-proposals/s3-mock/topic',async route=>{
    await new Promise(resolve=>{releaseSlow=resolve;});
    await route.continue().catch(()=>{});
  });
  await topic.getByLabel('Niveau cible de l’aperçu').selectOption('expert');
  await previewButton.click();
  await topic.getByRole('button',{name:'Annuler la demande'}).click();
  await expect(topic.getByRole('status')).toContainText('Demande annulée. L’aperçu précédent est conservé.');
  await expect(preview.getByText(/Niveau Intermédiaire/)).toBeVisible();
  releaseSlow?.();
  await page.unroute('**/plan-proposals/s3-mock/topic');

  // Unknown or forged responses never produce output.
  await preview.getByRole('button',{name:'Supprimer l’aperçu'}).click();
  await expect(preview).toHaveCount(0);
  await expect(topic.getByRole('status')).toContainText('Aperçu depuis le sujet supprimé');
  const forged=async(body,status=200)=>{
    await page.route('**/plan-proposals/s3-mock/topic',route=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}));
    await previewButton.click();
    await expect(topic.getByRole('alert')).toContainText(/réponse inattendue|indisponible/);
    await expect(preview).toHaveCount(0);
    await page.unroute('**/plan-proposals/s3-mock/topic');
  };
  const forgedProposal={schemaVersion:1,proposalKind:'s3-mock-topic-preview',executionMode:'mock',disclosure:'S3 mock — pas une IA',
    readOnly:true,origin:'generated_without_source',courseId:course.id,courseRevision:course.revision,targetLevel:'expert',
    topic:'Marées synthétiques '+suffix,objective:'Expliquer un cycle de marée synthétique sans source.',title:'Faux',
    modules:[{id:'m',title:'M',items:[{id:'i',title:'I',description:'D',provenance:'generated',refs:[{sourceId:'invente',blockId:'b1'}]}]}],warnings:[]};
  await forged({proposal:forgedProposal});
  await forged({proposal:{...forgedProposal,sourceIds:['invente']}});
  await forged({proposal:{...forgedProposal,targetLevel:'beginner'}});
  await forged({plan:'inconnu'});
  await forged({error:{code:'S3_UNAVAILABLE',message:'x'}},503);

  // Disabled capability: the button is disabled and nothing can be sent.
  await page.route('**/plan-proposals/s3-mock',route=>route.request().method()==='GET'
    ?route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({enabled:false,mode:'off',disclosure:'S3 mock — pas une IA'})})
    :route.continue());
  await page.reload();
  ({topic}=await openPlan());
  await expect(topic.getByRole('button',{name:'Mode démonstration désactivé'})).toBeDisabled();
  await page.unroute('**/plan-proposals/s3-mock');

  // Without an explicit save, reload shows no preview and stores nothing.
  await page.reload();
  ({topic}=await openPlan());
  await expect(topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'})).toHaveCount(0);
  const storedKeys=await page.evaluate(()=>Object.keys(localStorage));
  assert.equal(storedKeys.some(key=>/topic|sujet/i.test(key)),false,'unsaved previews are never persisted');

  // Switch course while the first answer is in flight: no late preview or draft can enter the second panel.
  const first=await openPlan();
  await first.topic.getByLabel('Sujet',{exact:true}).fill('Sujet du premier cours '+suffix);
  await first.topic.getByLabel('Objectif d’apprentissage').fill('Observer la séparation entre deux cours.');
  await first.topic.getByLabel('Niveau cible de l’aperçu').selectOption('intermediate');
  let held,release;const didHold=new Promise(resolve=>{held=resolve;});
  const firstRoute='**'+courseRoot+'/'+course.id+'/plan-proposals/s3-mock/topic';
  await page.route(firstRoute,async route=>{
    await new Promise(resolve=>{release=resolve;held();});
    await route.continue().catch(()=>{});
  });
  await first.topic.getByRole('button',{name:'Prévisualiser depuis ce sujet'}).click();
  await didHold;
  await first.planToggle.click();
  const second=await openPlan(otherCourse);
  await expect(second.topic.getByLabel('Sujet',{exact:true})).toHaveValue('');
  await expect(second.topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'})).toHaveCount(0);
  release();
  await page.unroute(firstRoute);
  await second.topic.getByLabel('Sujet',{exact:true}).fill('Sujet du deuxième cours '+suffix);
  await second.topic.getByLabel('Objectif d’apprentissage').fill('Décrire uniquement ce sujet du deuxième cours.');
  await second.topic.getByLabel('Niveau cible de l’aperçu').selectOption('advanced');
  await second.topic.getByRole('button',{name:'Prévisualiser depuis ce sujet'}).click();
  await expect(second.topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'})
    .getByText('Sujet : Sujet du deuxième cours '+suffix,{exact:true})).toBeVisible();

  const sentBeforeOverride=topicBodies.length;
  await second.topic.getByLabel('Sujet',{exact:true}).fill('Mathématiques');
  await second.topic.getByLabel('Objectif d’apprentissage').fill('Comprendre les bases.');
  await second.topic.getByRole('button',{name:'Prévisualiser depuis ce sujet'}).click();
  await expect(second.topic.getByRole('heading',{name:'Par quelle partie du sujet veux-tu commencer ?'})).toBeFocused();
  assert.equal(topicBodies.length,sentBeforeOverride,'the local question never submits the updated objective');
  await second.topic.getByRole('button',{name:'Garder cet objectif et prévisualiser'}).click();
  await expect(second.topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'}).getByText('Sujet : Mathématiques',{exact:true})).toBeVisible();
  assert.equal(topicBodies.length,sentBeforeOverride+1);
  assert.deepEqual(topicBodies.at(-1),{topic:'Mathématiques',objective:'Comprendre les bases.',targetLevel:'advanced'});

  const beforeLocalDraft=topicBodies.length;
  const localPreview=second.topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'});
  await localPreview.getByLabel('Titre de l’aperçu').fill('Brouillon relu '+suffix);
  await localPreview.getByRole('button',{name:'Enregistrer le brouillon sur cet appareil'}).click();
  await expect(second.topic.getByRole('status')).toContainText('Brouillon enregistré dans ce navigateur uniquement');
  await page.reload();
  const isolated=await openPlan(course);
  await expect(isolated.topic.getByRole('button',{name:'Reprendre le brouillon enregistré'})).toHaveCount(0);
  await isolated.planToggle.click();
  const reopened=await openPlan(otherCourse);
  await expect(reopened.topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'})).toHaveCount(0);
  await reopened.topic.getByRole('button',{name:'Reprendre le brouillon enregistré'}).click();
  const restored=reopened.topic.getByRole('region',{name:'Plan de démonstration depuis le sujet'});
  await expect(restored.getByLabel('Titre de l’aperçu')).toHaveValue('Brouillon relu '+suffix);
  await restored.getByLabel('Titre de l’aperçu').fill('Aperçu modifié dans cet onglet');
  await page.evaluate(()=>{
    const key=Object.keys(localStorage).find(key=>key.startsWith('knowledge.topic-plan-preview.v1:'));
    const o=JSON.parse(localStorage.getItem(key));o.title='Dernière version dans l’autre onglet';
    localStorage.setItem(key,JSON.stringify(o));
  });
  const saveDraft=restored.getByRole('button',{name:'Enregistrer le brouillon sur cet appareil'});
  await saveDraft.click();
  await expect(reopened.topic.getByRole('alert')).toContainText('Le brouillon a changé dans un autre onglet');
  await expect(saveDraft).toBeDisabled();
  await reopened.topic.getByRole('button',{name:'Remplacer l’aperçu modifié par le brouillon enregistré'}).click();
  await expect(restored.getByLabel('Titre de l’aperçu')).toHaveValue('Dernière version dans l’autre onglet');
  await reopened.topic.getByRole('button',{name:'Supprimer le brouillon enregistré'}).click();
  await reopened.topic.getByRole('button',{name:'Confirmer la suppression du brouillon'}).click();
  assert.equal((await page.evaluate(()=>Object.keys(localStorage))).some(key=>key.startsWith('knowledge.topic-plan-preview.v1:')),false);
  assert.equal(topicBodies.length,beforeLocalDraft,'explicit save, resume and delete never contact S3');

  assert.deepEqual(otherWrites,[],'the topic slice issues no other write (no source, structure, S2 or apply call)');
  assert.deepEqual(await json(structure,200),structureBefore,'the course structure is unchanged');
  assert.deepEqual((await json(courseRoot,200)).courses.slice().sort((a,b)=>a.id.localeCompare(b.id)),[course,otherCourse].sort((a,b)=>a.id.localeCompare(b.id)),'no course is created or modified');
  assert.deepEqual(await json('/api/sources',200),sourcesBefore,'no source is created or modified');
  const otherStructure=courseRoot+'/'+otherCourse.id+'/structure';
  const empty=await json(otherStructure,200);
  const reviewButton=restored.getByRole('button',{name:'Préparer l’ajout au cours'});
  await reviewButton.click();
  const review=restored.getByRole('region',{name:'Vérifier l’ébauche sans source'});
  await expect(review.getByRole('heading')).toBeFocused();
  await review.getByRole('button',{name:'Annuler l’ajout'}).click();
  assert.deepEqual(await json(otherStructure,200),empty);
  await reviewButton.click();
  const request=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/structure/apply-topic'));
  await review.getByRole('button',{name:'Confirmer l’ajout sans source'}).click();
  const submitted=await request;
  await expect(restored.getByRole('link',{name:'Ouvrir le plan du cours'})).toBeVisible();
  const introduced=await json(otherStructure,200);
  assert(introduced.nodes.length>0);
  assert(introduced.nodes.every(node=>node.kind!=='section'&&node.origin.kind==='local-topic-skeleton'&&node.origin.refs.length===0));
  const recovered=await json(otherStructure+'/apply-topic',200,'POST',submitted.postDataJSON());
  assert.equal(recovered.replayed,true);
  assert.deepEqual(await json(otherStructure,200),introduced);
  assert.deepEqual(await json(structure,200),structureBefore);
  assert.deepEqual(await json('/api/sources',200),sourcesBefore);
  assert.equal(topicBodies.length,beforeLocalDraft);
  assert.deepEqual(otherWrites,['POST '+otherStructure+'/apply-topic']);
  console.log('Chrome E3-US01 : aperçu S3 mock depuis un sujet, lecture seule, sans source ; bornes, annulation, réponses invalides, désactivation et enregistrement explicite et reprise locale vérifiés.');
}finally{
  await session.close();await browser.close();
}
