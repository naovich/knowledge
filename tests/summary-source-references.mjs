/* E2-US08: actual local summary store and mock loopback S2, wholly synthetic. */
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {chromium,expect} from '@playwright/test';
import {createServer as createVite} from '../apps/web/node_modules/vite/dist/node/index.js';
import {makeApi} from '../apps/api/src/server.ts';
import {makeSourceStore} from '../apps/api/src/storage.ts';
import {allocateLoopbackPort} from './fixtures/loopback-port.mjs';
import {makePdf} from './fixtures/pdf.mjs';
import {pcmWave} from './fixtures/media.mjs';

const dataDir=await mkdtemp(join(tmpdir(),'knowledge-summary-refs-'));
const host='127.0.0.1',root=fileURLToPath(new URL('../apps/web/',import.meta.url));
const listen=server=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(0,host,()=>resolve(server.address().port));
});
async function close(server){
  if(!server?.listening)return;
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
const text='Source synthétique pour le test de référencement.';
let stub,api,web,browser;
try{
  const store=await makeSourceStore(dataDir);
  async function seed(filename,kind,sourceRef,bytes){
    const source=await store.create(filename,'Références synthétiques',bytes,{...(kind===undefined?{}:{kind}),title:filename});
    await store.save({...source,status:'ready',prepared:{fullText:text,blocks:[{blockId:'b0001',text,sourceRef}]}});
    return source;
  }
  const pdfBytes=makePdf(Array.from({length:7},(_,i)=>['Synthetic fixture page '+(i+1)]));
  const pdf=await seed('test.pdf','pdf',{page:7},pdfBytes);
  const legacy=await seed('ancien.pdf',undefined,{page:2},pdfBytes);
  const doc=await seed('test.docx','docx',{page:3},await readFile(new URL('./fixtures/office.docx',import.meta.url)));
  const audio=await seed('test.wav','audio',{page:99,timestampStartSec:0,timestampEndSec:12.5},pcmWave(13*8000));
  const syntheticSummary='Résumé synthétique vérifié.';
  let analyzed=0;
  stub=createServer(async(req,res)=>{
    const reply=(status,data)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data));
    if(req.url!=='/v1/semantic/analyze'||req.method!=='POST'||req.headers['x-execution-mode']!=='mock')return reply(422,{});
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>4096)return reply(413,{});chunks.push(chunk);}
    let body;try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{return reply(422,{});}
    if(body.document?.fullText!==text||JSON.stringify(body.options?.outputs)!=='["summary"]')return reply(422,{});
    analyzed++;
    reply(200,{documentId:body.document.documentId,processingLimits:[],summary:{text:syntheticSummary,sourceBlockIds:['b0001']}});
  });
  const config={dataDir,s1Port:65530,s2Port:await listen(stub),s2Mode:'mock',webPort:await allocateLoopbackPort()};
  api=await makeApi(config);
  const apiOrigin='http://'+host+':'+await listen(api), webOrigin='http://'+host+':'+config.webPort;
  web=await createVite({root,configFile:join(root,'vite.config.ts'),server:{host,port:config.webPort,strictPort:true,
    proxy:{'/api':{target:apiOrigin,changeOrigin:true}}}});
  await web.listen();
  const sourcePath=source=>'/api/sources/'+source.id,summaryPath=source=>sourcePath(source)+'/summary';
  const browserOpts=process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{};
  browser=await chromium.launch({headless:true,...browserOpts});
  const session=await browser.newContext({viewport:{width:390,height:844},locale:'fr-FR'});
  const writes=[];let tampered=null;
  await session.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()),method=req.method();
    if(![webOrigin,apiOrigin].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(method))writes.push(u.pathname);
    if(tampered&&method==='GET'&&u.pathname===summaryPath(pdf)){
      const response=await route.fetch({maxRedirects:0});
      const existing=await response.json();
      existing.summary.citations=tampered;
      return route.fulfill({response,json:existing});
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(20_000);
  const panel=page.getByRole('region',{name:'Résumé de la source'});
  async function open(source){
    await page.goto(webOrigin+'/sources/'+source.id);
    await expect(panel.getByText('Mode test :',{exact:false})).toBeVisible();
  }
  async function generate(source,expected){
    const pending=page.waitForResponse(item=>new URL(item.url()).pathname===summaryPath(source)&&item.request().method()==='POST');
    await panel.getByRole('button',{name:'Générer le résumé',exact:true}).click();
    const response=await pending;assert.equal(response.status(),200);
    assert.deepEqual((await response.json()).summary.citations,[expected]);
    await expect(panel.getByText(syntheticSummary,{exact:true})).toBeVisible();
  }
  const block=()=>panel.getByRole('link',{name:/Bloc b0001/i});
  async function focusBlock(){
    await expect(block()).toHaveAttribute('href','#source-block-b0001');
    await block().click();await expect(page.locator('#source-block-b0001')).toBeFocused();
  }

  await open(pdf);assert.deepEqual(writes,[]);
  await generate(pdf,{blockId:'b0001',page:7});
  await expect(panel.getByRole('link',{name:/Page 7, bloc b0001/i})).toHaveAttribute('href',sourcePath(pdf)+'/original#page=7');
  const original=await fetch(apiOrigin+sourcePath(pdf)+'/original',{signal:AbortSignal.timeout(10000),redirect:'error'});
  assert.equal(original.status,200);assert.equal(original.headers.get('content-type'),'application/pdf');
  assert(Buffer.from(await original.arrayBuffer()).equals(pdfBytes));
  await open(legacy);await generate(legacy,{blockId:'b0001',page:2});
  await expect(panel.getByRole('link',{name:/Page 2, bloc b0001/i})).toHaveAttribute('href',sourcePath(legacy)+'/original#page=2');
  await open(doc);assert.equal(analyzed,2);
  await generate(doc,{blockId:'b0001',page:3});
  await expect(panel.locator('a[href*="#page="]')).toHaveCount(0);await focusBlock();
  await open(audio);
  await generate(audio,{blockId:'b0001',page:99});
  await expect(panel.locator('a[href*="#page="]')).toHaveCount(0);
  await expect(panel.getByText(/Repère média.*0:00.*0:12,5/)).toBeVisible();await focusBlock();

  // Deliberately tamper with a read response after real persistence: a false page and foreign block are not linked.
  tampered=[{blockId:'b0001',page:11},{blockId:'b-fantome',page:13}];
  await open(pdf);await expect(panel.getByText(syntheticSummary,{exact:true})).toBeVisible();
  await expect(panel.locator('a[href*="#page="]')).toHaveCount(0);
  await expect(panel.getByRole('link',{name:/fantome/i})).toHaveCount(0);
  await expect(panel.getByText('Bloc b-fantome indisponible dans la préparation actuelle.',{exact:true})).toBeVisible();
  await focusBlock();
  assert.deepEqual(writes,[summaryPath(pdf),summaryPath(legacy),summaryPath(doc),summaryPath(audio)]);
  assert.equal(analyzed,4);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : vrai résumé local, page PDF exacte, bloc DOCX, temps média S1, faux renvois écartés.');
}finally{
  await browser?.close();await web?.close();await close(api);await close(stub);
  await rm(dataDir,{recursive:true,force:true});
}
