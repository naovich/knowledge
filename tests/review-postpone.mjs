/* E7-US01: postpone only the agenda date, with genuine persisted session history. */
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
async function request(path,status=200,body,method='POST'){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
const {domain}=await request('/api/domains',201,{name:'Report '+suffix});
const base='/api/domains/'+domain.id+'/courses';
const {course}=await request(base,201,{name:'Mathématiques',level:'beginner'});
const courseRoot=base+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(courseRoot+'/structure',201,{kind,parentId,name})).node;
const module=await node('module',course.id,'Module');
const chapter=await node('chapter',module.id,'Chapitre');
const section=await node('section',chapter.id,'Section contrôlée');
const notionRoot=courseRoot+'/sections/'+section.id+'/notions';
const {notion:a}=await request(notionRoot,201,{name:'Géométrie'});
const {notion:b}=await request(notionRoot,201,{name:'Algèbre'});
const identity=id=>({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:id});
const now=new Date();
now.setUTCDate(now.getUTCDate()+31);
now.setUTCHours(1,0,0,0);
function day(offset){
  const date=new Date(now);date.setUTCDate(date.getUTCDate()+offset);
  return date.toISOString().slice(0,10);
}
const {plan:created}=await request(reviewPath,201,{target:identity(a.id),dueDate:day(0),reason:'echeance'});
const {plan:baseline}=await request(reviewPath+'/'+created.id+'/session',200,{expectedRevision:created.revision,assessment:'again',nextDueDate:day(1)});
await request(reviewPath,201,{target:identity(b.id),dueDate:day(2),reason:'entretien'});
const path=reviewPath+'/'+baseline.id;
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({timezoneId:'America/Los_Angeles',viewport:{width:375,height:780}});
const writes=[];
await session.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==web&&u.origin!==api)return route.abort();
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push({method:req.method(),path:u.pathname,body:req.postDataJSON()});
  return route.continue();
});
const page=await session.newPage();
page.setDefaultTimeout(timeout);
await page.clock.setFixedTime(now);
const list=()=>page.getByRole('list',{name:'Notions à réviser'});
const card=()=>list().locator(':scope > li').filter({has:page.getByRole('heading',{name:'Géométrie',exact:true})});
const form=()=>page.getByRole('form',{name:'Reporter : Géométrie'});
try{
  await page.goto(web+'/study-reviews');
  await expect(list().locator(':scope > li').first()).toContainText('Géométrie',{timeout});
  await card().getByRole('button',{name:'Reporter',exact:true}).click();
  await expect(form()).toContainText('Aucune séance ni auto-évaluation',{timeout});
  await expect(form().getByLabel('Nouvelle date de révision')).toHaveValue(day(2),{timeout});
  await form().getByLabel('Nouvelle date de révision').fill(day(1));
  await expect(form().getByRole('button',{name:'Confirmer le report'})).toBeDisabled({timeout});
  await form().getByRole('button',{name:'Annuler'}).click();
  assert.deepEqual(writes,[]);
  await card().getByRole('button',{name:'Reporter',exact:true}).click();
  await form().getByLabel('Nouvelle date de révision').fill(day(3));
  const {plan:remote}=await request(path,200,{expectedRevision:baseline.revision,dueDate:day(3)},'PATCH');
  await form().getByRole('button',{name:'Confirmer le report'}).click();
  await expect(form().getByRole('alert')).toContainText('modifié ailleurs',{timeout});
  await form().getByRole('button',{name:'Recharger l’état du planning'}).click();
  await expect(form().getByRole('status')).toContainText('Date enregistrée rechargée',{timeout});
  await expect(form().getByRole('button',{name:'Confirmer le report'})).toBeDisabled({timeout});
  await form().getByRole('button',{name:'Choisir la date proposée'}).click();
  await expect(form().getByLabel('Nouvelle date de révision')).toHaveValue(day(4),{timeout});
  await form().getByRole('button',{name:'Confirmer le report'}).click();
  await expect(page.getByRole('status')).toContainText('Aucune séance ajoutée',{timeout});
  await expect(list().locator(':scope > li').first()).toContainText('Algèbre',{timeout});
  await expect(card()).toContainText('Échéance',{timeout});
  assert.deepEqual(writes,[
    {method:'PATCH',path,body:{expectedRevision:baseline.revision,dueDate:day(3)}},
    {method:'PATCH',path,body:{expectedRevision:remote.revision,dueDate:day(4)}},
  ]);
  await page.reload();
  await expect(card().locator('time').first()).toHaveAttribute('datetime',day(4),{timeout});
  await card().getByText('Historique des séances').click();
  await expect(card().getByText('À revoir',{exact:false})).toBeVisible({timeout});
  await card().getByText('Historique des reports').click();
  await expect(card().locator('details').last().getByRole('listitem')).toHaveCount(2,{timeout});

  const {plans}=await request(reviewPath);
  const updated=plans.find(row=>row.id===baseline.id);
  assert.equal(updated.dueDate,day(4));
  assert.equal(updated.reason,baseline.reason);
  assert.deepEqual(updated.sessions,baseline.sessions);
  assert.equal(updated.adjustments.length,2);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no page horizontal overflow');
  console.log('E7-US01 report : formulaire explicite, conflit récupéré, tri/date persistants et aucune séance fictive.');
}finally{await browser.close();}
