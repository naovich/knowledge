/* E1-US07: domain/root and course/same-domain reorder. Disposable loopback listeners required. */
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
const names=rows=>rows.map(row=>row.name), ids=rows=>rows.map(row=>row.id);
const domainsPath='/api/domains', suffix=randomUUID().slice(0,8);
const base=[];
for(const name of ['Prairie','Forêt','Océan'])
  base.push(await create(domainsPath,{name:name+' '+suffix},'domain'));
const main=base[0], outside=base[1];
const coursesPath=domainsPath+'/'+main.id+'/courses', outsidePath=domainsPath+'/'+outside.id+'/courses';
for(const name of ['Spectre','Prisme','Onde'])
  await create(coursesPath,{name:name+' '+suffix,level:'beginner'},'course');
const independent=await create(outsidePath,{name:'Autre cours '+suffix,level:'intermediate'},'course');
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* synthetic local URLs only */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const domainHeading=page.getByRole('region',{name:'Domaines de la bibliothèque'});
  const coursePanel=page.getByRole('region',{name:'Cours de '+main.name,exact:true});
  async function openCoursePanel(){
    const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:main.name,exact:true})});
    await card.getByRole('button',{name:'Modifier le domaine'}).click();
    await expect(coursePanel.getByRole('button',{name:'Réorganiser les cours'})).toBeVisible();
  }
  async function exercise({path,key,parent,title,draftName,headSelector,done,justCreated}){
    const baseline=(await request(path,200))[key];
    assert.equal(baseline[0].name,justCreated,'the API prepends the confirmed row');
    const edits=parent.getByRole('group',{name:title,exact:true});
    const opener=parent.getByRole('button',{name:title,exact:true});
    const persisted=parent.getByRole('list',{name:key==='domains'?'Liste des domaines':'Liste des cours',exact:true}).locator(headSelector);
    const draft=edits.getByRole('list',{name:draftName,exact:true});
    const confirm=edits.getByRole('button',{name:'Confirmer et enregistrer l’ordre'});
    await expect(persisted).toHaveText(names(baseline));
    async function swapFrom(rows){
      const [first,second,...rest]=rows;
      await opener.focus();
      await opener.press('Enter');
      await expect(edits).toBeFocused();
      await expect(confirm).toBeDisabled();
      const up=draft.getByRole('button',{name:'Monter '+second.name+' (position 2)',exact:true});
      await up.focus();await up.press('Enter');
      const next=[second,first,...rest];
      await expect(draft.locator(':scope > li > span')).toHaveText(names(next));
      return next;
    }
    await swapFrom(baseline);
    await expect(persisted).toHaveText(names(baseline));
    assert.deepEqual((await request(path,200))[key],baseline,'keyboard rearranges only local draft');
    await edits.getByRole('button',{name:'Annuler le réordonnancement'}).click();
    await expect(opener).toBeFocused();
    assert.deepEqual((await request(path,200))[key],baseline,'cancel leaves records untouched');
    const proposed=await swapFrom(baseline);
    const reordered=page.waitForResponse(response=>
      new URL(response.url()).pathname===path+'/order'&&response.request().method()==='PATCH');
    await confirm.click();
    assert.equal((await reordered).status(),200,'first reorder after UI creation uses the canonical expected order');
    await expect(parent.getByText(done,{exact:true})).toBeVisible();
    await expect(persisted).toHaveText(names(proposed));
    assert.deepEqual((await request(path,200))[key],proposed,'only positions change; IDs and revisions are unchanged');
    await swapFrom(proposed);
    const remote=[...proposed.slice(1),proposed[0]];
    await request(path+'/order',200,'PATCH',{expectedOrder:ids(proposed),orderedIds:ids(remote)});
    await confirm.click();
    await expect(parent.getByText(/L’ordre a changé ailleurs/)).toBeVisible();
    await expect(persisted).toHaveText(names(remote));
    await expect(draft).toHaveCount(0);
    assert.deepEqual((await request(path,200))[key],remote,'a stale draft is not replayed');
    return remote;
  }
  await page.goto(web+'/domains');
  const newDomainName='Domaine créé dans le navigateur '+suffix;
  await domainHeading.getByRole('button',{name:'Nouveau domaine'}).click();
  await domainHeading.getByRole('textbox',{name:'Nom du domaine',exact:true}).fill(newDomainName);
  await domainHeading.getByRole('button',{name:'Créer le domaine',exact:true}).click();
  await expect(domainHeading.getByRole('heading',{name:newDomainName,exact:true})).toBeVisible();
  const domainTest={path:domainsPath,key:'domains',parent:domainHeading,title:'Réorganiser les domaines',
    draftName:'Ordre proposé des domaines',headSelector:':scope > li > article h2',done:'Ordre des domaines enregistré.',justCreated:newDomainName};
  const domainOrder=await exercise(domainTest);
  await openCoursePanel();
  const newCourseName='Cours créé dans le navigateur '+suffix;
  await coursePanel.getByRole('button',{name:'Nouveau cours'}).click();
  const courseForm=coursePanel.getByRole('form',{name:'Créer un cours'});
  await courseForm.getByLabel(/^Nom du cours/).fill(newCourseName);
  await courseForm.getByLabel(/^Niveau cible/).selectOption('beginner');
  await courseForm.getByRole('button',{name:'Créer le cours',exact:true}).click();
  await expect(coursePanel.getByRole('heading',{name:newCourseName,exact:true})).toBeVisible();
  const courseTest={path:coursesPath,key:'courses',parent:coursePanel,title:'Réorganiser les cours',
    draftName:'Ordre proposé des cours',headSelector:':scope > li > h4',done:'Ordre des cours enregistré.',justCreated:newCourseName};
  const courseOrder=await exercise(courseTest);
  assert.deepEqual((await request(outsidePath,200)).courses,[independent],'course reorder stays within its current domain');
  await page.reload();
  await expect(domainHeading.getByRole('list',{name:'Liste des domaines'}).locator(domainTest.headSelector)).toHaveText(names(domainOrder));
  await openCoursePanel();
  await expect(coursePanel.getByRole('list',{name:'Liste des cours'}).locator(courseTest.headSelector)).toHaveText(names(courseOrder));
  console.log('Chrome scoped orders: accessible drafts, cancel, confirm, independent roots and course scope, stale refresh and reload.');
}finally{await session.close();await browser.close();}
