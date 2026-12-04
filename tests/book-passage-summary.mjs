/* E11-US04 real browser/Knowledge API with synthetic loopback S1 and S2 fixtures. */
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
assert.equal(process.env.KNOWLEDGE_TEST_BOOK_SUMMARY,'1','Run only against the synthetic book summary fixture');
const sample=await pdf('livre');
const root='/api/sources/'+sample.id+'/book';
const {book}=await request(root);
const second=book.segments[1];assert.equal(second.page,2);
const secondPath=root+'/segments/'+second.id+'/summary';
const firstPath=root+'/segments/'+book.segments[0].id+'/summary';
const versionQuery='?'+new URLSearchParams({version:book.version});
const available=await request(secondPath+versionQuery);
assert.equal(available.mode,'mock');
assert.equal(available.summary,null);
assert.equal(book.progress.completed,0);

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[];
let staleOnce=false;
try{
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(req.method()==='POST'){
      writes.push({path:url.pathname,body:req.postDataJSON()});
      if(staleOnce&&url.pathname===secondPath){
        staleOnce=false;
        return route.fulfill({status:409,json:{error:{code:'STALE_BOOK_VERSION',message:'Version périmée (fixture).'}}});
      }
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+sample.id+'/book?'+new URLSearchParams({context,segment:second.id}));
  const disclosure=page.getByText('Résumé S2 du passage',{exact:true});
  await expect(disclosure).toBeVisible();
  assert.equal(writes.length,0);
  await disclosure.press('Enter');
  const panel=page.getByRole('region',{name:'Résumé du passage'});
  await expect(panel.getByText(/Mode test/)).toBeVisible();
  assert.equal(writes.length,0);
  const generate=panel.getByRole('button',{name:/Générer (le|un nouveau) résumé/});
  const units=panel.getByLabel('Longueur souhaitée');
  const target=panel.getByLabel(/^Cible/);
  const progress=page.getByRole('region',{name:'Progression de la lecture complète'});
  await expect(progress).toContainText('0 / 2');
  await units.selectOption('source_percent');
  await target.fill('25');
  await panel.getByLabel('Tolérance (%)').fill('0');
  await generate.click();
  await expect(panel.getByText('Synthèse synthétique du passage.',{exact:true})).toBeVisible();
  await expect(panel.getByText(/Résumé partiel/)).toBeVisible();
  const citation=panel.getByRole('link',{name:/Page 2, bloc/});
  await expect(citation).toHaveAttribute('href','/api/sources/'+sample.id+'/original#page=2');
  await expect(panel.getByRole('link',{name:/b0001/})).toHaveCount(0);
  assert.deepEqual(writes,[{path:secondPath,body:{version:book.version,length:{unit:'source_percent',value:25,tolerancePercent:0}}}]);

  await units.selectOption('words');
  await target.fill('5');
  const wordsResponse=page.waitForResponse(r=>new URL(r.url()).pathname===secondPath&&r.request().method()==='POST');
  await generate.click();
  assert.equal((await wordsResponse).status(),200);
  await expect.poll(()=>writes.length).toBe(2);
  assert.equal(writes[1].body.length.unit,'words');
  await expect(generate).toBeEnabled();
  await units.selectOption('characters');
  await target.fill('17');
  const charsResponse=page.waitForResponse(r=>new URL(r.url()).pathname===secondPath&&r.request().method()==='POST');
  await generate.click();
  assert.equal((await charsResponse).status(),200);
  await expect.poll(()=>writes.length).toBe(3);
  assert.equal(writes[2].body.length.unit,'characters');
  await expect(generate).toBeEnabled();

  await page.getByRole('link',{name:'Passage précédent'}).click();
  await expect(panel).toHaveCount(0);
  await disclosure.click();
  await expect(panel.getByText(/Mode test/)).toBeVisible();
  await expect(panel.getByText('Synthèse synthétique du passage.',{exact:true})).toHaveCount(0);
  assert.equal((await request(firstPath+versionQuery)).summary,null);
  await page.getByRole('link',{name:'Passage suivant'}).click();
  await disclosure.click();
  await expect(panel.getByText('Synthèse synthétique du passage.',{exact:true})).toBeVisible();
  staleOnce=true;
  await generate.click();
  await expect(panel.getByRole('alert')).toContainText('La structure du livre a changé');
  await expect(panel.getByRole('button',{name:'Recharger le passage'})).toBeVisible();
  await expect(panel.getByText('Synthèse synthétique du passage.',{exact:true})).toHaveCount(0);
  await expect(progress).toContainText('0 / 2');
  assert.equal((await request(root)).book.progress.completed,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

  const empty=await pdf('vide');
  await page.goto(web+'/sources/'+empty.id+'/book?'+new URLSearchParams({context}));
  await expect(page.getByText(/ni structure exploitable ni page référencée/)).toBeVisible();
  await expect(disclosure).toHaveCount(0);
  console.log('Chrome 390px : opt-in, trois unités S2, références triées côté API, persistance par passage, état périmé, aucun marquage automatique.');
}finally{await session.close();await browser.close();}
