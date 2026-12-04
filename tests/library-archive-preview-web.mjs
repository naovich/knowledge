/* E1-US08: structural preview only, against a disposable local Knowledge API and browser. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const url=new URL(value);assert.equal(url.protocol,'http:');
  assert(['127.0.0.1','[::1]','localhost'].includes(url.hostname)&&!url.username&&!url.password);
  return url.origin;
}
assert.equal(process.env.KNOWLEDGE_DISPOSABLE_ACCEPTANCE,'1','Run this scenario with pnpm test:acceptance on disposable storage');
const web=loopback(process.env.KNOWLEDGE_ORIGIN);
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN);
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000),suffix=randomUUID().slice(0,8);
const get=async(path,payload)=>{
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(payload===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
  const result=await response.json();assert.equal(response.status,payload===undefined?200:201,JSON.stringify(result));return result;
};
const primaryName='Archive Nord '+suffix,otherName='Archive Sud '+suffix,courseName='Cours homonyme '+suffix;
const childName='Module distinct '+suffix,tree='/api/library-tree',catalog='/api/library-move-preview',preview='/api/library-archive-preview';
const {domain:primary}=await get('/api/domains',{name:primaryName});
const {domain:other}=await get('/api/domains',{name:otherName});
const courses=domain=>'/api/domains/'+domain.id+'/courses';
const {course}=await get(courses(primary),{name:courseName,level:'beginner'});
const {course:sibling}=await get(courses(other),{name:courseName,level:'beginner'});
await get(courses(primary)+'/'+course.id+'/structure',{kind:'module',parentId:course.id,name:childName});
const before=await get(tree);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},locale:'fr-FR'});
try{
  const writes=[],requested=[],catalogReads=[];let stale=false,limited=false;
  await session.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(req.method()))writes.push({method:req.method(),path:u.pathname});
    if(u.pathname===catalog){
      catalogReads.push(req.method());
      if(limited)return route.fulfill({status:413,json:{error:{code:'MOVE_PREVIEW_TREE_LIMIT'}}});
    }
    if(u.pathname===preview){
      requested.push([req.method(),u.searchParams.get('kind'),u.searchParams.get('id')]);
      if(stale){stale=false;return route.fulfill({status:409,json:{error:{code:'ARCHIVE_PREVIEW_CHANGED'}}});}
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/library-tree');
  await expect(page.getByRole('list',{name:'Domaines de la bibliothèque'})).toBeVisible();
  assert.deepEqual(catalogReads,[],'Do not load the complete global catalog before disclosure');
  assert.deepEqual(requested,[],'No implicit preview during ordinary navigation');
  const disclosure=page.getByText('Aperçu du retrait',{exact:true});
  const panel=page.locator('details').filter({has:disclosure});
  await disclosure.click();
  const select=panel.getByLabel('Élément concerné'),submit=panel.getByRole('button',{name:'Prévisualiser le retrait',exact:true});
  const result=panel.getByRole('region',{name:'Impact structurel'});
  await expect(submit).toBeDisabled();
  await expect(select.getByRole('option',{name:new RegExp('^Cours.*'+course.id.slice(0,8)+'.*'+primaryName+'.*'+courseName+'$')})).toHaveCount(1);
  await expect(select.getByRole('option',{name:new RegExp('^Cours.*'+sibling.id.slice(0,8)+'.*'+otherName+'.*'+courseName+'$')})).toHaveCount(1);
  await select.selectOption('course:'+course.id);
  assert.deepEqual(requested,[],'Selection must not submit or mutate');
  const response=page.waitForResponse(item=>new URL(item.url()).pathname===preview);
  await submit.click();
  const responseValue=await response;assert.equal(responseValue.status(),200);
  const first=await responseValue.json();
  assert.equal(first.status,'structural_preview');assert.equal(first.target.id,course.id);
  assert.deepEqual(first.target.path.map(item=>item.name),[primaryName,courseName]);
  assert.deepEqual(first.counts,{domain:0,course:0,module:1,chapter:0,section:0,notion:0});
  assert.deepEqual(first.descendants.map(item=>item.name),[childName]);
  await expect(result).toBeVisible();await expect(result).toContainText(primaryName);
  await result.getByText('Voir les éléments descendants',{exact:true}).click();
  await expect(result.getByText(new RegExp(childName))).toBeVisible();
  await select.selectOption('course:'+sibling.id);
  await expect(result).toHaveCount(0);
  assert.equal(requested.length,1);
  stale=true;await submit.click();
  await expect(panel.getByRole('alert')).toBeVisible();await expect(result).toHaveCount(0);
  await panel.getByRole('button',{name:'Recharger les choix',exact:true}).click();
  await expect(select.getByRole('option',{name:new RegExp('^Cours.*'+sibling.id.slice(0,8)+'.*'+otherName+'.*'+courseName+'$')})).toHaveCount(1);
  assert.equal(requested.length,2,'Refreshing choices does not replay a preview');
  await select.selectOption('course:'+sibling.id);
  const second=page.waitForResponse(item=>new URL(item.url()).pathname===preview);
  await submit.click();
  const secondResult=await (await second).json();
  assert.equal(secondResult.target.id,sibling.id);assert.deepEqual(secondResult.descendants,[]);
  await expect(result).toContainText(otherName);await expect(result).not.toContainText(childName);
  await expect(panel.getByRole('button',{name:/Confirmer|Supprimer|Archiver|Appliquer/})).toHaveCount(0);
  assert.deepEqual(requested,[['GET','course',course.id],['GET','course',sibling.id],['GET','course',sibling.id]]);
  assert.deepEqual(await get(tree),before,'The active library remains identical');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  limited=true;await panel.getByRole('button',{name:'Recharger les choix',exact:true}).click();
  await expect(panel.getByRole('status')).toContainText('Aucun aperçu partiel n’est affiché');
  await expect(result).toHaveCount(0);await expect(submit).toHaveCount(0);
  assert.equal(requested.length,3);assert.deepEqual(writes,[]);
  console.log('Chrome 390px : aperçu structurel explicite, homonymes exacts, conflits et arbre incomplet, aucune écriture.');
}finally{await session.close();await browser.close();}
