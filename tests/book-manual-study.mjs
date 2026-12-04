/* E11-US09 manual study with an isolated loopback API and synthetic PDF. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {makePdf} from './fixtures/pdf.mjs';

function local(input){
  const u=new URL(input);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const context='Livres synthétiques '+suffix;
async function request(path,index=200,options={}){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',...options});
  const data=await response.json();
  assert.equal(response.status,index,JSON.stringify(data));
  return data;
}
async function pdf(name,bytes=makePdf()){
  const form=new FormData();
  form.set('context',context);
  form.set('file',new Blob([bytes],{type:'application/pdf'}),name+'-'+suffix+'.pdf');
  return (await request('/api/sources',201,{method:'POST',body:form})).source;
}
assert.equal(process.env.KNOWLEDGE_TEST_MANUAL_STUDY,'1','Run only against a fresh synthetic book instance');
const sample=await pdf('livre');
const root='/api/sources/'+sample.id+'/book';
const endpoint=root+'/manual-study';
const {book}=await request(root);
const [first,second]=book.segments;
assert.equal(second.page,2);
const initial=await request(endpoint);
assert.equal(initial.state,'empty');
const write=(revision,selected,completed)=>request(endpoint,200,{method:'PUT',headers:{'content-type':'application/json'},
  body:JSON.stringify({version:book.version,revision,selected,completed})});

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[];
try{
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(['POST','PUT'].includes(req.method()))writes.push({path:url.pathname,method:req.method(),body:req.postDataJSON()});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+sample.id+'/book?'+new URLSearchParams({context}));
  const opener=page.getByText('Ouvrir la sélection d’étude manuelle',{exact:true});
  await opener.press('Enter');
  const panel=page.getByRole('region',{name:'Sélection d’étude manuelle',exact:true});
  const select=panel.getByRole('group',{name:'Passages à étudier',exact:true});
  const studied=panel.getByRole('group',{name:'Passages étudiés',exact:true});
  const save=panel.getByRole('button',{name:'Enregistrer la sélection',exact:true});
  const firstIn=group=>group.getByRole('checkbox',{name:/Synthetic astronomy/});
  const secondIn=group=>group.getByRole('checkbox',{name:/Synthetic ecology/});
  const full=page.getByRole('region',{name:'Progression de la lecture complète',exact:true});
  await expect(full).toContainText('0 / 2');
  await expect(save).toBeDisabled();
  await panel.getByLabel('Filtrer les passages').fill('ecology');
  await expect(firstIn(select)).toHaveCount(0);
  await secondIn(select).check();
  await expect(save).toBeEnabled();
  const filter=panel.getByLabel('Filtrer les passages');
  await filter.press('Enter');
  await expect(filter).toBeFocused();
  await expect(firstIn(select)).toHaveCount(0);
  assert.deepEqual(await request(endpoint),initial);
  assert.equal(writes.length,0,'Enter in the filter must never save an enabled draft');
  await filter.clear();
  await firstIn(select).check();
  await expect(studied.getByRole('checkbox')).toHaveCount(2);
  await expect(studied.getByRole('checkbox').first()).toHaveAccessibleName(/Synthetic astronomy/);
  await studied.getByRole('link',{name:'Ouvrir ce passage'}).last().click();
  await expect(page.getByRole('heading',{name:second.title,exact:true})).toBeVisible();
  assert.equal(writes.length,0);
  await expect(secondIn(studied)).not.toBeChecked();
  await secondIn(studied).check();
  await save.click();
  await expect(panel.getByText('Sélection d’étude enregistrée.',{exact:true})).toBeVisible();
  assert.deepEqual(writes,[{path:endpoint,method:'PUT',body:{version:book.version,revision:initial.revision,selected:[first.id,second.id],completed:[second.id]}}]);
  await expect(panel.getByRole('progressbar',{name:'Progression de l’étude manuelle'})).toHaveAttribute('value','1');
  await expect(full).toContainText('0 / 2');

  await page.getByRole('button',{name:'Marquer ce passage comme lu',exact:true}).click();
  await expect(full).toContainText('1 / 2');
  await expect(panel.getByRole('progressbar',{name:'Progression de l’étude manuelle'})).toHaveAttribute('value','1');
  const old=await request(endpoint),latest=await write(old.revision,[second.id],[]);
  await firstIn(studied).check();
  await save.click();
  await expect(panel.getByRole('alert')).toContainText('La sélection a été modifiée ailleurs.');
  await panel.getByRole('button',{name:'Actualiser la sélection'}).click();
  await expect(studied.getByRole('checkbox')).toHaveCount(1);
  await expect(secondIn(studied)).toBeDisabled();
  await expect(save).toBeDisabled();
  await panel.getByRole('button',{name:'Abandonner le brouillon'}).click();
  await expect(secondIn(studied)).not.toBeChecked();
  assert.deepEqual((await request(endpoint)),latest);
  assert.equal(writes.filter(row=>row.method==='PUT').length,2);

  await page.reload();
  await opener.click();
  await expect(secondIn(select)).toBeChecked();
  await expect(firstIn(select)).not.toBeChecked();
  await expect(secondIn(studied)).not.toBeChecked();
  await expect(full).toContainText('1 / 2');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : sélection manuelle ordonnée, aucune écriture à la navigation, deux suivis indépendants, concurrence CAS et reprise persistée.');
}finally{await session.close();await browser.close();}
