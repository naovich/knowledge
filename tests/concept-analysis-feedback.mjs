/* E15-US11 concept-list feedback: real local Knowledge API, synthetic documents and S2 double only. */
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {chromium,expect} from '@playwright/test';
import {createServer as createVite} from '../apps/web/node_modules/vite/dist/node/index.js';
import {makeApi} from '../apps/api/src/server.ts';
import {makeSourceStore} from '../apps/api/src/storage.ts';

const dataDir=await mkdtemp(join(tmpdir(),'knowledge-concept-feedback-browser-'));
const host='127.0.0.1';
const webRoot=fileURLToPath(new URL('../apps/web/',import.meta.url));
const timeout=20_000;
const start=async server=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(0,host,()=>resolve(server.address().port));
});
const close=async server=>{
  server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));
};
let api,web,browser,stub;
try{
  const store=await makeSourceStore(dataDir);
  const scope='Contexte de test';
  async function seed(title,word){
    const text='Source synthétique, jamais envoyée à un service externe : '+word+'.';
    const source=await store.create('source.txt',scope,Buffer.from(text),{kind:'text',title});
    await store.save({...source,status:'ready',error:undefined,prepared:{fullText:text,blocks:[{blockId:'b0001',text}]}});
    return source;
  }
  const input=await seed('Source de vérification 1','exemple alpha');
  const other=await seed('Source de vérification 2','exemple beta');
  let analyzed=0,empty=false;
  stub=createServer(async(req,res)=>{
    const send=(status,body)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body));
    if(req.url!=='/v1/semantic/analyze'||req.method!=='POST'||req.headers['x-execution-mode']!=='mock')
      return send(422,{error:'Unexpected fixture request'});
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>4096)return send(413,{error:'Synthetic fixture too large'});chunks.push(chunk);}
    const {document,options}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!document?.fullText?.startsWith('Source synthétique,')||JSON.stringify(options?.outputs)!=='["conceptCandidates"]')
      return send(422,{error:'Expected only synthetic notion requests'});
    analyzed++;
    send(200,{documentId:document.documentId,processingLimits:[],...(empty?{}:{conceptCandidates:[
      {label:'Notion synthétique '+analyzed,sourceBlockIds:['b0001']},
      {label:'Deuxième proposition',sourceBlockIds:['b0001']},
    ]})});
  });
  const config={dataDir,s1Port:65530,s2Port:await start(stub),s2Mode:'mock',webPort:0};
  api=await makeApi(config);
  const apiOrigin='http://'+host+':'+await start(api);
  web=await createVite({root:webRoot,configFile:join(webRoot,'vite.config.ts'),
    server:{host,port:49000+Math.floor(Math.random()*10000),strictPort:true,proxy:{'/api':{target:apiOrigin,changeOrigin:true}}}});
  await web.listen();config.webPort=web.httpServer.address().port;
  const webOrigin='http://'+host+':'+config.webPort;
  const analysisPath=source=>'/api/sources/'+source.id+'/concept-candidates';
  async function request(path,index=200,body){
    const response=await fetch(apiOrigin+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
      ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
    const result=await response.json();assert.equal(response.status,index,JSON.stringify(result));return result;
  }
  const path=analysisPath(input),feedbackPath=path+'/feedback';
  assert.equal((await request(path)).analysis,null);
  browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext({viewport:{width:390,height:844}});
  const writes=[];
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![webOrigin,apiOrigin].includes(url.origin))return route.abort();
    if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push({path:url.pathname,body:req.postDataJSON()});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(webOrigin+'/sources/'+input.id+'?'+new URLSearchParams({context:scope}));
  const panel=page.getByRole('region',{name:'Notions candidates de la source (S2)'});
  const open=panel.getByRole('button',{name:'Signaler cette analyse',exact:true});
  await expect(panel.getByText(/Mode test/)).toBeVisible();
  await expect(open).toHaveCount(0);
  assert.deepEqual(writes,[]);
  assert.equal(analyzed,0);
  await panel.getByRole('button',{name:'Détecter des notions candidates',exact:true}).click();
  await expect(open).toBeVisible();
  const first=(await request(path)).analysis;
  assert.match(first.feedbackVersion,/^[a-f0-9]{64}$/);
  const candidates=panel.getByRole('list',{name:'Notions candidates détectées',exact:true});
  await expect(candidates.getByRole('heading')).toHaveText(['Notion synthétique 1','Deuxième proposition']);
  await expect(candidates.getByRole('button',{name:/Signaler/})).toHaveCount(0);
  await expect(panel.getByText(/toute la liste affichée/)).toBeVisible();
  await open.click();
  const form=panel.getByRole('form',{name:'Signalement de l’analyse'});
  const reason=form.getByLabel('Motif'),comment=form.getByLabel('Commentaire');
  const submit=form.getByRole('button',{name:'Enregistrer le signalement'});
  await expect(reason).toBeFocused();
  await reason.selectOption('other');
  await expect(submit).toBeDisabled();
  const draft='Ce commentaire ne concerne que la première analyse.';
  await comment.fill(draft);
  assert.deepEqual(writes,[{path,body:{}}]);
  const {analysis:latest}=await request(path,200,{});
  assert.notEqual(latest.feedbackVersion,first.feedbackVersion);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===feedbackPath&&r.request().method()==='POST');
  await submit.click();
  assert.equal((await response).status(),409);
  await expect(form.getByRole('alert')).toContainText('une analyse qui n’est plus disponible');
  await expect(comment).toHaveValue(draft);
  await expect(submit).toHaveCount(0);
  await form.getByRole('button',{name:'Actualiser l’analyse',exact:true}).click();
  await expect(candidates.getByRole('heading')).toHaveText(['Notion synthétique 2','Deuxième proposition']);
  await expect(comment).toHaveValue(draft);
  await expect(open).toHaveCount(0);
  assert.equal(writes.length,2,'refresh did not resubmit');

  await form.getByRole('button',{name:'Abandonner ce brouillon'}).click();
  await open.click();
  await expect(comment).toBeEmpty();
  await reason.selectOption('inaccurate');
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname===feedbackPath&&r.request().method()==='POST');
  await submit.click();
  const confirmed=await saved;
  assert.equal(confirmed.status(),201);
  assert.equal((await confirmed.json()).feedback.status,'recorded_locally');
  await expect(panel.getByText('Signalement enregistré localement.',{exact:true})).toBeVisible();
  assert.deepEqual(writes,[
    {path,body:{}},
    {path:feedbackPath,body:{version:first.feedbackVersion,reason:'other',comment:draft}},
    {path:feedbackPath,body:{version:latest.feedbackVersion,reason:'inaccurate'}},
  ]);

  await request(analysisPath(other),200,{});
  await page.getByRole('link',{name:'Retour aux sources',exact:true}).click();
  await page.getByRole('link',{name:/Source de vérification 2/}).click();
  await open.click();
  await comment.fill('Brouillon réservé à la seconde source.');
  await page.getByRole('link',{name:'Retour aux sources',exact:true}).click();
  await page.getByRole('link',{name:/Source de vérification 1/}).click();
  await open.click();
  await expect(comment).toBeEmpty();
  await form.getByRole('button',{name:'Abandonner ce brouillon'}).click();
  empty=true;
  await panel.getByRole('button',{name:'Relancer la détection des notions candidates',exact:true}).click();
  await expect(panel.getByText(/aucune notion candidate exploitable/)).toBeVisible();
  await expect(open).toHaveCount(0);
  assert.equal(writes.filter(row=>row.path.endsWith('/feedback')).length,2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : analyse entière uniquement, signalement local explicite, conflit réel sans réassociation, navigation sans fuite de brouillon, aucun signalement sur liste vide.');
}finally{
  await browser?.close();
  await web?.close();
  if(api)await close(api);
  if(stub)await close(stub);
  await rm(dataDir,{recursive:true,force:true});
}
