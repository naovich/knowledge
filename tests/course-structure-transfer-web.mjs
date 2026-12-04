/* E1-US07: real same-course structural move, disposable loopback listeners only. */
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
const request=async(path,status,method='GET',body)=>{
  const response=await fetch(api+path,{method,redirect:'error',signal:AbortSignal.timeout(timeout),
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  const result=await response.json();
  assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(result));return result;
};
const create=async(path,data,key)=>(await request(path,201,'POST',data))[key];
const domain=await create('/api/domains',{name:'Transfert interne '+randomUUID().slice(0,8)},'domain');
const courses='/api/domains/'+domain.id+'/courses';
const course=await create(courses,{name:'Optique',level:'beginner'},'course');
const coursePath=courses+'/'+course.id,path=coursePath+'/structure';
const node=(kind,parentId,name)=>create(path,{kind,parentId,name},'node');
const main=await node('module',course.id,'Mesures'),dest=await node('module',course.id,'Applications');
const chapter=await node('chapter',main.id,'Lentilles'),other=await node('chapter',dest.id,'Lentilles');
const section=await node('section',chapter.id,'Focale'),kept=await node('section',chapter.id,'Rayons');
const notionsPath=coursePath+'/sections/'+section.id+'/notions';
const notion=await create(notionsPath,{name:'Distance focale'},'notion');
const list=async()=>(await request(path,200)).nodes;
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:430,height:860},isMobile:true,hasTouch:true});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* only local fixture */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const panel=page.getByRole('region',{name:'Structure du cours « '+course.name+' »'});
  async function openStructure(){
    const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:domain.name,exact:true})});
    await card.getByRole('button',{name:'Modifier le domaine'}).click();
    await card.getByRole('heading',{name:course.name,exact:true}).locator('..').getByRole('button',{name:'Ouvrir la structure du cours'}).click();
    await expect(panel).toBeVisible();
  }
  async function openTransfer(entity,parent){
    const opener=parent.getByRole('button',{name:'Déplacer '+entity.name+' dans ce cours',exact:true});
    await opener.focus();await opener.press('Enter');
    const group=panel.getByRole('group',{name:'Déplacer '+entity.name+' dans ce cours',exact:true});
    await expect(group).toBeFocused();
    return {group,opener};
  }
  async function preview(group){
    const done=page.waitForResponse(response=>new URL(response.url()).pathname===path+'/move-preview'&&response.request().method()==='POST');
    await group.getByRole('button',{name:'Voir le nouvel emplacement'}).click();
    const response=await done;
    assert.equal(response.status(),200);
    const value=await response.json();
    await expect(group.locator('dd').nth(0)).toHaveText(value.beforePath.join(' → '));
    await expect(group.locator('dd').nth(1)).toHaveText(value.afterPath.join(' → '));
    return value;
  }
  const action=group=>group.getByRole('button',{name:'Confirmer le déplacement',exact:true});
  await page.goto(web+'/domains');
  await openStructure();
  await expect(panel.getByRole('button',{name:'Déplacer '+main.name+' dans ce cours',exact:true})).toHaveCount(0);

  const baseline=await list();
  const first=await openTransfer(section,panel);
  const select=first.group.getByLabel('Chapitre de destination');
  assert.deepEqual(await select.locator('option').evaluateAll(options=>options.map(option=>option.value)),['',other.id]);
  await select.selectOption(other.id);
  const planned=await preview(first.group);
  assert.equal(planned.status,'ready');
  assert.deepEqual(await list(),baseline,'preview never mutates the canonical structure');
  await first.group.getByRole('button',{name:'Annuler le déplacement'}).click();
  await expect(first.opener).toBeFocused();
  assert.deepEqual(await list(),baseline);

  const second=await openTransfer(section,panel);
  await second.group.getByLabel('Chapitre de destination').selectOption(other.id);
  await preview(second.group);
  const external=(await list()).find(row=>row.id===other.id);
  assert(external);
  await request(path+'/'+other.id,200,'PATCH',{name:'Lentilles retouchées',expectedRevision:external.revision});
  await action(second.group).click();
  await expect(panel.getByText(/La structure a changé ailleurs/)).toBeVisible();
  await expect(second.group).toHaveCount(0);
  assert.equal((await list()).find(row=>row.id===section.id).parentId,chapter.id);
  const fresh=await openTransfer(section,panel);
  await fresh.group.getByLabel('Chapitre de destination').selectOption(other.id);
  await preview(fresh.group);
  await action(fresh.group).click();
  await expect(panel.getByText('Déplacement enregistré.',{exact:true})).toBeVisible();
  await expect(fresh.opener).toBeFocused();
  assert.equal((await list()).find(row=>row.id===section.id).parentId,other.id);
  assert.deepEqual((await request(notionsPath,200)).notions,[notion]);

  const revised=(await list()).find(row=>row.id===other.id);
  await request(path+'/'+other.id,200,'PATCH',{name:'Lentilles',expectedRevision:revised.revision});
  await page.reload();await openStructure();
  const mainRow=panel.getByText(/^Module \d+ : Mesures$/).locator('../..');
  const movedChapter=await openTransfer(chapter,mainRow);
  await movedChapter.group.getByLabel('Module de destination').selectOption(dest.id);
  assert.equal((await preview(movedChapter.group)).status,'rename_required');
  await expect(action(movedChapter.group)).toHaveCount(0);
  const rename=movedChapter.group.getByLabel('Nouveau nom');
  await expect(rename).toBeFocused();
  await rename.fill('Lentilles et expériences');
  assert.equal((await preview(movedChapter.group)).status,'ready');
  await action(movedChapter.group).click();
  await expect(panel.getByText('Déplacement enregistré.',{exact:true})).toBeVisible();
  const after=await list();
  assert.equal(after.find(row=>row.id===chapter.id).parentId,dest.id);
  assert.equal(after.find(row=>row.id===chapter.id).name,'Lentilles et expériences');
  assert.equal(after.find(row=>row.id===kept.id).parentId,chapter.id);
  await page.reload();await openStructure();
  await expect(panel.getByText(/^Chapitre \d+ : Lentilles et expériences$/)).toBeVisible();
  console.log('Chrome mobile structural transfer: current course scope, exact previews, cancel, stale reload, rename, confirm, persistent descendants.');
}finally{await session.close();await browser.close();}
