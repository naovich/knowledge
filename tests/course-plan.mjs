/* E3-US02 preview acceptance: disposable loopback services and synthetic text only. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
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

const source=(await json('/api/sources/text',201,'POST',{
  title:'Source synthétique '+suffix,
  text:'Orbites et saisons\n\nUne orbite décrit le mouvement périodique d’un corps.\n\nLes saisons dépendent de l’inclinaison de l’axe.',
})).source;
assert.equal(source.status,'ready');
const secondSource=(await json('/api/sources/text',201,'POST',{
  title:'Seconde source synthétique '+suffix,
  text:'Lumière et climat\n\nLa lumière reçue dépend de la géométrie orbitale.\n\nLe climat répond à plusieurs cycles.',
})).source;
assert.equal(secondSource.status,'ready');
const domain=(await json('/api/domains',201,'POST',{name:'Astronomie E3 '+suffix})).domain;
const courseRoot='/api/domains/'+domain.id+'/courses';
const course=(await json(courseRoot,201,'POST',{name:'Cours E3 '+suffix,level:'beginner'})).course;
const structure=courseRoot+'/'+course.id+'/structure';
assert.deepEqual((await json(structure,200)).nodes,[]);

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
await session.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  let semanticPosts=0,s3Posts=0,acceptedApplyBody;
  page.on('request',request=>{
    if(request.method()==='POST'&&/\/(summary|concept-candidates)$/.test(new URL(request.url()).pathname))semanticPosts++;
    if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/plan-proposals/s3-mock'))s3Posts++;
  });
  page.on('response',response=>{
    const request=response.request();
    if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/structure/apply-draft')&&response.status()===201)
      acceptedApplyBody=request.postDataJSON();
  });
  async function openPlan(){
    // E16-US13: a course is edited in its own workshop, reached from its row in the domain grid.
    if(!new URL(page.url()).searchParams.get('courseId'))await page.getByRole('link',{name:'Ouvrir l’atelier du cours '+course.name,exact:true}).first().click();
    const courseCard=page.getByRole('region',{name:course.name,exact:true});
    await courseCard.getByRole('tab',{name:'Plan'}).click();
    const planToggle=courseCard.getByRole('button',{name:/^(Préparer un plan depuis des sources|Masquer le brouillon de plan)$/});
    if(await planToggle.getAttribute('aria-expanded')==='false')await planToggle.click();
    return {courseCard,panel:courseCard.getByRole('region',{name:'Préparer un plan depuis des sources'})};
  }

  await page.goto(web+'/');
  await expect(page.getByRole('heading',{name:'Bonjour',exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Navigation principale'}).first().getByRole('link',{name:'Bibliothèque',exact:true}).click();
  await expect(page).toHaveURL(/\/bibliotheque$/);
  await page.getByRole('link',{name:'Modifier la bibliothèque',exact:true}).click();
  await expect(page).toHaveURL(/\/domains$/);
  await expect(page.getByRole('navigation',{name:'Portfolio'}).getByRole('link',{name:'Sources'})).toHaveCount(0);
  let {courseCard,panel}=await openPlan();
  await expect(panel.getByText('Plan automatique, sans IA.',{exact:false})).toBeVisible();
  await expect(panel.getByText('Brouillon modifiable',{exact:false})).toHaveCount(0);
  assert.equal(semanticPosts,0,'Opening the course must not trigger S2 generation');
  assert.equal(s3Posts,0,'Opening the course must not trigger S3 generation');

  await courseCard.getByRole('tab',{name:'Documents'}).click();
  await courseCard.getByRole('link',{name:'Importer une source pour ce cours'}).click();
  await expect(page).toHaveURL(new RegExp('/sources\\?'));
  await expect(page.getByLabel('Contexte pédagogique')).toHaveValue(domain.name+' · '+course.name);
  await expect(page.getByText(/n’est pas rattaché au cours pour autant/)).toBeVisible();
  await page.getByRole('link',{name:'Retour au cours'}).click();
  ({courseCard,panel}=await openPlan());
  await expect(panel).toBeVisible();

  await panel.getByLabel(new RegExp('Source synthétique '+suffix)).check();
  await panel.getByLabel(new RegExp('Seconde source synthétique '+suffix)).check();
  await panel.getByLabel('Niveau cible de la proposition').selectOption('advanced');
  await panel.getByRole('button',{name:'Créer la prévisualisation du plan'}).click();
  await expect(panel.getByText('Plan automatique modifiable · Niveau Avancé · sans IA')).toBeVisible();
  const modules=panel.locator('.course-plan-module');
  await expect(modules).toHaveCount(2);
  await expect(modules.nth(0).getByLabel('Module 1')).toHaveValue('Module 1 — Source synthétique '+suffix);
  await expect(modules.nth(1).getByLabel('Module 2')).toHaveValue('Module 2 — Seconde source synthétique '+suffix);
  await expect(panel.getByText('Provenance :',{exact:false}).first()).toBeVisible();
  await expect(panel.getByText(/bloc b\d{4,}/)).toHaveCount(0); // E16-US12: no technical block ids on screen
  await expect(panel.getByText('Rien n’a été ajouté à la structure du cours.')).toBeVisible();
  assert.equal(semanticPosts,0,'The deterministic preview only reads existing S2 artifacts');
  assert.equal(s3Posts,0,'The deterministic preview must not call S3');
  await panel.getByRole('button',{name:'Créer un plan de démonstration'}).click();
  const s3Preview=panel.getByRole('region',{name:'Plan de démonstration modifiable'});
  await expect(s3Preview.getByText('Mode démonstration, sans IA',{exact:false}).first()).toBeVisible();
  await expect(s3Preview.getByText(/reste séparé du plan automatique/)).toBeVisible();
  await expect(s3Preview.locator('.course-plan-module')).toHaveCount(1);
  await expect(s3Preview.getByText(new RegExp('Source synthétique S3|Source synthétique '+suffix)).first()).toBeVisible();
  await s3Preview.getByLabel('Titre du plan de démonstration').fill('Prévisualisation S3 relue '+suffix);
  await expect(s3Preview.getByRole('button',{name:'Intégrer le plan',exact:true})).toBeDisabled();
  await expect(panel.getByRole('button',{name:'Vérifier l’intégration'})).toHaveCount(1);
  assert.equal(s3Posts,1,'S3 must run only after its explicit button');
  assert.equal(semanticPosts,0,'S3 wiring must not auto-generate S2 artifacts');
  await page.route('**/api/sources/'+secondSource.id,route=>route.fulfill({
    status:404,contentType:'application/json',body:JSON.stringify({error:{code:'SOURCE_NOT_FOUND'}}),
  }),{times:1});
  await panel.getByRole('button',{name:'Créer la prévisualisation du plan'}).click();
  await expect(panel.getByText(new RegExp('désélectionnées.*Seconde source synthétique '+suffix))).toBeVisible();
  await expect(panel.getByLabel(new RegExp('Seconde source synthétique '+suffix))).not.toBeChecked();
  const edited='Plan relu '+suffix;
  await panel.getByLabel('Titre du plan',{exact:true}).fill(edited);
  await panel.getByRole('button',{name:'Conserver ce brouillon'}).click();
  await expect(panel.getByText('Brouillon conservé dans ce navigateur.',{exact:false})).toBeVisible();
  assert.deepEqual((await json(structure,200)).nodes,[],'A preview must not overwrite the course structure');

  await panel.getByRole('button',{name:'Vérifier l’intégration'}).click();
  await expect(panel.getByText('Aperçu avant écriture :',{exact:false})).toBeVisible();
  const concurrent=(await json(structure,201,'POST',{kind:'module',parentId:course.id,name:'Module concurrent '+suffix})).node;
  await panel.getByRole('button',{name:'Intégrer ces éléments sans écraser'}).click();
  await expect(panel.getByText('La structure a changé depuis la vérification.',{exact:false})).toBeVisible();
  assert.deepEqual((await json(structure,200)).nodes.map(node=>node.id),[concurrent.id],
    'A stale review must append neither a module nor a partial chapter');

  await panel.getByRole('button',{name:'Vérifier l’intégration'}).click();
  await expect(panel.getByText(/1 module\(s\).*1 élément\(s\).*seront conservés/)).toBeVisible();
  await panel.getByRole('button',{name:'Intégrer ces éléments sans écraser'}).click();
  await expect(panel.getByText(/Brouillon intégré : 1 module\(s\)/)).toBeVisible();
  const adopted=await json(structure,200);
  assert.equal(adopted.nodes[0].id,concurrent.id,'The existing module stays first and untouched');
  assert.equal(adopted.nodes.filter(node=>node.kind==='module').length,2);
  assert(adopted.nodes.some(node=>node.kind==='chapter'&&node.origin?.refs?.some(ref=>ref.sourceId===source.id&&ref.blockId)),
    'Adopted chapters retain visible durable source/block provenance');
  assert(acceptedApplyBody,'Chrome must expose the exact POST body accepted by the API');
  const replay=await json(structure+'/apply-draft',200,'POST',acceptedApplyBody);
  assert.equal(replay.replayed,true);
  assert.equal((await json(structure,200)).nodes.length,adopted.nodes.length,'A replay must not duplicate adopted nodes');
  const changed=structuredClone(acceptedApplyBody);
  changed.draft.updatedAt=new Date(Date.parse(changed.draft.updatedAt)+1).toISOString();
  const rejected=await json(structure+'/apply-draft',409,'POST',changed);
  assert.equal(rejected.error.code,'DRAFT_APPLICATION_MISMATCH','Changed replay input must be rejected');

  await page.reload();
  ({panel}=await openPlan());
  await expect(panel.getByLabel('Titre du plan',{exact:true})).toHaveValue(edited);
  await expect(panel.getByText('Brouillon local récupéré.',{exact:false})).toBeVisible();
  await panel.getByLabel('Titre du plan',{exact:true}).fill('Modification non conservée '+suffix);
  await panel.getByLabel(new RegExp('Source synthétique '+suffix)).check();
  await panel.getByLabel('Niveau cible de la proposition').selectOption('beginner');
  await panel.getByRole('button',{name:'Créer la prévisualisation du plan'}).click();
  await expect(panel.getByText(/Confirme son remplacement/)).toBeVisible();
  await expect(panel.getByLabel('Titre du plan',{exact:true})).toHaveValue('Modification non conservée '+suffix);
  await panel.getByRole('button',{name:'Garder le brouillon actuel'}).click();
  assert.equal(semanticPosts,0,'Reloading a saved draft must not generate analysis');
  // The already integrated deterministic plan must remain intact when S3 is explicitly applied.
  await page.reload();
  ({courseCard,panel}=await openPlan());
  const beforeS3=(await json(structure,200)).nodes;
  await panel.getByLabel(new RegExp('Source synthétique '+suffix)).check();
  await panel.getByLabel(new RegExp('Seconde source synthétique '+suffix)).check();
  await panel.getByLabel('Niveau cible de la proposition').selectOption('advanced');
  await panel.getByRole('button',{name:'Créer un plan de démonstration'}).click();
  const integrateS3=panel.getByRole('button',{name:'Intégrer le plan',exact:true});
  await expect(integrateS3).toBeEnabled();
  assert.deepEqual((await json(structure,200)).nodes,beforeS3,'S3 preview is read only');
  let s3ApplyCount=0;
  page.on('request',req=>{
    if(req.method()==='POST'&&new URL(req.url()).pathname.endsWith('/plan-proposals/s3-mock/apply')) {
      s3ApplyCount++;
      assert.deepEqual(Object.keys(req.postDataJSON()).sort(),['confirm','proposalId']);
      assert.equal(req.postDataJSON().confirm,true);
    }
  });
  await integrateS3.click();
  assert.equal(s3ApplyCount,0,'opening confirmation cannot apply the plan');
  await panel.getByRole('button',{name:/Confirmer.*intégration|Confirmer.*S3/i}).click();
  await expect.poll(()=>s3ApplyCount).toBe(1);
  await expect.poll(async()=> (await json(structure,200)).nodes.some(node=>node.origin?.kind==='s3-learning-plan')).toBe(true);
  const fromS3=(await json(structure,200)).nodes;
  for(const node of beforeS3)assert.deepEqual(fromS3.find(value=>value.id===node.id),node);
  assert(fromS3.some(node=>node.kind==='chapter'&&node.origin?.kind==='s3-learning-plan'&&node.origin.refs.some(ref=>ref.sourceId===source.id)));
  await page.reload();
  ({courseCard}=await openPlan());
  const structureToggle=courseCard.getByRole('button',{name:/^(Voir la structure du cours|Ouvrir la structure du cours|Masquer la structure|Structure du cours)$/i});
  if(await structureToggle.count()&&await structureToggle.getAttribute('aria-expanded')==='false')await structureToggle.click();
  await courseCard.getByRole('button',{name:/^Actions : Chapitre/}).last().click();
  await expect(courseCard.getByText('mode démonstration, sans IA',{exact:false}).first()).toBeVisible();

  await page.goto(web+'/route-inconnue');
  await expect(page.getByRole('link',{name:'Revenir à l’accueil'})).toBeVisible();
  console.log('Chrome E3 : aperçu multisource sans écriture ; intégration S3 simulée seulement après confirmation, provenance après rechargement, structure existante préservée.');
}finally{
  await session.close();await browser.close();
}
