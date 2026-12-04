/* E12-US02 browser acceptance, against disposable Knowledge data and a loopback API. */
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
const B=await seed('Mathématiques','Modèles','Repères','Coordonnée '+suffix);
await seed('Astronomie','Calculs','Carte','Coordonnée '+suffix);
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
  const panel=page.getByRole('region',{name:'Relations typées (E12)'});
  const simple=page.getByRole('region',{name:'Relations directes'});
  const create=panel.getByRole('button',{name:'Créer une relation typée',exact:true});
  const form=panel.getByRole('form',{name:'Créer une relation typée'});
  const filter=panel.getByRole('combobox',{name:'Filtrer les relations par type'});
  const target=form.getByRole('combobox',{name:'Notion cible'});
  const direction=form.getByRole('combobox',{name:'Sens de la relation'});
  const confirm=form.getByRole('button',{name:'Confirmer la relation'});
  await expect(panel.getByText('Aucune relation typée pour cette notion.',{exact:true})).toBeVisible();
  await expect(simple.getByText('Aucune relation directe pour cette notion.',{exact:true})).toBeVisible();

  async function pick(kind){
    await create.click();
    await expect(form.getByRole('searchbox',{name:'Rechercher une notion cible'})).toBeFocused();
    await form.getByRole('searchbox').fill(B.name);
    await expect(target.locator('option')).toHaveCount(3);
    await target.selectOption(B.notionId);
    await form.getByRole('combobox',{name:'Type de relation'}).selectOption(kind);
  }
  await pick('prerequisite');
  await expect(confirm).toBeDisabled();
  await direction.selectOption('incoming');
  await expect(form.locator('.typed-confirmation')).toContainText('« '+B.name+' » est un prérequis de « '+A.name+' ».');

  const reason='Repère fictif : voir <strong>la définition</strong>.';
  await form.getByLabel('Justification (facultative)').fill(reason);
  await confirm.click();
  const learned=panel.getByRole('listitem').filter({hasText:'Prérequis'});
  await expect(learned.getByText(reason,{exact:false})).toBeVisible();
  await expect(learned.locator('strong').filter({hasText:'la définition'})).toHaveCount(0);
  const aRows=(await request(A.url+'/typed-relations',undefined,'GET',200)).relations;
  const bRows=(await request(B.url+'/typed-relations',undefined,'GET',200)).relations;
  assert.equal(aRows[0].direction,'incoming');assert.equal(bRows[0].direction,'outgoing');
  assert.equal(aRows[0].id,bRows[0].id);assert.equal(aRows[0].rationale,reason);
  assert.equal((await request(A.url+'/links',undefined,'GET',200)).links.length,0);

  await pick('contradiction');
  await expect(direction).toHaveCount(0);
  await expect(form.getByText(/contradiction est réciproque/)).toBeVisible();
  await confirm.click();
  await filter.selectOption('contradiction');
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await expect(panel.getByRole('listitem').first()).toContainText('se contredisent.');
  await filter.selectOption('source');
  await expect(panel.getByText('Aucune relation de ce type.')).toBeVisible();
  await filter.selectOption('prerequisite');
  await learned.getByRole('link',{name:'Ouvrir '+B.name}).click();
  await expect(page.getByRole('heading',{name:B.name,exact:true})).toBeVisible();
  await expect(panel.getByRole('link',{name:'Ouvrir '+A.name}).first()).toBeVisible();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : notions réelles, homonymes, sens inversé, contradiction, justification, filtre et navigation sans toucher aux relations simples.');
}finally{await session.close();await browser.close();}
