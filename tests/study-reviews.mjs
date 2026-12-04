/* E7-US01: revision calendar, explicit assessments and persisted versioned sessions. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function local(input){
  const u=new URL(input);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const reviewPath='/api/study-reviews';
async function request(path,status=200,body){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
const {domain}=await request('/api/domains',201,{name:'Révision '+suffix});
const base='/api/domains/'+domain.id+'/courses';
const {course}=await request(base,201,{name:'Mécanique',level:'beginner'});
const courseRoot=base+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(courseRoot+'/structure',201,{kind,parentId,name})).node;
const module=await node('module',course.id,'Module');
const chapter=await node('chapter',module.id,'Chapitre');
const section=await node('section',chapter.id,'Section contrôlée');
const notionRoot=courseRoot+'/sections/'+section.id+'/notions';
const {notion:a}=await request(notionRoot,201,{name:'Vecteurs'});
const {notion:b}=await request(notionRoot,201,{name:'Courbes'});
const identity=id=>({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:id});
const suffixDate=new Date();
suffixDate.setUTCDate(suffixDate.getUTCDate()+45);
suffixDate.setUTCHours(1,0,0,0); // In Los Angeles it is still the previous calendar date.
const utcDay=days=>{
  const date=new Date(suffixDate);date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
};
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({timezoneId:'America/Los_Angeles',viewport:{width:375,height:780}});
const writes=[];
await session.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==web&&u.origin!==api)return route.abort();
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push({path:u.pathname,body:req.postDataJSON()});
  return route.continue();
});
const page=await session.newPage();
page.setDefaultTimeout(timeout);
await page.clock.setFixedTime(suffixDate);
const list=()=>page.getByRole('list',{name:'Notions à réviser'});
const card=name=>list().locator(':scope > li').filter({has:page.getByRole('heading',{name,exact:true})});
try{
  await page.goto(web+'/workspace');
  await page.getByRole('link',{name:'Ouvrir le planning de révision'}).click();
  await expect(page.getByText('Aucune révision n’est planifiée.',{exact:false})).toBeVisible({timeout});
  await page.getByRole('button',{name:'Planifier une révision'}).click();
  await page.getByLabel('Rechercher une notion').fill('Vecteurs');
  await page.getByLabel('Notion à réviser').selectOption(Object.values(identity(a.id)).join('/'));
  await expect(page.getByLabel('Date de révision')).toHaveValue(utcDay(-1),{timeout});
  await page.getByLabel('Raison de la révision').selectOption('echeance');
  assert.deepEqual(writes,[]);
  await page.getByRole('button',{name:'Ajouter au planning'}).click();
  await expect(card('Vecteurs')).toContainText('Aujourd’hui',{timeout});
  await expect(card('Vecteurs')).toContainText('Échéance',{timeout});
  assert.deepEqual(writes,[{path:reviewPath,body:{target:identity(a.id),dueDate:utcDay(-1),reason:'echeance'}}]);
  const {plans:[aPlan]}=await request(reviewPath);
  const aSession=reviewPath+'/'+aPlan.id+'/session';
  await card('Vecteurs').getByText('Historique des séances').click();
  await expect(card('Vecteurs')).toContainText('Aucune séance enregistrée.',{timeout});
  await card('Vecteurs').getByRole('button',{name:'Noter une séance'}).click();
  await page.getByLabel('Comment s’est passée la révision ?').selectOption('again');
  await expect(page.getByLabel('Prochaine date de révision')).toHaveValue(utcDay(0),{timeout});
  const {plan:remote}=await request(aSession,200,{expectedRevision:aPlan.revision,assessment:'recalled',nextDueDate:utcDay(4)});
  await page.getByRole('button',{name:'Enregistrer la séance'}).click();
  await expect(page.getByRole('button',{name:'Recharger l’état du planning'})).toBeVisible({timeout});
  await page.getByRole('button',{name:'Recharger l’état du planning'}).click();
  await expect(card('Vecteurs')).toContainText('Je m’en souviens',{timeout});
  await page.getByLabel('Prochaine date de révision').fill(utcDay(1));
  await page.getByRole('button',{name:'Enregistrer la séance'}).click();
  await expect(page.getByRole('status')).toContainText('prochaine date mise à jour',{timeout});
  await expect(card('Vecteurs')).toContainText('À revoir',{timeout});
  assert.deepEqual(writes.at(-1),{path:aSession,body:{expectedRevision:remote.revision,assessment:'again',nextDueDate:utcDay(1)}});
  await page.reload();
  await expect(card('Vecteurs')).toContainText('À venir',{timeout});
  await card('Vecteurs').getByText('Historique des séances').click();
  await expect(card('Vecteurs')).toContainText('À revoir',{timeout});
  await expect(card('Vecteurs')).toContainText('Je m’en souviens',{timeout});
  assert.match(await card('Vecteurs').getByRole('link',{name:'Ouvrir la fiche de révision'}).getAttribute('href'),new RegExp('notion='+a.id));
  const other=notionRoot.replace(/^\/api/,'')+'/'+b.id;
  await page.goto(web+other);
  await page.getByRole('link',{name:'Planifier la révision de cette notion'}).click();
  await expect(page.getByText('Notion : Courbes',{exact:true})).toBeVisible({timeout});
  assert.equal(await list().count(),0);
  await page.getByLabel('Date de révision').fill(utcDay(-2));
  await page.getByLabel('Raison de la révision').selectOption('entretien');
  await page.getByRole('button',{name:'Ajouter au planning'}).click();
  await expect(card('Courbes')).toContainText('En retard',{timeout});
  assert.equal(await card('Vecteurs').count(),0);
  await page.getByRole('link',{name:'Voir tout le planning'}).click();
  await expect(list().locator(':scope > li').first()).toContainText('Courbes',{timeout});
  assert.equal(await list().locator(':scope > li').count(),2);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no page horizontal overflow on mobile');
  assert.equal(writes.length,4,'only explicit form submit attempts send write requests');
  console.log('E7-US01: vrai planning et notion ciblée, dates locales, échéance, rappel proposé, saisies explicites et historique versionné.');
}finally{await browser.close();}
