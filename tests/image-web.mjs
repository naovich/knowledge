/* E2-US12 browser acceptance. Run against disposable local Knowledge + native S1 with OCR. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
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
const root=new URL(process.env.KNOWLEDGE_IMAGE_FIXTURES??'./fixtures/',import.meta.url);
const suffix=randomUUID().slice(0,8),scope='Image synthétique '+suffix;
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources?context='+encodeURIComponent(scope));
  const choose=page.getByRole('button',{name:'Image',exact:true});
  const file=page.getByLabel('Fichier image');
  const submit=page.getByRole('button',{name:'Importer une image ou un schéma'});
  await choose.click();
  await file.setInputFiles({name:'incompatible.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')});
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('image PNG ou JPEG');
  for(const [ext,mime] of [['png','image/png'],['jpg','image/jpeg']]){
    const bytes=await readFile(new URL('diagram.'+ext,root));
    const filename='figure-'+suffix+'.'+ext;
    await file.setInputFiles({name:filename,mimeType:mime,buffer:bytes});
    await submit.click();
    await expect(page.getByRole('heading',{name:filename,exact:true})).toBeVisible({timeout});
    await expect(page.getByRole('heading',{name:'Texte reconnu (OCR)'})).toBeVisible({timeout});
    await expect(page.getByLabel('Contenu du texte extrait')).toContainText('SYNTHETIC TRIANGLE',{timeout});
    await expect(page.getByText(/n’interprète ni les graphiques/)).toBeVisible();
    const picture=page.getByRole('img',{name:'Image originale « '+filename+' »'});
    await expect(picture).toBeVisible();
    assert.equal(await picture.evaluate(image=>image.naturalWidth),790);
    const original=page.getByRole('link',{name:'Télécharger l’image originale'});
    const href=await original.getAttribute('href');
    assert.match(href,/^\/api\/sources\/[a-f0-9-]+\/original$/);
    const download=await fetch(api+href,{signal:AbortSignal.timeout(timeout),redirect:'error'});
    assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),mime);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
    assert.equal(new URL(page.url()).searchParams.get('context'),scope);
    await expect(page.getByRole('link',{name:/^Page \d+$/})).toHaveCount(0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  }
  console.log('Chrome 390px et S1 réel : refus SVG, PNG/JPEG, OCR de la figure fictive, source originale identique, contexte et absence de fausse page.');
}finally{await session.close();await browser.close();}
