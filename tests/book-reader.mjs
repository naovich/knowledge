/* E11-US02/10: browser + Knowledge API on isolated, disposable sources. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {makePdf,pdfPages} from './fixtures/pdf.mjs';

function local(input){
  const u=new URL(input);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const native=process.env.KNOWLEDGE_TEST_BOOK_NATIVE==='1';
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
const sample=await pdf('livre');
const samplePath='/api/sources/'+sample.id+'/book';
const {book}=await request(samplePath);
assert.equal(book.structure,'s1');
assert(book.segments.length>=2);
const second=book.segments[1];
assert.equal(second.page,2);
assert.equal(book.progress.completed,0);
const {segment}=await request(samplePath+'/segments/'+second.id);
assert.match(segment.text,/Second page reference/);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
const writes=[];
await session.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==web&&url.origin!==api)return route.abort();
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push({path:url.pathname,body:req.postDataJSON()});
  return route.continue();
});
const page=await session.newPage();
page.setDefaultTimeout(timeout);
const scoped=new URLSearchParams({context}).toString();
const nav=()=>page.getByRole('navigation',{name:'Passages dans l’ordre du livre'});
const passage=()=>page.locator('.book-passage');
const progress=()=>page.getByRole('region',{name:'Progression de la lecture complète'});
try{
  await page.goto(web+'/sources/'+sample.id+'?'+scoped);
  await page.getByRole('button',{name:'Détecter les chapitres et sections'}).click();
  await expect(page.getByRole('heading',{name:'Structure détectée'})).toBeVisible({timeout});
  await page.getByRole('link',{name:'Ouvrir la lecture complète'}).click();
  await expect(page.getByRole('heading',{name:sample.filename,exact:true})).toBeVisible({timeout});
  await expect(progress()).toContainText('0 / '+book.segments.length,{timeout});
  await expect(progress()).toContainText('L’apprentissage ciblé n’est pas disponible',{timeout});
  await expect(nav().getByRole('link').first()).toContainText(pdfPages[0][0],{timeout});
  await page.getByRole('link',{name:'Passage suivant'}).click();
  await expect(passage().getByLabel('Texte du passage')).toContainText('Second page reference',{timeout});
  await expect(passage().getByRole('link',{name:'Page 2 du PDF original'})).toHaveAttribute('href','/api/sources/'+sample.id+'/original#page=2',{timeout});
  assert.equal(writes.length,0,'opening and navigating does not mark progress');
  await passage().getByRole('button',{name:'Marquer ce passage comme lu'}).click();
  await expect(progress()).toContainText('1 / '+book.segments.length,{timeout});
  assert.deepEqual(writes,[{path:samplePath+'/progress',body:{version:book.version,segmentId:second.id,completed:true}}]);
  await page.reload();
  await expect(passage().getByRole('button',{name:'Retirer la marque de lecture'})).toBeVisible({timeout});
  assert.equal(new URL(page.url()).searchParams.get('segment'),second.id);
  await page.getByRole('button',{name:'Retirer la marque de lecture'}).click();
  await expect(progress()).toContainText('0 / '+book.segments.length,{timeout});
  assert.equal(writes.at(-1).body.completed,false);
  await page.getByRole('link',{name:'Retour à la fiche source'}).click();
  await expect(page.getByRole('heading',{name:sample.filename,exact:true})).toBeVisible({timeout});
  assert.equal(new URL(page.url()).pathname,'/sources/'+sample.id);
  assert.equal(new URL(page.url()).searchParams.get('context'),context);

  if(native){
    const unstructured=await pdf('sans-chapitres',makePdf([['A quiet paragraph without a heading.'],['Another page of simple prose.']]));
    await page.goto(web+'/sources/'+unstructured.id+'/book?'+scoped);
    await expect(page.getByText('Knowledge propose un découpage par pages',{exact:false})).toBeVisible({timeout});
    await expect(nav().getByRole('link').first()).toContainText('Page 1',{timeout});
  }else{
    const partial=await pdf('partiel');
    await page.goto(web+'/sources/'+partial.id+'/book?'+scoped);
    await expect(page.getByText('La préparation comporte des limites.',{exact:false})).toBeVisible({timeout});
    await page.getByText('Limites signalées par S1').click();
    await expect(page.getByText('Seule la première page est disponible',{exact:false})).toBeVisible({timeout});
    const empty=await pdf('vide');
    await page.goto(web+'/sources/'+empty.id+'/book?'+scoped);
    await expect(page.getByText('S1 n’a fourni ni structure exploitable ni page référencée.',{exact:false})).toBeVisible({timeout});
    await expect(page.getByRole('link',{name:'Consulter le PDF original'})).toBeVisible({timeout});
    assert.equal(await nav().count(),0);
    assert.equal(await page.getByRole('button',{name:'Marquer ce passage comme lu'}).count(),0);
  }
  assert.equal(writes.length,2,'only explicit mark/unmark wrote progress');
  console.log('E11-US02/10: Chrome, lecture ordonnée, repères PDF, progression explicite persistée et '+(native?'vrai découpage S1 par pages':'limites et absence de structure.'));
}finally{await browser.close();}
