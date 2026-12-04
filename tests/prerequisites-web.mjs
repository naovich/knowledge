/* E12-US04 browser acceptance on disposable Knowledge data and a loopback API. */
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
const B=await seed('Mathématiques','Modèles','Repères','Coordonnée');
const C=await seed('Astronomie','Calculs','Carte','Autre notion');
const ids=seeded=>{
  const parts=seeded.url.split('/');
  return {domainId:parts[2],courseId:parts[4],sectionId:parts[6],notionId:parts[8]};
};
const rationale='Repère fictif : voir <strong>la définition</strong>.';
await request(B.url+'/typed-relations',{type:'prerequisite',target:ids(A),rationale});
await request(A.url+'/typed-relations',{type:'prerequisite',target:ids(C)});
await request(C.url+'/typed-relations',{type:'dependency',target:ids(A)});
await request('/learning-activity',{target:{kind:'notion',...ids(B)}});

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+A.url);
  const control=page.getByText('Afficher les prérequis d’une notion',{exact:true});
  await control.focus();
  await control.press('Enter');
  const list=page.getByRole('list',{name:'Prérequis de la notion'});
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByText('« Coordonnée » est un prérequis de « Courbe du jour ».')).toBeVisible();
  await expect(list.getByText('Maîtrise non évaluée',{exact:true})).toBeVisible();
  await expect(list.getByText(rationale,{exact:false})).toBeVisible();
  await expect(list.locator('strong').filter({hasText:'la définition'})).toHaveCount(0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

  const link=list.getByRole('link',{name:'Ouvrir Coordonnée'});
  await expect(link).toHaveAttribute('href',B.url);
  await link.click();
  await expect(page.getByRole('heading',{name:B.name,exact:true})).toBeVisible();
  await control.click();
  await expect(page.getByText('Aucun prérequis direct renseigné pour cette notion.',{exact:true})).toBeVisible();
  await expect(list).toHaveCount(0);
  console.log('Chrome 390px : prérequis entrant seulement, justification sûre, maîtrise inconnue même après lecture, lien exact et état vide.');
}finally{await session.close();await browser.close();}
