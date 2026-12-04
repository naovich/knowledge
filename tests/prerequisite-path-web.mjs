/* E12-US06: user-requested prerequisite order in a scoped reader. */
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
const feature='/api/prerequisite-path';
async function request(path,status=200,body){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
const {domain}=await request('/api/domains',201,{name:'Ordre déclaré '+suffix});
const base='/api/domains/'+domain.id+'/courses';
async function curriculum(name){
  const {course}=await request(base,201,{name,level:'beginner'});
  const courseRoot=base+'/'+course.id;
  const node=async(kind,parentId,name)=>(await request(courseRoot+'/structure',201,{kind,parentId,name})).node;
  const module=await node('module',course.id,'Module');
  const chapter=await node('chapter',module.id,'Chapitre');
  const section=await node('section',chapter.id,'Section contrôlée');
  return async name=>{
    const {notion}=await request(courseRoot+'/sections/'+section.id+'/notions',201,{name});
    return {domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
  };
}
const primary=await curriculum('Cours principal'),other=await curriculum('Cours connexe');
const a=await primary('Terminologie'),b=await other('Terminologie'),target=await primary('Application finale'),ignored=await other('Relation simple non retenue');
const route=(step)=>'/domains/'+step.domainId+'/courses/'+step.courseId;
const notionPath=(step)=>route(step)+'/sections/'+step.sectionId+'/notions/'+step.notionId;
const focusPath=(step)=>route(step)+'/read?'+new URLSearchParams({section:step.sectionId,notion:step.notionId,focus:'true'});
await request('/api'+notionPath(a)+'/typed-relations',201,{target:b,type:'prerequisite'});
await request('/api'+notionPath(b)+'/typed-relations',201,{target,type:'prerequisite'});
await request('/api'+notionPath(ignored)+'/typed-relations',201,{target,type:'deepening'});
const actual=await request(feature+'?'+new URLSearchParams(target));
assert.equal(actual.state,'ready');
assert.equal(actual.mastery,'unknown');
assert.deepEqual(actual.steps.map(row=>row.notionId),[a.notionId,b.notionId,target.notionId]);
assert.equal((await request(feature+'?'+new URLSearchParams(ignored))).state,'empty');
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:375,height:780}});
const reads=[],writes=[];
let response=null;
await session.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==web&&u.origin!==api)return route.abort();
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push(req.url());
  if(u.pathname===feature){
    reads.push(Object.fromEntries(u.searchParams));
    if(response==='error')return route.fulfill({status:503,json:{error:{code:'TEST'}}});
    if(response)return route.fulfill({status:200,json:{state:response,steps:[],mastery:'unknown'}});
  }
  return route.continue();
});
const page=await session.newPage();
page.setDefaultTimeout(timeout);
const panel=()=>page.getByRole('region',{name:'Parcours selon les prérequis'});
const show=()=>panel().getByRole('button',{name:'Afficher l’ordre des prérequis'}).click();
const list=()=>panel().getByRole('list',{name:'Ordre des notions selon les dépendances déclarées'});
try{
  await page.goto(web+focusPath(target));
  await expect(panel()).toContainText('ne calcule pas ta maîtrise',{timeout});
  assert.deepEqual(reads,[]);
  await show();
  await expect(list().getByRole('listitem')).toHaveCount(3,{timeout});
  await expect(list().getByRole('listitem').nth(0)).toContainText('Cours principal',{timeout});
  await expect(list().getByRole('listitem').nth(1)).toContainText('Cours connexe',{timeout});
  await expect(list().getByRole('listitem').nth(2)).toContainText('Application finale · Notion actuelle',{timeout});
  assert.deepEqual(reads,[target]);
  assert.equal(await panel().getByText('Relation simple non retenue').count(),0);
  await list().getByRole('link',{name:'Terminologie',exact:true}).nth(1).click();
  await expect(page.getByRole('heading',{name:'Terminologie',exact:true})).toBeVisible({timeout});
  assert.equal(new URL(page.url()).searchParams.get('notion'),b.notionId);
  assert.equal(new URL(page.url()).pathname,route(b)+'/read');
  assert.equal(new URL(page.url()).searchParams.get('focus'),'true');
  await expect(panel().getByRole('button',{name:'Afficher l’ordre des prérequis'})).toBeVisible({timeout});
  await page.goto(web+focusPath(ignored));
  await show();
  await expect(panel()).toContainText('Aucun prérequis exploitable',{timeout});
  assert.equal(await list().count(),0);
  await panel().getByRole('button',{name:'Masquer le parcours'}).click();
  response='cycle'; // Current write API refuses cycles; exercise presentation of a legacy or unavailable path defensively.
  await show();
  await expect(panel()).toContainText('forment une boucle',{timeout});
  assert.equal(await list().count(),0);
  await panel().getByRole('button',{name:'Masquer le parcours'}).click();
  response='limited';
  await show();
  await expect(panel()).toContainText('Aucun ordre partiel n’est proposé',{timeout});
  assert.equal(await list().count(),0);
  await panel().getByRole('button',{name:'Masquer le parcours'}).click();
  response='error';
  await show();
  await expect(panel().getByRole('alert')).toContainText('n’est pas disponible',{timeout});
  response=null;
  await panel().getByRole('button',{name:'Recharger le parcours'}).click();
  await expect(panel()).toContainText('Aucun prérequis exploitable',{timeout});
  assert.deepEqual(writes,[]);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no page horizontal overflow');
  console.log('E12-US06: ordre déclaré et contenu ciblé réels, homonymes, vide, limites et récupération, sans écriture ni maîtrise.');
}finally{await browser.close();}
