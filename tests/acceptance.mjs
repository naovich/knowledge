import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { makePdf, pdfPages } from './fixtures/pdf.mjs';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password,
    'Knowledge acceptance tests require plain HTTP loopback origins only.');
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const runType=process.env.KNOWLEDGE_ACCEPTANCE_MODE??'native';
assert(['native','edge'].includes(runType),'KNOWLEDGE_ACCEPTANCE_MODE must be native or edge.');
const runId=randomUUID().slice(0,8), contextName='Cours synthétique '+runId+' '+'.'.repeat(160);
const pdf=makePdf();
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const sourcePath='/api/sources';

async function throughApi(path,init={}){
  const response=await fetch(api+path,{...init,redirect:'error',signal:AbortSignal.timeout(timeout)});
  return response;
}
async function sourceById(id){
  const detail=await throughApi(sourcePath+'/'+encodeURIComponent(id));
  assert.equal(detail.status,200);
  return (await detail.json()).source;
}
async function listSources(){
  const response=await throughApi(sourcePath);
  assert.equal(response.status,200);
  const {sources}=await response.json();
  assert(Array.isArray(sources),'GET /api/sources must return a sources array');
  return sources;
}
async function newBrowserContext(browser){
  const instance=await browser.newContext();
  await instance.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
  // Never send browser requests to external hosts from a test using private local services.
  await instance.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  return instance;
}
async function importFromBrowser(page,filename,context=contextName){
  await page.goto(web+'/sources');
  await expect(page.getByRole('heading',{name:'Sources',exact:true})).toBeVisible({timeout});
  await page.getByLabel('Fichier PDF').setInputFiles({name:filename,mimeType:'application/pdf',buffer:pdf});
  await page.getByLabel('Contexte pédagogique').fill(context);
  const pending=page.waitForResponse(r=>new URL(r.url()).pathname===sourcePath&&r.request().method()==='POST',{timeout});
  await page.getByRole('button',{name:'Importer le PDF'}).click();
  const response=await pending;
  assert(response.ok(),'Browser upload returned HTTP '+response.status());
  const {source}=await response.json();
  assert.equal(source.filename,filename);
  assert.equal(source.context,context);
  assert(typeof source.id==='string'&&source.id.length>0);
  await expect(page.getByRole('heading',{name:filename,exact:true})).toBeVisible({timeout});
  return source;
}
async function verifyOriginal(page,id){
  const link=page.getByRole('link',{name:'Consulter le PDF original'});
  await expect(link).toBeVisible({timeout});
  const target=new URL(await link.getAttribute('href'),web);
  assert([web,api].includes(loopback(target.href)));
  assert.equal(target.pathname,sourcePath+'/'+encodeURIComponent(id)+'/original');
  const response=await fetch(target,{redirect:'error',signal:AbortSignal.timeout(timeout)});
  assert.equal(response.status,200);
  assert(/^application\/pdf\b/i.test(response.headers.get('content-type')||''),'Original must be served as PDF');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdf,'Original PDF bytes must be preserved unchanged');
}
async function assertReady(page,source){
  assert.equal(source.status,'ready');
  assert(source.prepared?.fullText?.includes(pdfPages[0][1]),'First page text missing');
  assert(source.prepared?.fullText?.includes(pdfPages[1][1]),'Second page text missing');
  const matches=pdfPages.map((lines,i)=>source.prepared.blocks.find(b=>b.text?.includes(lines[1])&&b.sourceRef?.page===i+1));
  assert(matches.every(b=>b?.blockId),'Both page references and their citable blocks must be retained');
  assert(source.prepared.tableOfContents?.some(x=>x.title?.includes('Synthetic astronomy')&&x.sourceRef?.page===1),
    'The chapter returned by S1 with its page reference is missing.');
  await expect(page.getByRole('heading',{name:'Texte extrait'})).toBeVisible({timeout});
  await expect(page.getByRole('heading',{name:'Passages et références'})).toBeVisible({timeout});
  await expect(page.getByRole('heading',{name:'Structure détectée'})).toBeVisible({timeout});
  await expect(page.getByText(pdfPages[1][1],{exact:false}).first()).toBeVisible({timeout});
  await expect(page.getByText(/\bpage\s+2\b/i).first()).toBeVisible({timeout});
  await verifyOriginal(page,source.id);
}
async function imageChecks(browser){
  const session=await newBrowserContext(browser);
  try{
    const page=await session.newPage(), artwork=await session.newPage();
    await artwork.setViewportSize({width:900,height:350});
    await artwork.setContent('<body style="margin:40px;color:black;background:white;font: bold 50px Arial">ORBITAL STUDY DIAGRAM<br>Study the orbit and the radius.</body>');
    const image=await artwork.screenshot({type:'png'});
    const mimeType='image/png';
    await page.goto(web+'/sources');
    await page.getByRole('button',{name:'Image (JPEG ou PNG)',exact:true}).click();
    const name='diagram-'+runId+'.png';
    await page.getByLabel('Fichier image').setInputFiles({name,mimeType,buffer:image});
    await page.getByLabel('Contexte pédagogique').fill(contextName);
    const pending=page.waitForResponse(r=>new URL(r.url()).pathname===sourcePath+'/image'&&r.request().method()==='POST',{timeout});
    await page.getByRole('button',{name:'Importer l’image',exact:true}).click();
    const response=await pending;
    assert.equal(response.status(),201,await response.text());
    const {source}=await response.json();
    assert.equal(source.kind,'image');assert.equal(source.context,contextName);
    assert.equal(source.status,runType==='native'?'ready':'partial',JSON.stringify(source));
    assert.match(source.prepared.fullText,/ORBITAL STUDY DIAGRAM/i);
    assert(source.prepared.blocks.some(block=>block.fullTextRange&&block.text.trim()));
    assert(!source.prepared.fullText.includes('[asset:image:'));
    await expect(page.getByRole('heading',{name,exact:true})).toBeVisible({timeout});
    await expect(page.getByRole('region',{name:'Texte extrait'})).toContainText('ORBITAL STUDY DIAGRAM');
    await page.getByRole('button',{name:'Repérer le passage dans le texte extrait'}).first().click();
    assert((await page.evaluate(()=>window.getSelection()?.toString().trim())).length>0);
    const href=await page.getByRole('link',{name:'Consulter l’image originale'}).getAttribute('href');
    assert.equal(href,'/api/sources/'+source.id+'/original');
    const original=await throughApi(href);
    assert.equal(original.headers.get('content-type'),mimeType);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()),image);
    assert.equal((await sourceById(source.id)).kind,'image');
    if(runType==='edge'){
      await expect(page.getByRole('region',{name:'Limites de la préparation'})).toContainText(/partie|Partie/);
      const send=(name,type,bytes)=>{
        const form=new FormData();form.set('file',new Blob([bytes],{type}),name);
        return throughApi(sourcePath+'/image',{method:'POST',body:form});
      };
      assert.equal((await send('mensonge.png','image/png',Buffer.from('pas une image'))).status,415);
      assert.equal((await send('erreur.jpg','image/jpeg',image)).status,415);
      await artwork.setContent('<body style="background:white"></body>');
      const jpeg=await artwork.screenshot({type:'jpeg'});
      const blank=await send('blank-'+runId+'.jpg','image/jpeg',jpeg);
      assert.equal(blank.status,201);
      const {source:empty}=await blank.json();
      assert.equal(empty.status,'empty');
      assert.equal(empty.prepared.blocks.length,0);
      assert.equal((await throughApi(sourcePath+'/'+empty.id+'/original')).headers.get('content-type'),'image/jpeg');
      await page.goto(web+'/sources/'+empty.id);
      await expect(page.getByText('L’image originale reste consultable.',{exact:false})).toBeVisible({timeout});
    }
    console.log(runType+': import image, limites OCR, bloc référencé et original conservé.');
  }finally{await session.close();}
}

async function wordChecks(browser){
  const session=await newBrowserContext(browser);
  try{
    const page=await session.newPage();
    await page.goto(web+'/sources');
    await page.getByRole('button',{name:'Word (.doc ou .docx)',exact:true}).click();
    await expect(page.getByText('Un ancien fichier .doc est converti',{exact:false})).toBeVisible({timeout});
    const buffer=await readFile(new URL('./fixtures/office.docx',import.meta.url));
    const mimeType='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const name='Exercice synthétique '+runId+'.docx';
    await page.getByLabel('Fichier Word (.doc ou .docx)').setInputFiles({name,mimeType,buffer});
    await page.getByLabel('Contexte pédagogique').fill(contextName);
    const pending=page.waitForResponse(r=>new URL(r.url()).pathname===sourcePath+'/docx'&&r.request().method()==='POST',{timeout});
    await page.getByRole('button',{name:'Importer le document Word'}).click();
    const response=await pending;
    assert.equal(response.status(),201);
    const {source}=await response.json();
    assert.equal(source.kind,'docx'); assert.equal(source.status,'ready'); assert.equal(source.context,contextName);
    await expect(page.getByRole('heading',{name,exact:true})).toBeVisible({timeout});
    await expect(page.getByText(/ALTITUDE EXERCISE/).first()).toBeVisible({timeout});
    const download=page.getByRole('link',{name:'Télécharger le document Word original'});
    const original=new URL(await download.getAttribute('href'),web);
    assert([web,api].includes(loopback(original.href)));
    const fromApi=await fetch(original,{redirect:'error',signal:AbortSignal.timeout(timeout)});
    assert.equal(fromApi.headers.get('content-type'),mimeType);
    assert.deepEqual(Buffer.from(await fromApi.arrayBuffer()),buffer);
    await page.reload();
    await expect(page.getByRole('heading',{name:'Passages et références'})).toBeVisible({timeout});
    assert.deepEqual((await sourceById(source.id)).prepared,source.prepared);
    await page.setViewportSize({width:390,height:844});
    await page.getByText('Étudier comme un livre',{exact:true}).click();
    const study=page.getByRole('region',{name:'Parcours du livre'});
    const blockRow=study.getByRole('listitem').filter({has:page.getByRole('button',{name:'Consulter le passage',exact:true})}).first();
    await blockRow.getByRole('button',{name:/Garder comme point de reprise/}).click();
    const resume=study.getByRole('region',{name:'Point de reprise'});
    await resume.getByRole('button',{name:'Reprendre à ce passage',exact:true}).click();
    assert.match(await page.evaluate(()=>document.activeElement?.id??''),/^source-block-/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Native: Word uploaded via Chrome, original unchanged including after reload, stable S1 blocks and exact bookmark.');
  }finally{await session.close();}
}

async function nativeChecks(browser){
  const session=await newBrowserContext(browser);
  const page=await session.newPage();
  const secondSession=await newBrowserContext(browser);
  try{
    const first=await importFromBrowser(page,'reference-'+runId+'.pdf');
    await assertReady(page,first);
    let additionalPreparation=0;
    page.on('request',req=>{
      if(req.method()==='POST'&&new URL(req.url()).pathname===sourcePath+'/'+first.id+'/prepare')additionalPreparation++;
    });
    const detect=page.getByRole('button',{name:'Détecter les chapitres et sections'});
    await detect.click();
    await expect(page.getByRole('heading',{name:'Structure détectée'})).toBeFocused({timeout});
    await expect(page.getByRole('link',{name:'Page 1',exact:true}).first()).toBeVisible({timeout});
    await page.getByRole('button',{name:'Ignorer la structure'}).click();
    await expect(page.getByText('Structure mise de côté pour cette consultation.',{exact:false})).toBeVisible({timeout});
    await page.getByRole('button',{name:'Revoir la structure'}).click();
    await expect(page.getByRole('heading',{name:'Structure détectée'})).toBeFocused({timeout});
    assert.equal(additionalPreparation,0,'A stored outline is reopened without sending the original to S1 again');
    await page.setViewportSize({width:390,height:844});
    await page.getByText('Étudier comme un livre',{exact:true}).click();
    const study=page.getByRole('region',{name:'Parcours du livre'});
    const chapter=study.getByRole('checkbox').first();
    await expect(chapter).toBeVisible({timeout});
    await expect(study.getByRole('status').filter({hasText:/^0\/\d+ repères étudiés/})).toBeVisible({timeout});
    const resume=study.getByRole('region',{name:'Point de reprise'});
    await expect(resume.getByText(/^Aucun point de reprise/)).toBeVisible({timeout});
    const pageLink=study.getByRole('link',{name:/^Page \d+$/}).first();
    await expect(pageLink).toHaveAttribute('href',new RegExp('/api/sources/'+first.id+'/original#page=\\d+$'));
    await study.getByRole('button',{name:/Garder comme point de reprise/}).first().click();
    await expect(resume.getByRole('link',{name:/Reprendre à la page/})).toHaveAttribute('href',await pageLink.getAttribute('href'));
    await expect(study.getByRole('status').filter({hasText:/^0\/\d+ repères étudiés/})).toBeVisible({timeout});
    await chapter.click();
    await expect(chapter).toBeChecked({timeout});
    await expect(study.getByText('Progression du livre enregistrée.',{exact:true})).toBeVisible({timeout});
    await expect(study.getByRole('status').filter({hasText:/^1\/\d+ repères étudiés/})).toBeVisible({timeout});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    assert.equal(additionalPreparation,0,'Book progress does not rerun S1');
    const detailUrl=new URL(page.url());
    assert.equal(detailUrl.pathname,'/sources/'+encodeURIComponent(first.id));
    const returned=await sourceById(first.id);
    assert.deepEqual(returned.prepared,first.prepared,'The same prepared result must be persisted');
    const listing=await listSources();
    assert(listing.some(s=>s.id===first.id&&s.context===contextName),'Uploaded source missing from persisted list');
    const reloaded=await secondSession.newPage();
    await reloaded.setViewportSize({width:390,height:844});
    await reloaded.goto(detailUrl.href);
    await expect(reloaded.getByRole('heading',{name:first.filename,exact:true})).toBeVisible({timeout});
    await assertReady(reloaded,await sourceById(first.id));
    await reloaded.getByText('Étudier comme un livre',{exact:true}).click();
    const reloadedStudy=reloaded.getByRole('region',{name:'Parcours du livre'});
    await expect(reloadedStudy.getByRole('checkbox').first()).toBeChecked({timeout});
    const reloadedResume=reloadedStudy.getByRole('region',{name:'Point de reprise'});
    await expect(reloadedResume.getByRole('link',{name:/Reprendre à la page/})).toHaveAttribute('href',await pageLink.getAttribute('href'));
    await reloadedResume.getByRole('button',{name:'Effacer le point de reprise',exact:true}).click();
    await expect(reloadedResume.getByText(/^Aucun point de reprise/)).toBeVisible({timeout});
    await expect(reloadedStudy.getByRole('checkbox').first()).toBeChecked({timeout});
    assert.equal(await reloaded.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E11-US09 : point de reprise exact et indépendant des repères étudiés, conservé après rechargement.');
    console.log('Chrome E11-US02 à 390 px : parcours livre fondé sur les repères S1, lien original et progression après rechargement sans renvoyer le document.');

    await importFromBrowser(page,'autre-contexte-'+runId+'.pdf','Autre cours '+runId);
    await reloaded.goto(web+'/sources?context='+encodeURIComponent(contextName));
    await expect(reloaded.getByText(first.filename,{exact:true})).toBeVisible({timeout});
    await expect(reloaded.getByText('autre-contexte-'+runId+'.pdf',{exact:true})).toHaveCount(0,{timeout});
    console.log('Native: PDF two pages, sources scoped by context, original byte equality, prepared content/refs/structure visible after a fresh browser session.');
  }finally{await secondSession.close();await session.close();}
}
async function edgeChecks(browser){
  const session=await newBrowserContext(browser);
  const page=await session.newPage();
  try{
    const empty=await importFromBrowser(page,'vide-'+runId+'.pdf');
    assert.equal(empty.status,'empty');
    await expect(page.getByText(/aucun contenu (extrait|exploitable)/i).first()).toBeVisible({timeout});
    await verifyOriginal(page,empty.id);
    assert.equal((await sourceById(empty.id)).status,'empty');
    const partial=await importFromBrowser(page,'partiel-'+runId+'.pdf');
    assert.equal(partial.status,'partial');
    assert(partial.prepared?.fullText?.includes(pdfPages[0][1]));
    assert(partial.prepared?.processingLimits?.length,'Processing limits should be saved');
    await expect(page.getByText('Partiel',{exact:true}).first()).toBeVisible({timeout});
    await expect(page.getByText(pdfPages[0][1],{exact:false}).first()).toBeVisible({timeout});
    await verifyOriginal(page,partial.id);
    const failed=await importFromBrowser(page,'erreur-'+runId+'.pdf');
    assert.equal(failed.status,'error');
    assert(failed.error?.trim(),'Preparation failure should return a usable explanation');
    await expect(page.getByText('Erreur',{exact:true}).first()).toBeVisible({timeout});
    await verifyOriginal(page,failed.id);
    const retry=page.waitForResponse(r=>new URL(r.url()).pathname===sourcePath+'/'+failed.id+'/prepare'&&r.request().method()==='POST',{timeout});
    await page.getByRole('button',{name:'Relancer la préparation'}).click();
    const response=await retry;
    assert(response.ok(),'Retry returned HTTP '+response.status());
    const {source:ready}=await response.json();
    assert.equal(ready.id,failed.id,'Retry must not create another source');
    await assertReady(page,ready);
    assert.equal((await sourceById(failed.id)).status,'ready');
    await page.setViewportSize({width:390,height:844});
    await page.getByText('Étudier comme un livre',{exact:true}).click();
    const study=page.getByRole('region',{name:'Parcours du livre'});
    await expect(study.getByRole('status').filter({hasText:/^0\/\d+ repères étudiés/})).toBeVisible({timeout});
    await study.getByRole('button',{name:/Garder comme point de reprise/}).first().click();
    await expect(study.getByText('Point de reprise enregistré.',{exact:true})).toBeVisible({timeout});
    await expect(study.getByRole('status').filter({hasText:/^0\/\d+ repères étudiés/})).toBeVisible({timeout});
    await study.getByRole('checkbox').first().click();
    await expect(study.getByRole('checkbox').first()).toBeChecked({timeout});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await page.reload();
    await page.getByText('Étudier comme un livre',{exact:true}).click();
    await expect(study.getByRole('checkbox').first()).toBeChecked({timeout});
    await study.getByRole('button',{name:'Choisir les passages à étudier',exact:true}).click();
    const selection=study.getByRole('group',{name:'Ma sélection pour l’étude ciblée'});
    for(const checkbox of await selection.getByRole('checkbox').all())await checkbox.uncheck();
    await selection.getByRole('button',{name:'Annuler la sélection',exact:true}).click();
    await expect(study.getByRole('checkbox').first()).toBeChecked({timeout});
    await study.getByRole('button',{name:'Choisir les passages à étudier',exact:true}).click();
    for(const checkbox of await selection.getByRole('checkbox').all())await checkbox.uncheck();
    await selection.getByRole('button',{name:'Enregistrer ma sélection',exact:true}).click();
    await expect(study.getByText('Aucun repère dans ta sélection.',{exact:true})).toBeVisible({timeout});
    await page.reload();
    await page.getByText('Étudier comme un livre',{exact:true}).click();
    await expect(study.getByText('Aucun repère dans ta sélection.',{exact:true})).toBeVisible({timeout});
    await study.getByRole('button',{name:'Afficher de nouveau tous les passages',exact:true}).click();
    await expect(study.getByRole('checkbox').first()).toBeChecked({timeout});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E11-US11 aperçu manuel : choix persistant des repères, annulation et retour à tout le livre sans perdre la progression.');
    await expect(study.getByRole('checkbox').first()).toBeChecked({timeout});
    console.log('Chrome E11-US02 à 390 px : progression persistée avec un résultat S1 simulé.');
    console.log('Edge cases: originals survive empty, partial and transient S1 success/failure; partial content shown and same source can be retried.');
  }finally{await session.close();}
}
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
try{
  if(process.env.KNOWLEDGE_ACCEPTANCE_IMAGE_ONLY!=='1'){
    if(runType==='native'){await nativeChecks(browser);await wordChecks(browser);}
    else await edgeChecks(browser);
  }
  await imageChecks(browser);
}finally{await browser.close();}
