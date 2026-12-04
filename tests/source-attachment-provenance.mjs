/* E2-US08: passage links retain provenance when S1 reuses a block ID. Disposable local API only. */
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium,expect} from '@playwright/test';
import {createServer as createVite} from '../apps/web/node_modules/vite/dist/node/index.js';
import {makeApi} from '../apps/api/src/server.ts';
import {makeSourceStore} from '../apps/api/src/storage.ts';
import {makePdf} from './fixtures/pdf.mjs';
import {allocateLoopbackPort} from './fixtures/loopback-port.mjs';

const dataDir=await mkdtemp(join(tmpdir(),'knowledge-attachment-provenance-'));
const host='127.0.0.1',root=fileURLToPath(new URL('../apps/web/',import.meta.url));
const listen=server=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(0,host,()=>resolve(server.address().port));
});
async function close(server){
  if(!server?.listening)return;
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
let api,web,browser;
try{
  const store=await makeSourceStore(dataDir);
  async function prepare(source,text,page){
    await store.save({...source,status:'ready',prepared:{fullText:text,blocks:[{blockId:'b0001',text,sourceRef:{page}}]}});
  }
  const first='Synthetic PDF first prepared passage', updated='Synthetic PDF different prepared passage';
  const pdfBytes=makePdf([['Synthetic cover'],['Synthetic cited page']]);
  const pdf=await store.create('test.pdf','Rattachements fictifs',pdfBytes,{kind:'pdf',title:'PDF de test'});
  const docBytes=await readFile(new URL('./fixtures/office.docx',import.meta.url));
  const doc=await store.create('test.docx','Rattachements fictifs',docBytes,{kind:'docx',title:'DOCX de test'});
  await prepare(pdf,first,2);await prepare(doc,'Synthetic DOCX prepared passage',21);
  const config={dataDir,s1Port:65530,webPort:await allocateLoopbackPort()};
  api=await makeApi(config);
  const apiOrigin='http://'+host+':'+await listen(api),webOrigin='http://'+host+':'+config.webPort;
  web=await createVite({root,configFile:join(root,'vite.config.ts'),server:{host,port:config.webPort,strictPort:true,
    proxy:{'/api':{target:apiOrigin,changeOrigin:true}}}});
  await web.listen();
  async function call(path,payload,status=payload===undefined?200:201){
    const response=await fetch(apiOrigin+path,{signal:AbortSignal.timeout(10000),redirect:'error',
      ...(payload===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
    const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;
  }
  const {domain}=await call('/api/domains',{name:'Rattachements de test'});
  const courses='/api/domains/'+domain.id+'/courses';
  const {course}=await call(courses,{name:'Cours fictif',level:'beginner'});
  const base=courses+'/'+course.id, structure=base+'/structure';
  const node=async(kind,parentId,name)=>(await call(structure,{kind,parentId,name})).node;
  const module=await node('module',course.id,'Module fictif');
  const chapter=await node('chapter',module.id,'Chapitre fictif');
  const section=await node('section',chapter.id,'Section fictive');
  const {notion}=await call(base+'/sections/'+section.id+'/notions',{name:'Notion fictive'});
  const target={kind:'notion',domainId:domain.id,courseId:course.id,sectionId:section.id,id:notion.id};
  const sourcePath=source=>'/api/sources/'+source.id;
  const attach=source=>sourcePath(source)+'/attachments', targetPath='/api/source-attachments?'+new URLSearchParams(target);
  const fake=await call(attach(doc),{target,role:'primary',reference:{blockId:'b0001',page:21}},400);
  assert.equal(fake.error.code,'INVALID_SOURCE_REFERENCE');
  const docLink=(await call(attach(doc),{target,role:'primary',reference:{blockId:'b0001'}})).attachment;
  assert.deepEqual(docLink.reference,{blockId:'b0001'});
  const oldLink=(await call(attach(pdf),{target,role:'reference',reference:{blockId:'b0001',page:2}})).attachment;
  assert.deepEqual(oldLink.reference,{blockId:'b0001',page:2});
  const storage=join(dataDir,'source-attachments','attachments.json');
  const before=await readFile(storage);
  browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext({viewport:{width:390,height:844},locale:'fr-FR'});
  const writes=[];
  await session.route('**/*',route=>{
    const req=route.request(),u=new URL(req.url());
    if(![webOrigin,apiOrigin].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(req.method()))writes.push(u.pathname);
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(20_000);
  const panel=page.getByRole('region',{name:'Rattachements de la source'});
  const row=panel.getByRole('listitem');
  const original=scope=>scope.getByRole('link',{name:'Consulter l’original'});
  const stale=scope=>scope.getByText(/repère.*indisponible/i);
  await page.goto(webOrigin+'/sources/'+doc.id);
  await expect(original(row)).toHaveAttribute('href',sourcePath(doc)+'/original');
  await expect(row.getByText('Bloc b0001',{exact:true})).toBeVisible();
  await expect(row.getByText('Page 21',{exact:false})).toHaveCount(0);
  await page.goto(webOrigin+'/sources/'+pdf.id);
  await expect(original(row)).toHaveAttribute('href',sourcePath(pdf)+'/original#page=2');
  await prepare(pdf,updated,2); // Same page+block ID, different exact prepared content.
  await page.reload();
  await expect(stale(row)).toBeVisible();
  await expect(original(row)).toHaveAttribute('href',sourcePath(pdf)+'/original');
  await expect(row.getByText(/Page 2|Bloc b0001/)).toHaveCount(0);
  await row.getByRole('link',{name:'Ouvrir la notion'}).click();
  await expect(page.getByRole('heading',{name:notion.name,exact:true})).toBeVisible();
  await page.getByText('Sources rattachées',{exact:true}).click();
  const otherSide=page.getByRole('list',{name:'Rattachements'}).getByRole('listitem').filter({hasText:'PDF de test'});
  await expect(stale(otherSide)).toBeVisible();
  await expect(original(otherSide)).toHaveAttribute('href',sourcePath(pdf)+'/original');
  for(const path of [attach(pdf),targetPath]){
    const item=(await call(path)).attachments.find(item=>item.id===oldLink.id);
    assert(item?.referenceStale);assert.equal(item.reference,undefined);
  }
  assert(Buffer.from(await readFile(storage)).equals(before),'Read validation must not rewrite persisted attachments');
  const pdfOriginal=await fetch(apiOrigin+sourcePath(pdf)+'/original',{signal:AbortSignal.timeout(10000),redirect:'error'});
  assert.equal(pdfOriginal.status,200);assert(Buffer.from(await pdfOriginal.arrayBuffer()).equals(pdfBytes));
  assert.deepEqual(writes,[],'Browser navigation and stale fallbacks never mutate');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : vrai rattachement, DOCX sans fausse page, repère PDF réutilisé signalé des deux côtés, originaux inchangés.');
}finally{
  await browser?.close();await web?.close();await close(api);
  await rm(dataDir,{recursive:true,force:true});
}
