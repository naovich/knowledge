/* E15-US05 local export; run against disposable Knowledge API and browser. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const request=async (path,method='GET',body,status=200)=>{
  const response=await fetch(api+'/api'+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(data));return data;
};
const suffix=randomUUID().slice(0,8),domainName='Domaine à exporter '+suffix;
await request('/domains','POST',{name:domainName},201);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
try{
  let preparations=0,downloads=0,failedPrepare=false,expiredHead=false;
  await session.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(url.pathname==='/api/data-export'&&req.method()==='POST'){
      preparations++;
      if(failedPrepare){failedPrepare=false;return route.fulfill({status:422,json:{error:{code:'DATA_EXPORT_FAILED'}}});}
    }
    if(url.pathname.startsWith('/api/data-export/download/')){
      if(req.method()==='HEAD'&&expiredHead){
        expiredHead=false;return route.fulfill({status:410});
      }
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  page.on('download',()=>{downloads++;});
  await page.goto(web+'/workspace');
  const panel=page.getByRole('region',{name:'Exporter mes données'});
  await expect(panel.getByText('Dans le fichier JSON',{exact:true})).toBeVisible();
  await expect(panel.getByText(/Bibliothèque active/)).toBeVisible();
  await expect(panel.getByText('Mots de passe, clés et jetons d’accès',{exact:true})).toBeVisible();
  await expect(panel.getByText('Fichiers sources d’origine',{exact:true})).toBeVisible();
  assert.equal(preparations,0);
  assert.equal(downloads,0);
  await expect(panel.getByRole('button',{name:'Télécharger le JSON'})).toHaveCount(0);

  failedPrepare=true;await panel.getByRole('button',{name:'Préparer mon export'}).click();
  await expect(panel.getByRole('alert')).toContainText('Aucun fichier partiel');
  await panel.getByRole('button',{name:'Réessayer l’export'}).click();
  await expect(panel.getByRole('status')).toContainText('Export prêt.');
  assert.equal(preparations,2);
  assert.equal(downloads,0);
  const started=page.waitForEvent('download');
  await panel.getByRole('button',{name:'Télécharger le JSON'}).click();
  const actual=await started;
  assert.match(actual.suggestedFilename(),/\.json$/u);
  const content=await readFile(await actual.path(),'utf8');
  assert(content.includes(domainName));
  const documented=JSON.parse(content);
  assert(documented&&typeof documented==='object');
  assert(!/"(?:password|token|downloadPath)"\s*:/iu.test(content));
  assert.equal(downloads,1);

  expiredHead=true;await panel.getByRole('button',{name:'Télécharger le JSON'}).click();
  await expect(panel.getByRole('status')).toContainText('Le lien d’export a expiré');
  await expect(panel.getByRole('button',{name:'Télécharger le JSON'})).toHaveCount(0);
  await panel.getByRole('button',{name:'Préparer un nouvel export'}).click();
  await expect(panel.getByRole('status')).toContainText('Export prêt.');
  assert.equal(preparations,3);
  assert.equal(downloads,1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : export JSON local explicite, périmètre, pas de téléchargement automatique, erreur et expiration récupérables.');
}finally{await session.close();await browser.close();}
