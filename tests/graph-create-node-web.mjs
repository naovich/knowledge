/* E12-US01: use only a disposable Knowledge store; tests make synthetic graph notions. */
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

const {domain}=await request('/domains',{name:'Graphe pédagogique '+suffix});
const coursePath='/domains/'+domain.id+'/courses';
const {course}=await request(coursePath,{name:'Logique de test',level:'beginner'});
const base=coursePath+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(base+'/structure',{kind,parentId,name})).node;
const module=await node('module',course.id,'Initiation');
const chapter=await node('chapter',module.id,'Propositions');
const first=await node('section',chapter.id,'Raisonnement');
const second=await node('section',chapter.id,'Raisonnement');
const path=base+'/sections/'+second.id+'/notions';
await request(path,{name:'Notion déjà là'});
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/knowledge-graph');
  const panel=page.getByRole('region',{name:'Graphe des relations typées'});
  const open=panel.getByRole('button',{name:'Créer un nœud de connaissance',exact:true});
  const form=panel.getByRole('form',{name:'Créer un nœud de connaissance'});
  const name=form.getByLabel('Nom de la notion');
  const create=form.getByRole('button',{name:'Créer la notion dans le graphe'});
  await open.click();
  await expect(name).toBeFocused();
  await expect(create).toBeDisabled();
  await form.getByRole('combobox',{name:'Domaine de destination'}).selectOption(domain.id);
  await form.getByRole('combobox',{name:'Cours de destination'}).selectOption(course.id);
  const sections=form.getByRole('combobox',{name:'Section de destination'});
  await expect(sections.locator('option')).toHaveCount(3);
  assert.notEqual(await sections.locator('option').nth(1).textContent(),await sections.locator('option').nth(2).textContent());
  await sections.selectOption(second.id);
  await name.fill('  ');
  await create.click();
  await expect(form.getByRole('alert')).toContainText('Renseigne un nom');
  await name.fill('Notion déjà là');await create.click();
  await expect(form.getByRole('alert')).toContainText('déjà ce nom');

  const createdName='Entaillement '+suffix;
  await name.fill(createdName);await create.click();
  await expect(panel.getByRole('heading',{name:createdName,exact:true})).toBeFocused();
  const created=(await request(path,undefined,'GET',200)).notions.find(n=>n.name===createdName);
  assert(created);
  const search=new URL(page.url()).searchParams;
  assert.equal(search.get('sectionId'),second.id);assert.equal(search.get('notionId'),created.id);
  await expect(panel.getByText('Notion « '+createdName+' » créée. Aucun lien n’a été ajouté.')).toBeVisible();
  assert.equal((await request(base+'/sections/'+first.id+'/notions',undefined,'GET',200)).notions.length,0);
  assert.equal((await request(path+'/'+created.id+'/typed-relations',undefined,'GET',200)).relations.length,0);
  await panel.getByRole('link',{name:'Ouvrir cette notion'}).click();
  await expect(page.getByRole('heading',{name:createdName,exact:true})).toBeVisible();
  await page.goBack();

  await open.click();
  await expect(form.getByText(/Section de destination/).locator('..')).toContainText('Raisonnement');
  await expect(form.getByRole('combobox',{name:'Section de destination'})).toHaveCount(0);
  const another='Conditions '+suffix;
  await name.fill(another);
  await page.route('**/api'+path,route=>route.fulfill({
    status:404,json:{error:{code:'SECTION_NOT_FOUND',message:'Section indisponible.'}},
  }),{times:1});
  await create.click();
  await expect(form.getByRole('alert')).toContainText('n’est plus disponible');
  await expect(name).toHaveValue(another);
  await expect(create).toBeDisabled();
  await form.getByRole('button',{name:'Recharger les destinations'}).click();
  await expect(create).toBeEnabled();
  await create.click();
  await expect(panel.getByRole('heading',{name:another,exact:true})).toBeFocused();
  assert.equal(new URL(page.url()).searchParams.get('sectionId'),second.id);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : vrai nœud au bon endroit, homonymes, vide/doublon, focus et URL, détail, section préremplie, reprise après destination obsolète, aucun lien automatique.');
}finally{await session.close();await browser.close();}
