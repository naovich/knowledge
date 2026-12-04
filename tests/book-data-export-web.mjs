/* Extended E15-US05 export with a real disposable Knowledge API and synthetic book data. */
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

const dataDir=await mkdtemp(join(tmpdir(),'knowledge-book-export-browser-'));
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
  const source=await store.create('Livre fictif à exporter.pdf','Contexte exclu de l’export',bytes,{kind:'pdf'});
  async function prepare(word,target=source){
    const first='Premier contenu '+word,second='Second contenu '+word;
    await store.save({...target,status:'ready',prepared:{fullText:first+'\n'+second,blocks:[
      {blockId:'b0001',text:first,sourceRef:{page:1}},
      {blockId:'b0002',text:second,sourceRef:{page:2}},
    ]}});
  }
  await prepare('synthétique ancien');
  const config={dataDir,s1Port:65530,webPort:await allocateLoopbackPort()};
  api=await makeApi(config);
  const apiOrigin='http://'+host+':'+await start(api);
  web=await createVite({root:webRoot,configFile:join(webRoot,'vite.config.ts'),
    server:{host,port:config.webPort,strictPort:true,proxy:{'/api':{target:apiOrigin,changeOrigin:true}}}});
  await web.listen();config.webPort=web.httpServer.address().port;
  const webOrigin='http://'+host+':'+config.webPort;
  const root='/api/sources/'+source.id+'/book';
  async function request(path,index=200,body,method=body===undefined?'GET':'POST'){
    const response=await fetch(apiOrigin+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
      ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
    const result=await response.json();assert.equal(response.status,index,JSON.stringify(result));return result;
  }
  const {book:old}=await request(root);
  const passage=(page,book)=>book.segments.find(segment=>segment.page===page);
  const annotate=(book,page,justification)=>request(root+'/segments/'+passage(page,book).id+'/critical-annotations?'+
    new URLSearchParams({version:book.version}),201,{type:'nuance',justification});
  const oldText='Nuance d’archive sur la page 2.';
  const {annotation:older}=await annotate(old,2,oldText);
  const oldNotePath=root+'/segments/'+passage(2,old).id+'/critical-annotations/'+older.id+'?'+new URLSearchParams({version:old.version});
  const {annotation:archived}=await request(oldNotePath,200,{status:'archived',expectedRevision:older.revision},'PATCH');
  assert.equal(archived.status,'archived');
  assert.equal(archived.revision,2);
  await prepare('synthétique révisé');
  const {book:current}=await request(root);
  assert.notEqual(current.version,old.version);
  const currentText='Note personnelle sur la page 1.';
  const {annotation:active}=await annotate(current,1,currentText);
  const oldHistory=await request(root+'/critical-annotation-history?'+new URLSearchParams({version:current.version}));
  const historical=oldHistory.annotations.find(row=>row.id===archived.id);
  assert(historical);

  const selected=[passage(1,current).id,passage(2,current).id];
  const completed=[selected[1]];
  const study=await request(root+'/manual-study',200,{version:current.version,revision:0,selected,completed},'PUT');
  assert.equal(study.state,'active');
  assert.deepEqual((await request(root)).book.progress,{completed:0,total:2});
  const staleSource=await store.create('Deuxième livre fictif.pdf','',bytes,{kind:'pdf'});
  await prepare('synthétique ancien périmé',staleSource);
  const staleRoot='/api/sources/'+staleSource.id+'/book';
  const {book:staleBook}=await request(staleRoot);
  const staleSelected=[passage(2,staleBook).id];
  const savedStale=await request(staleRoot+'/manual-study',200,{
    version:staleBook.version,revision:0,selected:staleSelected,completed:staleSelected,
  },'PUT');
  await prepare('synthétique récent périmé',staleSource);
  assert.equal((await request(staleRoot+'/manual-study')).state,'stale');

  browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
  const writes=[];
  let downloads=0;
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![webOrigin,apiOrigin].includes(url.origin))return route.abort();
    if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push(req.method()+' '+url.pathname);
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  page.on('download',()=>{downloads++;});
  await page.goto(webOrigin+'/workspace');
  const panel=page.getByRole('region',{name:'Exporter mes données',exact:true});
  const included=panel.getByText('Dans le fichier JSON',{exact:true}).locator('..');
  const excluded=panel.getByText('Non inclus dans ce pilote',{exact:true}).locator('..');
  await expect(included.getByText('Sélection et progression de l’étude manuelle des livres',{exact:true})).toBeVisible();
  await expect(included.getByText(/Notes critiques des livres.*repère d’origine/)).toBeVisible();
  for(const entry of ['Fichiers sources d’origine','Résultats générés','Mots de passe, clés et jetons d’accès'])
    await expect(excluded.getByText(entry,{exact:true})).toBeVisible();
  assert.equal(downloads,0);assert.deepEqual(writes,[]);
  await panel.getByRole('button',{name:'Préparer mon export'}).click();
  await expect(panel.getByRole('status')).toContainText('Export prêt.');
  assert.equal(downloads,0);assert.deepEqual(writes,['POST /api/data-export']);
  const pending=page.waitForEvent('download');
  await panel.getByRole('button',{name:'Télécharger le JSON'}).click();
  const download=await pending;
  const content=await readFile(await download.path(),'utf8');
  const exported=JSON.parse(content);
  assert.equal(exported.schemaVersion,1);
  assert(exported.scope.included.includes('book_study')&&exported.scope.included.includes('book_critical_annotations'));
  assert.deepEqual(exported.bookStudy.find(row=>row.sourceId===source.id),{
    sourceId:source.id,version:current.version,revision:study.revision,selected,completed,
  });
  assert.deepEqual(exported.bookStudy.find(row=>row.sourceId===staleSource.id),{
    sourceId:staleSource.id,version:staleBook.version,revision:savedStale.revision,selected:staleSelected,completed:staleSelected,
  });
  assert.deepEqual(exported.bookCriticalAnnotations.find(row=>row.id===archived.id),{
    ...archived,origin:{sourceId:source.id,...historical.origin},
  });
  assert.equal(historical.origin.segmentId,passage(2,old).id);
  assert.equal(historical.origin.version,old.version);
  assert.equal(historical.origin.page,2);
  const activeExport=exported.bookCriticalAnnotations.find(row=>row.id===active.id);
  assert.equal(activeExport.justification,currentText);
  assert.equal(activeExport.origin.sourceId,source.id);
  assert.equal(activeExport.origin.version,current.version);
  assert.equal(activeExport.origin.segmentId,passage(1,current).id);
  assert.equal(activeExport.origin.page,1);
  assert(!content.includes(bytes.toString('base64')));
  assert(!content.includes('Premier contenu synthétique'));
  assert(!content.includes('Contexte exclu de l’export'));
  assert(!Object.hasOwn(exported,'sources')&&!Object.hasOwn(exported,'originals'));
  assert(!/"(?:password|token|downloadPath)"\s*:/iu.test(content));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(downloads,1);assert.deepEqual(writes,['POST /api/data-export']);
  assert.deepEqual(await request(root+'/manual-study'),study);
  assert.deepEqual((await request(root)).book.progress,{completed:0,total:2});
  console.log('Chrome 390px : export JSON explicite du livre, notes versionnées non réaffectées, étude manuelle incluse et originaux exclus.');
}finally{
  await browser?.close();
  await web?.close();
  if(api)await close(api);
  await rm(dataDir,{recursive:true,force:true});
}
