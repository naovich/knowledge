import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

function localOrigin(value){
  const url=new URL(value);
  assert(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&!url.username&&!url.password);
  return url.origin;
}
const web=localOrigin(process.env.KNOWLEDGE_ORIGIN);
const api=localOrigin(process.env.KNOWLEDGE_API_ORIGIN);
const text='Une étoile produit sa propre lumière. Une planète peut décrire une orbite autour de cette étoile.';
const imported=await fetch(api+'/api/sources/text',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({text,title:'Source S2 synthétique',context:'Fixture fonctionnelle'}),
});
assert.equal(imported.status,201);
const {source}=await imported.json();
assert.equal(source.status,'ready');
assert.equal(source.prepared.blocks[0].blockId,'b0001');

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext({viewport:{width:390,height:844}});
try{
  await context.route('**/*',route=>{
    try{if([api,web].includes(localOrigin(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000));
  await page.goto(web+'/sources/'+source.id);

  const summary=page.getByRole('region',{name:'Résumé de la source (S2)'});
  await expect(summary.getByText(/S2 simulé explicitement/)).toBeVisible();
  const summaryResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/summary')&&response.request().method()==='POST');
  await summary.getByRole('button',{name:'Générer le résumé'}).click();
  assert.equal((await summaryResponse).status(),200);
  await expect(summary.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toBeVisible();
  await expect(summary.getByRole('button',{name:'Bloc b0001'})).toBeVisible();

  const concepts=page.getByRole('region',{name:'Notions candidates détectées (S2)'});
  await expect(concepts.getByText(/S3 n’a pas encore évalué/)).toBeVisible();
  const conceptResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/concept-candidates')&&response.request().method()==='POST');
  await concepts.getByRole('button',{name:'Détecter les notions candidates'}).click();
  assert.equal((await conceptResponse).status(),200);
  await expect(concepts.getByRole('heading',{name:'Étoile',exact:true})).toBeVisible();
  await expect(concepts.getByRole('heading',{name:'Orbite planétaire',exact:true})).toBeVisible();
  await concepts.getByRole('button',{name:'Bloc b0001'}).first().click();
  await expect(page.locator('#source-block-b0001')).toBeFocused();

  await page.reload();
  await expect(summary.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toBeVisible();
  await expect(concepts.getByRole('heading',{name:'Étoile',exact:true})).toBeVisible();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(await (await fetch(api+'/api/sources/'+source.id+'/original')).text(),text);
  console.log('S2 simulé : résumé et notions candidates explicites, persistés et reliés au bloc S1 b0001.');
}finally{await context.close();await browser.close();}
