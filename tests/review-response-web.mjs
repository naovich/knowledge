/* E7-US05: private, optional, explicit text added to an actual saved review session. */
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
const {domain}=await request('/api/domains',{name:'Réponse de test '+suffix});
const base='/api/domains/'+domain.id+'/courses';
const {course}=await request(base,{name:'Mémoire',level:'beginner'});
const root=base+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(root+'/structure',{kind,parentId,name})).node;
const module=await node('module',course.id,'Mesures');
const chapter=await node('chapter',module.id,'Analyse');
const section=await node('section',chapter.id,'Épreuves');
const {notion}=await request(root+'/sections/'+section.id+'/notions',{name:'Répondre personnellement'});
const target={domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
const plans='/api/study-reviews';
const {plan}=await request(plans,{target,dueDate:day(0),reason:'objectif'});
const path=plans+'/'+plan.id+'/session';
const drafted='  Première ligne '+suffix+'\n<b>Texte fictif littéral</b>  ';
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'});
try{
  const writes=[];let lostResponse=false;
  await session.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(req.method()))writes.push({path:u.pathname,body:req.postDataJSON()});
    if(u.pathname===path&&lostResponse){
      lostResponse=false;
      assert.equal((await route.fetch()).status(),200,'The server has saved the session before the response is lost.');
      return route.fulfill({status:503,json:{error:{message:'Interruption de test'}}});
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.clock.setFixedTime(new Date('2027-06-11T01:00:00Z'));
  await page.goto(web+'/study-reviews?'+new URLSearchParams(target));
  const card=page.getByRole('listitem').filter({has:page.getByRole('heading',{name:notion.name,exact:true})});
  await card.getByRole('button',{name:'Noter une séance'}).click();
  const assessment=card.getByLabel('Comment s’est passée la révision ?');
  const next=card.getByLabel('Prochaine date de révision');
  const answer=card.getByLabel('Réponse personnelle (facultative)',{exact:true});
  const save=card.getByRole('button',{name:'Enregistrer la séance'});
  await expect(answer).toHaveAttribute('maxlength','1500');
  await expect(card.getByText(/n’est ni notée ni envoyée à une IA/)).toBeVisible();
  await assessment.selectOption('again');
  await next.fill(day(4));
  await answer.fill('  Première ligne '+suffix);
  await answer.press('End');
  await answer.press('Enter');
  await answer.pressSequentially('<b>Texte fictif littéral</b>  ');
  await expect(answer).toHaveValue(drafted);
  assert.deepEqual(writes,[]);

  const {plan:remote}=await request(plans+'/'+plan.id,{expectedRevision:plan.revision,dueDate:day(2)},200,'PATCH');
  await save.click();
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(answer).toHaveValue(drafted);
  await expect(next).toHaveValue(day(4));
  await card.getByRole('button',{name:'Recharger l’état du planning'}).click();
  await expect(save).toBeEnabled();
  assert.equal(writes.length,1,'Refresh never replays the session');

  lostResponse=true;await save.click();
  await expect(card.getByRole('alert')).toContainText('Interruption de test');
  await expect(answer).toHaveValue(drafted);
  assert.deepEqual(writes.at(-1),{path,body:{assessment:'again',nextDueDate:day(4),expectedRevision:remote.revision,responseNote:drafted.trim()}});
  await card.getByRole('button',{name:'Recharger l’état du planning'}).click();
  await expect(card.getByRole('status')).toContainText('Une séance identique figure déjà');
  await expect(save).toBeDisabled();
  assert.equal(writes.length,2);
  await card.getByRole('button',{name:'Annuler',exact:true}).click();
  await card.getByText('Historique des séances',{exact:true}).click();
  const history=card.getByText(/Première ligne/);
  await expect(history).toContainText('<b>Texte fictif littéral</b>');
  await expect(history.locator('b')).toHaveCount(0);
  assert((await request('/api/activity-history')).events.every(event=>!Object.hasOwn(event,'responseNote')));
  const saved=(await request(plans)).plans.find(row=>row.id===plan.id);
  assert.equal(saved.sessions.length,1);
  assert.equal(saved.sessions[0].responseNote,drafted.trim());
  assert.equal(saved.dueDate,day(4));

  await card.getByRole('button',{name:'Noter une séance'}).click();
  await assessment.selectOption('recalled');
  await answer.fill('   ');
  await save.click();
  await expect(card.getByRole('button',{name:'Noter une séance'})).toBeVisible();
  assert(!Object.hasOwn(writes.at(-1).body,'responseNote'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('E7-US05 : Chrome 390 px, réponse facultative littérale, brouillon et date conservés après conflit, confirmation perdue sans doublon.');
}finally{await session.close();await browser.close();}
