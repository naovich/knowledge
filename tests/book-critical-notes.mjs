/* E11-US08 manual book note browser acceptance on a disposable loopback API. */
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
assert.equal(process.env.KNOWLEDGE_TEST_BOOK_CRITICAL_NOTES,'1','Run only against a fresh synthetic book instance');
const sample=await pdf('livre');
const root='/api/sources/'+sample.id+'/book';
const {book}=await request(root);
const [first,second]=book.segments;
assert.equal(second.page,2);
const notePath=id=>root+'/segments/'+id+'/critical-annotations';
const query='?'+new URLSearchParams({version:book.version});
const secondPath=notePath(second.id);
const initial=await request(secondPath+query);
assert.deepEqual(initial,{annotations:[],olderVersionCount:0});

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[],reads=[],statusWrites=[];
let failReadOnce=true,failPostOnce=false,failStatusOnce=false;
try{
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(req.method()==='POST')writes.push({path:url.pathname+url.search,body:req.postDataJSON()});
    if(req.method()==='PATCH'){
      statusWrites.push({path:url.pathname+url.search,body:req.postDataJSON()});
      if(failStatusOnce){
        failStatusOnce=false;
        return route.fulfill({status:409,json:{error:{code:'STALE_BOOK_VERSION',message:'Version périmée (fixture).'}}});
      }
    }
    if(req.method()==='GET'&&url.pathname.endsWith('/critical-annotations')){
      reads.push(url.pathname+url.search);
      if(failReadOnce&&url.pathname===secondPath){
        failReadOnce=false;
        return route.fulfill({status:503,json:{error:{code:'TEST_OFFLINE',message:'Indisponible (fixture).'}}});
      }
    }
    if(req.method()==='POST'&&url.pathname===secondPath&&failPostOnce){
      failPostOnce=false;
      return route.fulfill({status:409,json:{error:{code:'STALE_BOOK_VERSION',message:'Version périmée (fixture).'}}});
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+sample.id+'/book?'+new URLSearchParams({context,segment:second.id}));
  const open=page.getByText('Ouvrir les notes critiques du passage',{exact:true});
  await expect(open).toBeVisible();
  assert.deepEqual(reads,[],'no annotation access before opening');
  await open.press('Enter');
  const panel=page.getByRole('region',{name:'Notes critiques du passage',exact:true});
  await expect(panel.getByRole('alert')).toContainText('Impossible de charger');
  await panel.getByRole('button',{name:'Recharger les notes'}).click();
  await expect(panel.getByText(/Aucune note critique/)).toBeVisible();
  assert.deepEqual(reads,[secondPath+query,secondPath+query]);

  const form=panel.getByRole('form',{name:'Nouvelle note critique du passage'});
  const type=form.getByLabel('Type de note critique'),why=form.getByLabel('Justification');
  const submit=form.getByRole('button',{name:'Ajouter la note critique'});
  const text='Nuance manuelle avec la référence <strong>exemple</strong>.';
  await type.selectOption('nuance');
  await expect(submit).toBeDisabled();
  await why.fill(text);
  await expect(submit).toBeEnabled();
  assert.deepEqual(writes,[]);
  await submit.click();
  await expect(panel.getByRole('status')).toContainText('Note critique ajoutée à ce passage.');
  await expect(panel.getByText(text,{exact:true})).toBeVisible();
  await expect(panel.locator('strong').filter({hasText:'exemple'})).toHaveCount(0);
  assert.deepEqual(writes,[{path:secondPath+query,body:{type:'nuance',justification:text}}]);
  assert.equal((await request(root)).book.progress.completed,0);

  await page.getByRole('link',{name:'Passage précédent'}).click();
  await open.click();
  await expect(panel.getByText(/Aucune note critique/)).toBeVisible();
  await expect(panel.getByText(text,{exact:true})).toHaveCount(0);
  assert.deepEqual(await request(notePath(first.id)+query),initial);
  await page.getByRole('link',{name:'Passage suivant'}).click();
  await open.click();
  await expect(panel.getByText(text,{exact:true})).toBeVisible();
  await type.selectOption('nuance');
  await why.fill(text);
  await submit.click();
  await expect(panel.getByRole('status')).toContainText('Cette note critique figure déjà dans ce passage.');
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  assert.equal((await request(secondPath+query)).annotations.length,1);
  const recent='Une deuxième note distincte doit rester en tête.';
  await type.selectOption('contradiction');
  await why.fill(recent);
  await submit.click();
  const listed=panel.getByRole('listitem');
  await expect(listed).toHaveCount(2);
  await expect(listed.first()).toContainText(recent);
  await expect(listed.last()).toContainText(text);
  const currentNotes=(await request(secondPath+query)).annotations;
  assert.deepEqual(currentNotes.map(note=>note.justification),[recent,text]);
  const latestNote=currentNotes[0];
  assert.equal(latestNote.status,'proposed');
  assert.equal(latestNote.revision,1);
  const recentRow=listed.filter({hasText:recent});
  const selectStatus=recentRow.getByRole('combobox',{name:'Statut de la note',exact:true});
  const saveStatus=recentRow.getByRole('button',{name:'Enregistrer le statut',exact:true});
  const statusPath=secondPath+'/'+latestNote.id+query;
  await expect(recentRow.getByText('Statut personnel : Proposée')).toBeVisible();
  await expect(saveStatus).toBeDisabled();
  await selectStatus.selectOption('validated');
  assert.deepEqual(statusWrites,[],'selection never writes without confirmation');
  assert.equal((await request(secondPath+query)).annotations[0].status,'proposed');
  await saveStatus.click();
  await expect(panel.getByRole('status')).toContainText('Statut de la note enregistré.');
  await expect(recentRow.getByText('Statut personnel : Validée')).toBeVisible();

  const patch=(status,expectedRevision)=>request(statusPath,200,{method:'PATCH',headers:{'content-type':'application/json'},
    body:JSON.stringify({status,expectedRevision})});
  const {annotation:archived}=await patch('archived',2);
  assert.equal(archived.revision,3);
  await selectStatus.selectOption('ignored');
  await saveStatus.click();
  await expect(panel.getByRole('alert')).toContainText('Cette note a changé ailleurs.');
  await expect(recentRow.getByText('Statut personnel : Archivée')).toBeVisible();
  await expect(selectStatus).toHaveValue('archived');
  await expect(saveStatus).toBeDisabled();
  assert.equal((await request(secondPath+query)).annotations[0].status,'archived');

  await selectStatus.selectOption('proposed');
  failStatusOnce=true;
  await saveStatus.click();
  await expect(panel.getByRole('alert').filter({hasText:'n’est plus disponible'})).toBeVisible();
  await expect(saveStatus).toHaveCount(0);
  await panel.getByRole('button',{name:'Recharger le livre',exact:true}).click();
  await expect(panel).toHaveCount(0);
  await open.click();
  await expect(selectStatus).toHaveValue('archived');
  await expect(saveStatus).toBeDisabled();
  assert.deepEqual(statusWrites,[
    {path:statusPath,body:{status:'validated',expectedRevision:1}},
    {path:statusPath,body:{status:'ignored',expectedRevision:2}},
    {path:statusPath,body:{status:'proposed',expectedRevision:3}},
  ]);

  await type.selectOption('old_practice');
  const draft='Ce brouillon reste lié à la préparation précédente.';
  await why.fill(draft);
  failPostOnce=true;
  await submit.click();
  await expect(panel.getByRole('alert')).toContainText('n’est plus disponible');
  await expect(panel.getByLabel('Justification du brouillon')).toHaveValue(draft);
  await expect(submit).toHaveCount(0);
  await panel.getByRole('button',{name:'Recharger le livre'}).click();
  await expect(panel).toHaveCount(0);

  await open.click();
  await expect(panel.getByText(text,{exact:true})).toBeVisible();
  await expect(why).toHaveValue('');
  await expect(submit).toBeDisabled();
  await expect(listed.first()).toContainText(recent);
  await expect(listed.last()).toContainText(text);
  assert.deepEqual(writes,[
    {path:secondPath+query,body:{type:'nuance',justification:text}},
    {path:secondPath+query,body:{type:'nuance',justification:text}},
    {path:secondPath+query,body:{type:'contradiction',justification:recent}},
    {path:secondPath+query,body:{type:'old_practice',justification:draft}},
  ],'stale draft never automatically resubmits');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : démarrage explicite, erreur et relance, note réelle bornée au passage, brouillon obsolète non remappé, aucune progression.');
}finally{await session.close();await browser.close();}
