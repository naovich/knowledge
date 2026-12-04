/* E7-US08 manual maintenance date choices; use disposable loopback Knowledge data only. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function local(input){
  const u=new URL(input);assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const day=delta=>new Date(Date.UTC(2027,5,10+delta)).toISOString().slice(0,10);
async function request(path,data,status=data===undefined?200:201){
  const response=await fetch(api+path,{method:data===undefined?'GET':'POST',signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)})});
  const body=await response.json();assert.equal(response.status,status,JSON.stringify(body));return body;
}
const {domain}=await request('/api/domains',{name:'Entretien de test '+suffix});
const base='/api/domains/'+domain.id+'/courses';
const {course}=await request(base,{name:'Mémoire',level:'beginner'});
const root=base+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(root+'/structure',{kind,parentId,name})).node;
const module=await node('module',course.id,'Mesures');
const chapter=await node('chapter',module.id,'Analyse');
const section=await node('section',chapter.id,'Épreuves');
const target=notionId=>({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId});
async function create(name,reason){
  const {notion}=await request(root+'/sections/'+section.id+'/notions',{name});
  return (await request('/api/study-reviews',{target:target(notion.id),dueDate:day(0),reason})).plan;
}
const maintenance=await create('Entretenir les mesures','entretien');
await create('Objectif distinct','objectif');
const path='/api/study-reviews/'+maintenance.id+'/session';
const {plan}=await request(path,{assessment:'recalled',nextDueDate:day(0),expectedRevision:maintenance.revision},200);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'});
try{
  const writes=[];
  await session.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(req.method()))writes.push({path:u.pathname,body:req.postDataJSON()});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.clock.setFixedTime(new Date('2027-06-11T01:00:00Z'));
  await page.goto(web+'/study-reviews');
  const list=page.getByRole('list',{name:'Notions à réviser'});
  const card=name=>list.getByRole('listitem').filter({has:page.getByRole('heading',{name,exact:true})});
  const active=card('Entretenir les mesures');
  await active.getByRole('button',{name:'Noter une séance'}).click();
  const assessment=active.getByLabel('Comment s’est passée la révision ?');
  const date=active.getByLabel('Prochaine date de révision');
  await assessment.selectOption('recalled');
  await expect(active.getByText(/Suggestion d’entretien : dans 14 jours, d’après tes auto-évaluations/)).toBeVisible();
  await expect(date).toHaveValue('');
  await expect(active.getByRole('button',{name:'Enregistrer la séance'})).toBeDisabled();
  await active.getByRole('button',{name:'Choisir le 24/06/2027'}).click();
  await expect(date).toHaveValue(day(14));
  assert.deepEqual(writes,[]);
  await assessment.selectOption('again');
  await expect(active.getByText(/Suggestion d’entretien : dans 1 jour,/)).toBeVisible();
  await expect(date).toHaveValue('');
  await date.fill(day(3));
  await active.getByRole('button',{name:'Enregistrer la séance'}).click();
  await expect(page.getByRole('status')).toContainText('Séance enregistrée');
  assert.deepEqual(writes,[{path,body:{assessment:'again',nextDueDate:day(3),expectedRevision:plan.revision}}]);
  await active.getByText('Historique des séances',{exact:true}).click();
  await expect(active.getByText(/Prochaine date/).first()).toBeVisible();
  const ordinary=card('Objectif distinct');
  await ordinary.getByRole('button',{name:'Noter une séance'}).click();
  await ordinary.getByLabel('Comment s’est passée la révision ?').selectOption('recalled');
  await expect(ordinary.getByLabel('Prochaine date de révision')).toHaveValue(day(7));
  await expect(ordinary.getByText(/Suggestion d’entretien/)).toHaveCount(0);
  assert.equal(writes.length,1);
  console.log('E7-US08 : Chrome 390 px, vrai historique, intervalle local suggéré, choix et saisie manuels, une seule séance enregistrée.');
}finally{await session.close();await browser.close();}
