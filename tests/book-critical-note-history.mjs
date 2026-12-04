/* E11 archived notes: self-contained real loopback Knowledge API, isolated synthetic PDF, no S1/S2. */
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium,expect} from '@playwright/test';
import {createServer as createVite} from '../apps/web/node_modules/vite/dist/node/index.js';
import {makeApi} from '../apps/api/src/server.ts';
import {makeSourceStore} from '../apps/api/src/storage.ts';
import {makePdf} from './fixtures/pdf.mjs';
import {allocateLoopbackPort} from './fixtures/loopback-port.mjs';

const dataDir=await mkdtemp(join(tmpdir(),'knowledge-history-browser-'));
const host='127.0.0.1';
const webRoot=fileURLToPath(new URL('../apps/web/',import.meta.url));
const timeout=20_000;
const start=async server=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(0,host,()=>resolve(server.address().port));
});
const close=async server=>{
  server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));
};
let api,web,browser;
try{
  const store=await makeSourceStore(dataDir);
  const bytes=makePdf();
  const source=await store.create('Livre fictif historique.pdf','',bytes,{kind:'pdf'});
  async function prepare(word){
    const first='Premier contenu '+word,second='Second contenu '+word;
    await store.save({...source,status:'ready',prepared:{fullText:first+'\n'+second,blocks:[
      {blockId:'b0001',text:first,sourceRef:{page:1}},
      {blockId:'b0002',text:second,sourceRef:{page:2}},
    ]}});
  }
  await prepare('initial');
  const config={dataDir,s1Port:65530,webPort:await allocateLoopbackPort()};
  api=await makeApi(config);
  const apiOrigin='http://'+host+':'+await start(api);
  web=await createVite({root:webRoot,configFile:join(webRoot,'vite.config.ts'),
    server:{host,port:config.webPort,strictPort:true,proxy:{'/api':{target:apiOrigin,changeOrigin:true}}}});
  await web.listen();
  const webOrigin='http://'+host+':'+config.webPort;
  const root='/api/sources/'+source.id+'/book';
  const history=root+'/critical-annotation-history';
  async function request(path,index=200,body,method='POST'){
    const response=await fetch(apiOrigin+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
      ...(body===undefined?{}:{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
    const result=await response.json();assert.equal(response.status,index,JSON.stringify(result));return result;
  }
  const {book:old}=await request(root);
  const find=(page,book)=>book.segments.find(segment=>segment.page===page);
  const oldPassage=find(2,old);
  const oldText='Nuance historique sur la page 2 : vérifier la formulation.';
  const oldPath=root+'/segments/'+oldPassage.id+'/critical-annotations?'+new URLSearchParams({version:old.version});
  const {annotation:oldNote}=await request(oldPath,201,{type:'nuance',justification:oldText});
  const oldStatusPath=root+'/segments/'+oldPassage.id+'/critical-annotations/'+oldNote.id+'?'+new URLSearchParams({version:old.version});
  await request(oldStatusPath,200,{status:'archived',expectedRevision:1},'PATCH');
  await prepare('version révisée');
  const {book:current}=await request(root);
  assert.notEqual(current.version,old.version);
  const openPath='/sources/'+source.id+'/book?'+new URLSearchParams({segment:find(1,current).id});
  const currentNotes=(book,page)=>root+'/segments/'+find(page,book).id+'/critical-annotations?'+new URLSearchParams({version:book.version});
  assert.deepEqual(await request(currentNotes(current,1)),{annotations:[],olderVersionCount:1});

  browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext({viewport:{width:390,height:844}});
  const reads=[],writes=[];
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![webOrigin,apiOrigin].includes(url.origin))return route.abort();
    if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push(req.url());
    if(url.pathname===history)reads.push(url.pathname+url.search);
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(webOrigin+openPath);
  const notesToggle=page.getByText('Ouvrir les notes critiques du passage',{exact:true});
  await notesToggle.press('Enter');
  const disclosure=page.getByText('Afficher les notes des préparations précédentes (1)',{exact:true});
  await expect(disclosure).toBeVisible();
  assert.deepEqual(reads,[],'no archive GET before explicit reveal');
  const panel=page.getByRole('region',{name:'Notes des préparations précédentes',exact:true});
  await disclosure.press('Enter');
  const note=panel.getByRole('listitem');
  const original=note.getByRole('link',{name:'Page 2 du PDF original',exact:true});
  await expect(note.getByText(oldText,{exact:true})).toBeVisible();
  await expect(note.getByText('Statut personnel : Archivée')).toBeVisible();
  await expect(note.getByRole('combobox')).toHaveCount(0);
  await expect(note.getByRole('button',{name:'Enregistrer le statut'})).toHaveCount(0);
  await expect(note.getByText(/Ancien repère.*Livre fictif historique\.pdf/)).toBeVisible();
  await expect(note.locator('code')).toHaveAttribute('title',old.version);
  await expect(original).toHaveAttribute('href','/api/sources/'+source.id+'/original#page=2');
  await expect(note.getByRole('link')).toHaveCount(1);
  assert.equal(new URL(page.url()).searchParams.get('segment'),find(1,current).id);
  assert.deepEqual(reads,[history+'?version='+current.version]);

  await disclosure.click();
  await expect(panel).toHaveCount(0);
  await prepare('troisième version');
  const {book:latest}=await request(root);
  await disclosure.click();
  await expect(panel.getByRole('alert')).toContainText('La préparation affichée n’est plus disponible');
  await expect(panel.getByText(oldText,{exact:true})).toHaveCount(0);
  assert.deepEqual(reads,[history+'?version='+current.version,history+'?version='+current.version]);
  await panel.getByRole('button',{name:'Recharger le livre',exact:true}).click();
  await expect(panel).toHaveCount(0);
  await notesToggle.click();
  await disclosure.click();
  await expect(original).toBeVisible();
  assert.equal(reads.at(-1),history+'?version='+latest.version);
  assert.deepEqual(writes,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal((await request(root)).book.progress.completed,0);
  console.log('Chrome 390px : archives révélées uniquement sur action, anciens repères et PDF stables, conflit réel puis consultation de la nouvelle version, aucune écriture navigateur.');
}finally{
  await browser?.close();
  await web?.close();
  if(api)await close(api);
  await rm(dataDir,{recursive:true,force:true});
}
