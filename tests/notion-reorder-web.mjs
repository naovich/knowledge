/* Same-section E1-US07 UI acceptance. Use two disposable loopback listeners and a temporary data root. */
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
const domain=await create('/api/domains',{name:'Ordre notion '+randomUUID().slice(0,8)},'domain');
const courses='/api/domains/'+domain.id+'/courses';
const course=await create(courses,{name:'Optique',level:'beginner'},'course');
const coursePath=courses+'/'+course.id;
const node=(kind,parentId,name)=>create(coursePath+'/structure',{kind,parentId,name},'node');
const module=await node('module',course.id,'Mesures');
const chapter=await node('chapter',module.id,'Lentilles');
const section=await node('section',chapter.id,'Focale');
const notionsPath=coursePath+'/sections/'+section.id+'/notions';
for(const name of ['Spectre','Prisme','Onde'])await create(notionsPath,{name},'notion');
const list=async()=>(await request(notionsPath,200)).notions;
const before=await list();
const ids=items=>items.map(row=>row.id);
const names=items=>items.map(row=>row.name);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
const browserWrites=[];
try{
  await session.route('**/*',route=>{
    const request=route.request();
    try{
      if([api,web].includes(loopback(request.url()))){
        if(!['GET','HEAD','OPTIONS'].includes(request.method()))browserWrites.push({
          method:request.method(),path:new URL(request.url()).pathname,
        });
        return route.continue();
      }
    }catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const panel=page.getByRole('region',{name:'Notions de la section « '+section.name+' »'});
  const displayed=panel.getByRole('list',{name:'Liste des notions'}).locator(':scope > li > p:first-child');
  const draft=panel.getByRole('list',{name:'Ordre proposé des notions'});
  const confirm=panel.getByRole('button',{name:'Confirmer et enregistrer l’ordre'});
  const opener=panel.getByRole('button',{name:'Réorganiser les notions',exact:true});
  const fieldset=panel.getByRole('group',{name:'Réorganiser les notions de cette section',exact:true});
  async function begin(){
    await opener.focus();
    await opener.press('Enter');
    await expect(fieldset).toBeFocused();
  }
  async function openSection(){
    const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:domain.name,exact:true})});
    await card.getByRole('button',{name:'Modifier le domaine'}).click();
    await card.getByRole('heading',{name:course.name,exact:true}).locator('..').getByRole('button',{name:'Ouvrir la structure du cours'}).click();
    await card.getByRole('button',{name:'Voir les notions de la section'}).click();
    await expect(displayed).toHaveCount(3);
  }
  async function swapFrom(items){
    await expect(confirm).toBeDisabled();
    const [first,second,third]=items;
    const up=draft.getByRole('button',{name:'Monter '+second.name});
    await up.focus();await up.press('Enter');
    await expect(draft.locator(':scope > li > span')).toHaveText([second.name,first.name,third.name]);
    return [second,first,third];
  }

  await page.goto(web+'/domains');
  await openSection();
  await begin();
  assert.deepEqual(browserWrites,[],'opening the draft with Enter does not write');
  await swapFrom(before);
  assert.deepEqual(browserWrites,[],'moving a draft item with Enter does not write');
  assert.deepEqual(ids(await list()),ids(before),'keyboard changes only the draft');
  await expect(displayed).toHaveText(names(before));
  const cancel=panel.getByRole('button',{name:'Annuler le réordonnancement'});
  await cancel.focus();await cancel.press('Enter');
  await expect(opener).toBeFocused();
  assert.deepEqual(browserWrites,[],'cancelling with Enter never writes');
  assert.deepEqual(ids(await list()),ids(before),'cancelling never writes');
  await begin();
  const proposal=await swapFrom(before);
  await confirm.click();
  await expect(panel.getByText('Ordre des notions enregistré.',{exact:true})).toBeVisible();
  await expect(opener).toBeFocused();
  await expect(displayed).toHaveText(names(proposal));
  const saved=await list();
  assert.deepEqual(ids(saved),ids(proposal));
  for(const item of saved){
    const original=before.find(row=>row.id===item.id);
    assert.deepEqual(item,original,'ordering never edits the notion record');
  }
  await page.reload();await openSection();
  await expect(displayed).toHaveText(names(proposal));

  await begin();
  await swapFrom(saved);
  const revised=[saved[2],saved[0],saved[1]];
  await request(notionsPath+'/order',200,'PATCH',{expectedOrder:ids(saved),orderedIds:ids(revised)});
  await confirm.click();
  await expect(panel.getByText(/L’ordre a changé ailleurs/)).toBeVisible();
  await expect(displayed).toHaveText(names(revised));
  await expect(draft).toHaveCount(0);
  await expect(opener).toBeFocused();
  assert.deepEqual(ids(await list()),ids(revised),'stale draft cannot replay automatically');
  await begin();
  const fresh=await swapFrom(revised);
  await confirm.click();
  await expect(displayed).toHaveText(names(fresh));
  assert.deepEqual(ids(await list()),ids(fresh));
  const expectedWrites=Array.from({length:3},()=>({method:'PATCH',path:notionsPath+'/order'}));
  assert.deepEqual(browserWrites,expectedWrites,'only explicit editor confirmations attempted a write');
  const treePath='/library-tree?'+new URLSearchParams({domainId:domain.id,courseId:course.id,nodeId:section.id});
  await page.goto(web+treePath);
  const treeNotions=page.getByRole('list',{name:'Éléments de ce niveau',exact:true}).getByRole('link',{name:/^Ouvrir /});
  async function checkTree(){
    await expect(treeNotions).toHaveText(names(fresh));
    for(const [index,notion] of fresh.entries()){
      await expect(treeNotions.nth(index)).toHaveAttribute('href',notionsPath.slice(4)+'/'+notion.id);
    }
  }
  await checkTree();
  await page.reload();
  await checkTree();
  assert.deepEqual(browserWrites,expectedWrites,'scoped tree navigation and reload do not write');
  await page.getByRole('link',{name:'Lire depuis ce niveau',exact:true}).click();
  const links=page.getByRole('navigation',{name:'Notions de la section',exact:true}).getByRole('link');
  async function checkReader(){
    await expect(links).toHaveText(names(fresh));
    for(const [index,notion] of fresh.entries()){
      const href=await links.nth(index).getAttribute('href');
      assert.ok(href);
      const target=new URL(href,web);
      assert.equal(target.pathname,coursePath.slice(4)+'/read');
      assert.equal(target.searchParams.get('section'),section.id);
      assert.equal(target.searchParams.get('notion'),notion.id);
    }
  }
  await checkReader();
  await page.reload();
  await checkReader();
  await links.first().click();
  await expect(page.getByRole('article',{name:fresh[0].name,exact:true})).toBeVisible();
  assert.deepEqual(browserWrites,expectedWrites,'navigating and reloading the library tree or reader never writes');
  assert.deepEqual(ids(await list()),ids(fresh));
  console.log('Chrome notion reorder: keyboard draft, cancellation, stale conflict recovery, exact persisted order in scoped tree and reader after reload, zero navigation writes.');
}finally{await session.close();await browser.close();}
