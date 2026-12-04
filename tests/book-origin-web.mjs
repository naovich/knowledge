/* E11-US07: notion plus server-verified book provenance, with no automatic study or content. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {makePdf} from './fixtures/pdf.mjs';
function loopback(value){
  const u=new URL(value);assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const request=async(path,payload,code=200)=>{
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(payload===undefined?{}:payload instanceof FormData?{method:'POST',body:payload}:
      {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
  const result=await response.json();assert.equal(response.status,code,path+' '+JSON.stringify(result));return result;
};
const context='Illustrations du livre '+suffix;
const form=new FormData();
const original=makePdf();
form.set('context',context);
form.set('file',new Blob([original],{type:'application/pdf'}),'origine-'+suffix+'.pdf');
const {source}=await request('/api/sources',form,201),sourcePath='/api/sources/'+source.id;
const {book}=await request(sourcePath+'/book');
const target=book.segments[1];assert.equal(target.page,2);
assert.equal(book.progress.completed,0);
const url=web+'/sources/'+source.id+'/book?'+new URLSearchParams({context,segment:target.id});
const writePath=sourcePath+'/book/segments/'+target.id+'/notions';
const {domain}=await request('/api/domains',{name:'Sources vérifiées '+suffix},201);
const domainPath='/api/domains/'+domain.id+'/courses';
const {course}=await request(domainPath,{name:'Cours test',level:'beginner'},201);
const coursePath=domainPath+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(coursePath+'/structure',{kind,parentId,name},201)).node;
const root=await node('module',course.id,'Mesures');
const chapter=await node('chapter',root.id,'Courbes');
const section=await node('section',chapter.id,'Échantillons');
const notionPath=coursePath+'/sections/'+section.id+'/notions';
const name='Vérifier une mesure fictive',definition='Comparer des mesures prises dans les mêmes conditions.';
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[];
try{
  await session.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push({path:u.pathname,body:req.postDataJSON()});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(url);
  const disclosure=page.getByText('Ajouter une notion depuis ce passage',{exact:true});
  await expect(disclosure).toBeVisible();
  await disclosure.click();
  const submit=page.getByRole('button',{name:'Créer la notion',exact:true});
  await expect(submit).toBeDisabled();
  await page.getByLabel('Domaine de destination',{exact:true}).selectOption(domain.id);
  await page.getByLabel('Cours de destination',{exact:true}).selectOption(course.id);
  await page.getByLabel('Section de destination',{exact:true}).selectOption(section.id);
  await page.getByLabel('Nom de la notion',{exact:true}).fill(name);
  await page.getByLabel('Définition (facultative)',{exact:true}).fill(definition);
  await expect(submit).toBeDisabled();
  assert.equal(writes.length,0);
  await page.getByRole('checkbox',{name:'Confirmer la création dans cette section',exact:true}).check();
  await submit.click();
  const link=page.getByRole('link',{name:'Ouvrir la notion créée',exact:true});
  await expect(link).toBeVisible();
  assert.deepEqual(writes,[{path:writePath,body:{version:book.version,domainId:domain.id,courseId:course.id,sectionId:section.id,name,definition}}]);
  const {notions}=await request(notionPath);
  const [created]=notions;assert.equal(notions.length,1);assert.equal(created.name,name);assert.equal(created.definition,definition);
  assert.equal(created.bookOrigin.sourceId,source.id);assert.equal(created.bookOrigin.page,2);
  assert.equal(created.bookOrigin.segmentId,target.id);assert.equal(created.bookOrigin.version,book.version);
  await link.click();
  await expect(page.getByRole('heading',{name:'Provenance du livre',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Page 2 du PDF original',exact:true})).toHaveAttribute('href',sourcePath+'/original#page=2');
  await page.reload();
  await expect(page.getByRole('heading',{name:'Provenance du livre',exact:true})).toBeVisible();
  assert.equal((await request(sourcePath+'/book')).book.progress.completed,0);
  const downloaded=await fetch(api+sourcePath+'/original',{redirect:'error',signal:AbortSignal.timeout(timeout)});
  assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),Buffer.from(original));
  assert.equal(writes.length,1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('E11-US07 : choix et confirmation explicites, notion et origine exactes, PDF intact et progression inchangée (Chrome 390 px).');
}finally{await session.close();await browser.close();}
