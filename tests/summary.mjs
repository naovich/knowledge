import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN),web=loopback(process.env.KNOWLEDGE_ORIGIN);
const sourceText='Synthetic Test Summary. Le Soleil est une étoile située au centre du système solaire. Les autres objets gravitent autour de lui.';
const response=await fetch(api+'/api/sources/text',{method:'POST',headers:{'content-type':'application/json'},
 body:JSON.stringify({text:sourceText,title:'Résumé synthétique',context:'Validation locale'})});
assert.equal(response.status,201);
const {source}=await response.json();
assert(source.prepared?.fullText,'S1 must prepare the synthetic source');
const path='/api/sources/'+source.id;
const state=await (await fetch(api+path+'/summary')).json();
assert.equal(state.mode,'mock','The end-to-end suite must not exercise a live S2 provider');
assert.equal(state.summary,null,'Import and GET do not generate a summary');

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext({viewport:{width:390,height:844}});
try{
  await context.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(web+'/sources/'+source.id);
  const panel=page.getByRole('region',{name:'Résumé de la source'});
  await expect(panel.getByText('Mode test :',{exact:false})).toBeVisible();
  const target=panel.getByLabel(/^Cible/);
  const click=async()=>{
    const requested=page.waitForResponse(r=>new URL(r.url()).pathname===path+'/summary'&&r.request().method()==='POST');
    await panel.getByRole('button',{name:/Générer (le|un nouveau) résumé/}).click();
    const res=await requested;assert.equal(res.status(),200);
    return (await res.json()).summary;
  };
  await panel.getByLabel('Longueur souhaitée').selectOption('words');
  await target.fill('5');
  await panel.getByLabel('Tolérance (%)').fill('0');
  let summary=await click();
  assert.equal(summary.length.withinTolerance,true);
  await expect(panel.getByText('Le Soleil est une étoile.',{exact:true})).toBeVisible();
  await expect(panel.getByText('Résultat simulé, non généré par un modèle.')).toBeVisible();
  await expect(panel.getByRole('link',{name:/Bloc b/})).toBeVisible();
  await page.reload();
  await expect(panel.getByText('Le Soleil est une étoile.',{exact:true})).toBeVisible();
  await panel.getByLabel('Longueur souhaitée').selectOption('source_percent');
  await target.fill('100');
  await panel.getByLabel('Tolérance (%)').fill('0');
  summary=await click();
  assert.equal(summary.status,'partial');assert.equal(summary.length.withinTolerance,false);
  assert(!summary.citations.some(c=>c.blockId==='b9999'));
  await expect(panel.getByText('Résumé partiel.',{exact:false})).toBeVisible();
  await expect(panel.getByText('Fragment.',{exact:true})).toBeVisible();
  await panel.getByLabel('Longueur souhaitée').selectOption('characters');
  await target.fill('25');
  summary=await click();
  assert.equal(summary.status,'empty');
  await expect(panel.getByText('S2 n’a retourné aucun résumé exploitable.',{exact:false})).toBeVisible();
  assert.equal(await (await fetch(api+path+'/original')).text(),sourceText);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : opt-in S2 mock explicite, mots exacts, références persistées, résultat partiel et vide, original inchangé.');
}finally{await context.close();await browser.close();}
