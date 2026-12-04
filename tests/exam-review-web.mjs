/* E7-US07 local planning view; use only disposable loopback test data. */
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
async function request(path,data,status=data===undefined?200:201,method=data===undefined?'GET':'POST'){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)})});
  const body=await response.json();assert.equal(response.status,status,JSON.stringify(body));return body;
}
async function create(label){
  const {domain}=await request('/api/domains',{name:label+' '+suffix});
  const base='/api/domains/'+domain.id+'/courses';
  const {course}=await request(base,{name:'Tronc commun',level:'beginner'});
  const root=base+'/'+course.id;
  const node=async(kind,parentId,name)=>(await request(root+'/structure',{kind,parentId,name})).node;
  const module=await node('module',course.id,'Mesures');
  const chapter=await node('chapter',module.id,'Analyse');
  const section=await node('section',chapter.id,'Épreuves');
  const notion=async name=>(await request(root+'/sections/'+section.id+'/notions',{name})).notion;
  const target=notionId=>({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId});
  return {domain,course,notion,target};
}
const a=await create('Nord'),b=await create('Sud');
const schedule=async (owner,name,dueDate,reason)=>{
  const notion=await owner.notion(name);
  return (await request('/api/study-reviews',{target:owner.target(notion.id),dueDate,reason})).plan;
};
await schedule(a,'Retard réel',day(-2),'entretien');
const goal=await schedule(a,'Raison objectif',day(2),'objectif');
const due=await schedule(a,'Raison échéance',day(2),'echeance');
await schedule(a,'Après examen',day(3),'objectif');
await schedule(b,'Autre domaine exact',day(0),'echeance');
const unscheduled=await a.notion('Sans planning');
const {course:emptyCourse}=await request('/api/domains/'+b.domain.id+'/courses',{name:'Sans révision',level:'beginner'});
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'});
try{
  const writes=[];
  let failPlans=false;
  let holdPlans;
  await session.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(req.method()==='GET'&&u.pathname==='/api/study-reviews'){
      if(holdPlans)await holdPlans;
      if(failPlans)return route.fulfill({status:503,json:{error:{code:'TEST_FAILURE',message:'Indisponible'}}});
    }
    if(!['GET','HEAD'].includes(req.method()))writes.push({path:u.pathname,body:req.postDataJSON()});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.clock.setFixedTime(new Date('2027-06-11T01:00:00Z')); // Still June 10 in the browser.
  await page.goto(web+'/study-reviews');
  const ordinary=page.getByRole('list',{name:'Notions à réviser'});
  await expect(ordinary.getByRole('heading',{name:'Autre domaine exact'})).toBeVisible();
  await page.getByRole('button',{name:'Avant un examen',exact:true}).click();
  const panel=page.getByRole('region',{name:'Réviser avant un examen',exact:true});
  await expect(ordinary).toHaveCount(0);
  await panel.getByLabel('Domaine de l’examen').selectOption(a.domain.id);
  await panel.getByLabel('Cours de l’examen').selectOption(a.course.id);
  await panel.getByLabel('Niveau attendu').selectOption('expert');
  const examDate=panel.getByLabel('Date de l’examen');
  await expect(examDate).toHaveAttribute('min',day(0));
  await examDate.fill(day(2));
  const view=panel.getByRole('button',{name:'Afficher les révisions avant l’examen'});
  await view.click();
  await expect(panel.getByRole('alert')).toContainText('Débutant');
  await panel.getByLabel('Niveau attendu').selectOption('beginner');
  await view.click();
  const result=panel.getByRole('list',{name:'Révisions avant l’examen'});
  await expect(result.getByRole('heading')).toHaveText(['Retard réel','Raison échéance','Raison objectif']);
  await expect(result.getByText('En retard',{exact:true})).toBeVisible();
  await expect(result.getByRole('listitem').filter({hasText:'Raison échéance'})).toContainText('Échéance');
  assert.deepEqual(writes,[]);

  const dueCard=result.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Raison échéance',exact:true})});
  await dueCard.getByRole('button',{name:'Noter une séance'}).click();
  await dueCard.getByLabel('Comment s’est passée la révision ?').selectOption('again');
  await dueCard.getByLabel('Prochaine date de révision').fill(day(4));
  await dueCard.getByRole('button',{name:'Enregistrer la séance'}).click();
  await expect(result.getByRole('heading')).toHaveText(['Retard réel','Raison objectif']);
  assert.deepEqual(writes,[{path:'/api/study-reviews/'+due.id+'/session',body:{assessment:'again',nextDueDate:day(4),expectedRevision:due.revision}}]);

  await request('/api/study-reviews/'+goal.id,{dueDate:day(4),expectedRevision:goal.revision},200,'PATCH');
  await schedule(a,'Nouvelle révision ailleurs',day(1),'echeance');
  let releasePlans;
  holdPlans=new Promise(resolve=>{releasePlans=resolve;});
  try{
    await view.click();
    await expect(panel.getByRole('button',{name:'Vérification du cours et des révisions…'})).toBeDisabled();
    await expect(result).toHaveCount(0);
  }finally{releasePlans();holdPlans=undefined;}
  await expect(result.getByRole('heading')).toHaveText(['Retard réel','Nouvelle révision ailleurs']);
  assert.equal(writes.length,1,'Showing fresh data never writes.');
  failPlans=true;
  await view.click();
  await expect(panel.getByRole('alert')).toContainText('recharger les révisions');
  await expect(result).toHaveCount(0);
  failPlans=false;
  await view.click();
  await expect(result.getByRole('heading')).toHaveText(['Retard réel','Nouvelle révision ailleurs']);

  await panel.getByLabel('Domaine de l’examen').selectOption(b.domain.id);
  await panel.getByLabel('Cours de l’examen').selectOption(emptyCourse.id);
  await view.click();
  await expect(panel.getByText(/Aucune révision disponible/)).toBeVisible();
  assert.equal(writes.length,1);
  await page.getByRole('button',{name:'Planning général'}).click();
  await expect(ordinary.getByRole('heading',{name:'Après examen'})).toBeVisible();
  const recorded=ordinary.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Raison échéance',exact:true})});
  await recorded.getByText('Historique des séances',{exact:true}).click();
  await expect(recorded.getByText(/Prochaine date/)).toBeVisible();
  await page.getByRole('button',{name:'Planifier une révision',exact:true}).click();
  const form=page.getByRole('form',{name:'Planifier une révision'});
  await form.getByLabel('Rechercher une notion').fill('Sans planning');
  const target=a.target(unscheduled.id);
  await form.getByLabel('Notion à réviser').selectOption(Object.values(target).join('/'));
  await form.getByLabel('Raison de la révision').selectOption('entretien');
  await expect(form.getByRole('button',{name:'Ajouter au planning'})).toBeEnabled();
  await form.getByLabel('Rechercher une notion').press('Enter');
  await expect(form.getByRole('button',{name:'Ajouter au planning'})).toBeEnabled();
  assert.equal(writes.length,1,'Keyboard search must not submit a ready plan.');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('E7-US07 : Chrome 390 px, vrai cours/niveau, date locale, priorité dérivée, séance explicite et recherche sans écriture.');
}finally{await session.close();await browser.close();}
