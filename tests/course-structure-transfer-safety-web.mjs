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
const section=await node('section',chapter.id,'Focale');
await node('section',chapter.id,'Rayons');
const anotherModule=await node('module',course.id,'Applications');
const anotherChapter=await node('chapter',anotherModule.id,'Lentilles');
const notionsPath=coursePath+'/sections/'+section.id+'/notions';
const notion=await create(notionsPath,{name:'Distance focale'},'notion');
const notionItem=notionsPath+'/'+notion.id;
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
  await page.goto(web+'/domains');
  const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:domain.name,exact:true})});
  await card.getByRole('button',{name:'Modifier le domaine'}).click();
  await card.getByRole('heading',{name:course.name,exact:true}).locator('..').getByRole('button',{name:'Ouvrir la structure du cours'}).click();
  const chapterRow=panel.getByText(/^Module \d+ : Mesures$/).locator('../..')
    .getByText(/^Chapitre \d+ : Lentilles$/).locator('../..');
  const row=panel.getByText(/^Section \d+ : Focale$/).locator('../..');
  const opener=row.getByRole('button',{name:'Déplacer Focale dans ce cours',exact:true});
  const chapterOpener=chapterRow.getByRole('button',{name:'Déplacer Lentilles dans ce cours',exact:true});
  const group=panel.getByRole('group',{name:'Déplacer Focale dans ce cours',exact:true});
  const posted=[];
  page.on('request',req=>{
    if(req.method()==='POST'&&new URL(req.url()).pathname.startsWith(path+'/move'))posted.push(req.url());
  });
  const keyboardAttempt=async button=>{await button.focus();await page.keyboard.press('Enter');};
  async function blocked(button=opener){
    await expect(button).toHaveAttribute('aria-disabled','true');
    await keyboardAttempt(button);
    await expect(panel.getByRole('alert').filter({hasText:'Termine les modifications en cours dans cette branche'})).toBeVisible();
    await expect(panel.getByRole('group',{name:/Déplacer .* dans ce cours/})).toHaveCount(0);
    assert.deepEqual(posted,[],'no preview or confirmation POST while the affected draft is unsafe');
  }

  await row.getByRole('button',{name:'Modifier la section'}).click();
  const hierarchy=row.getByRole('region',{name:'Édition de la section'});
  await hierarchy.getByLabel('Nom de la section').fill('');
  await expect(hierarchy.getByRole('alert')).toBeVisible();
  await row.getByRole('button',{name:'Masquer l’édition'}).click();
  await blocked();
  await blocked(chapterOpener);
  await row.getByRole('button',{name:'Modifier la section'}).click();
  await expect(hierarchy.getByLabel('Nom de la section')).toHaveValue('');
  await hierarchy.getByLabel('Nom de la section').fill(section.name);
  await row.getByRole('button',{name:'Masquer l’édition'}).click();

  await row.getByRole('button',{name:'Voir les notions de la section'}).click();
  const notions=row.getByRole('region',{name:'Notions de la section « '+section.name+' »'});
  await notions.getByRole('button',{name:'Ouvrir l’éditeur de '+notion.name}).click();
  const patchArrived=Promise.withResolvers(),unblock=Promise.withResolvers(),patchDone=Promise.withResolvers();
  await page.route('**'+notionItem,async route=>{
    if(route.request().method()!=='PATCH')return await route.continue();
    patchArrived.resolve();
    await unblock.promise;
    await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:{code:'STALE_REVISION',message:'Conflit synthétique'}})});
    patchDone.resolve();
  });
  const field=notions.getByLabel('Définition courte',{exact:true});
  await field.fill('Saisie non publiée');
  await notions.getByRole('button',{name:'Masquer l’éditeur',exact:true}).click();
  await blocked();
  await patchArrived.promise;
  await blocked(chapterOpener);
  unblock.resolve();await patchDone.promise;
  await notions.getByRole('button',{name:'Ouvrir l’éditeur de '+notion.name}).click();
  await expect(notions.getByText(/Conflit : modifications non enregistrées/)).toBeVisible();
  await expect(field).toHaveValue('Saisie non publiée');
  await notions.getByRole('button',{name:'Masquer l’éditeur',exact:true}).click();
  await blocked();
  await notions.getByRole('button',{name:'Ouvrir l’éditeur de '+notion.name}).click();
  await notions.getByRole('button',{name:'Voir la version enregistrée',exact:true}).click();
  await notions.getByRole('button',{name:'Garder la version enregistrée',exact:true}).click();
  await expect(field).toHaveValue('');
  await notions.getByRole('button',{name:'Masquer l’éditeur',exact:true}).click();
  await expect(opener).toHaveAttribute('aria-disabled','false');

  // A different branch's invalid draft never blocks a move from this branch.
  const unrelated=panel.getByText(/^Section \d+ : Rayons$/).locator('../..');
  await unrelated.getByRole('button',{name:'Modifier la section'}).click();
  const unrelatedName=unrelated.getByRole('region',{name:'Édition de la section'}).getByLabel('Nom de la section');
  await unrelatedName.fill('');
  await expect(opener).toHaveAttribute('aria-disabled','false');
  await keyboardAttempt(opener);
  await expect(group).toBeFocused();
  assert.equal(await row.evaluate(node=>node.inert),true,'the moving subtree is frozen during preview and confirmation');
  assert.equal(await unrelated.evaluate(node=>node.inert),false,'outside editors remain available');
  const choices=await group.getByLabel('Chapitre de destination').locator('option').evaluateAll(options=>
    options.slice(1).map(option=>({id:option.value,label:option.textContent})));
  assert.equal(new Set(choices.map(item=>item.label)).size,2);
  assert.deepEqual(choices.map(item=>item.id).sort(),[other.id,anotherChapter.id].sort());
  for(const item of choices)assert(item.label.includes('Applications → Lentilles · Réf. '+item.id.slice(0,8)));
  await group.getByLabel('Chapitre de destination').selectOption(anotherChapter.id);
  await group.getByRole('button',{name:'Voir le nouvel emplacement'}).click();
  await group.getByRole('button',{name:'Confirmer le déplacement'}).click();
  await expect(panel.getByText('Déplacement enregistré.',{exact:true})).toBeVisible();
  await expect(opener).toBeFocused();
  assert.equal((await request(path,200)).nodes.find(item=>item.id===section.id).parentId,anotherChapter.id);
  await expect(unrelatedName).toHaveValue('');
  assert.deepEqual((await request(notionsPath,200)).notions,[notion]);
  assert.equal(posted.length,2,'only an explicit safe preview and confirmation were sent');
  console.log('Chrome transfer safety: hidden invalid/dirty/pending/conflicted drafts, homonym refs, unrelated edits and safe confirmation.');
}finally{await session.close();await browser.close();}
