/* E10 reading-evidence precursor, against a disposable loopback browser/API. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const suffix=randomUUID().slice(0,8);
async function request(path,data,method='POST',status=201){
  const response=await fetch(api+'/api'+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)})});
  const body=await response.json();assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(body));return body;
}
async function seed(domainName,courseName,sectionName,notionName){
  const {domain}=await request('/domains',{name:domainName+' '+suffix}),root='/domains/'+domain.id+'/courses';
  const {course}=await request(root,{name:courseName,level:'beginner'}),base=root+'/'+course.id;
  const node=async(kind,parentId,name)=>(await request(base+'/structure',{kind,parentId,name})).node;
  const module=await node('module',course.id,'Module de test');
  const chapter=await node('chapter',module.id,'Chapitre de test');
  const section=await node('section',chapter.id,sectionName);
  const path=base+'/sections/'+section.id+'/notions';
  const {notion}=await request(path,{name:notionName});return {name:notionName,notionId:notion.id,url:path+'/'+notion.id};
}

const A=await seed('Climat','Mesures','Séries','Courbe du jour');
const parts=A.url.split('/');
const domainId=parts[2],courseId=parts[4],sectionId=parts[6];
const prefix='/domains/'+domainId+'/courses/'+courseId,notions=prefix+'/sections/'+sectionId+'/notions';
const {notion:sibling}=await request(notions,{name:'Notion voisine'});
const target={domainId,courseId,sectionId,notionId:A.notionId,kind:'notion'};
const reader=(notionId)=>web+prefix+'/read?'+new URLSearchParams({section:sectionId,notion:notionId});
const apiStatus=async(id)=>(await request(notions+'/'+id+'/reading-status',undefined,'GET',200)).status;

await request('/learning-activity',{target:{domainId,courseId,kind:'course'}});
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(reader(A.notionId));
  const evidence=page.getByRole('region',{name:'Preuves d’apprentissage'});
  const unmarked=evidence.getByText('Aucune lecture enregistrée pour cette notion.',{exact:true});
  await expect(unmarked).toBeVisible();
  assert.equal((await apiStatus(A.notionId)).reading.state,'not_marked');
  await expect(evidence.getByText(/Niveau cible actuel.*Débutant/)).toBeVisible();
  await expect(evidence.locator('dd').filter({hasText:/^Non évalué$/})).toHaveCount(3);
  const mark=page.getByRole('article',{name:A.name}).getByRole('button',{name:'Marquer comme lu',exact:true});
  await mark.click();
  await expect(evidence.getByText(/Lecture marquée manuellement le/)).toBeVisible();
  const status=await apiStatus(A.notionId);
  assert.deepEqual(status.target,target);
  await expect(evidence.locator('time')).toHaveAttribute('datetime',status.reading.event.occurredAt);
  await expect(evidence.locator('dd').filter({hasText:/^Non évalué$/})).toHaveCount(3);

  const {course}=await request(prefix,undefined,'GET',200);
  await request(prefix,{level:'advanced',expectedRevision:course.revision},'PATCH',200);
  await page.reload();
  await expect(evidence.getByText(/Niveau cible actuel.*Avancé/)).toBeVisible();
  await expect(evidence.locator('time')).toHaveAttribute('datetime',status.reading.event.occurredAt);
  await page.getByRole('link',{name:sibling.name,exact:true}).click();
  await expect(unmarked).toBeVisible();
  await expect(evidence.locator('time')).toHaveCount(0);
  assert.equal((await apiStatus(sibling.id)).reading.state,'not_marked');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : lecture explicite, preuve horodatée immédiate/persistée, niveau actuel et aucune propagation du cours à une notion voisine.');
}finally{await session.close();await browser.close();}
