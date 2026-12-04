/* E15-US11: browser acceptance against a disposable loopback API and synthetic S1/S2. */
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN),web=loopback(process.env.KNOWLEDGE_ORIGIN);
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const sourceText='Synthetic Test Summary. Le Soleil est une étoile située au centre du système solaire. Les autres objets gravitent autour de lui.';
async function request(path,index=200,body){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,index,JSON.stringify(data));
  return data;
}
const {source}=await request('/api/sources/text',201,{text:sourceText,title:'Résumé synthétique',context:'Validation locale'});
const summaryPath='/api/sources/'+source.id+'/summary',feedbackPath=summaryPath+'/feedback';
const available=await request(summaryPath);
assert.equal(available.mode,'mock','Never contact a real S2 provider in tests');
assert.equal(available.summary,null);
const length=(unit,value)=>({length:{unit,value,tolerancePercent:0}});
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[];
try{
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(req.method()==='POST')writes.push({path:url.pathname,body:req.postDataJSON()});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+source.id);
  const panel=page.getByRole('region',{name:'Résumé de la source'});
  const open=panel.getByRole('button',{name:'Signaler ce résumé',exact:true});
  await expect(panel.getByText(/Mode test/)).toBeVisible();
  await expect(open).toHaveCount(0);
  const first=(await request(summaryPath,200,length('words',5))).summary;
  assert.match(first.feedbackVersion,/^[a-f0-9]{64}$/);
  await page.reload();
  await open.click();
  const form=panel.getByRole('form',{name:'Signalement du résumé'});
  const reason=form.getByLabel('Motif'),comment=form.getByLabel('Commentaire');
  const submit=form.getByRole('button',{name:'Enregistrer le signalement'});
  await expect(reason).toBeFocused();
  await expect(form.getByText(/N’ajoute ni identifiants, ni secrets/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await reason.selectOption('other');
  await expect(submit).toBeDisabled();
  const oldDraft='Commentaire sur le premier résultat, à ne pas réutiliser.';
  await comment.fill(oldDraft);
  await expect(submit).toBeEnabled();
  assert.deepEqual(writes,[]);
  const latest=(await request(summaryPath,200,length('source_percent',100))).summary;
  assert.notEqual(latest.feedbackVersion,first.feedbackVersion);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===feedbackPath&&r.request().method()==='POST');
  await submit.click();
  assert.equal((await response).status(),409);
  await expect(form.getByRole('alert')).toContainText('ne sera pas associé à un autre résultat');
  await expect(comment).toHaveValue(oldDraft);
  await expect(comment).toHaveAttribute('readonly','');
  await expect(submit).toHaveCount(0);
  await form.getByRole('button',{name:'Actualiser le résumé'}).click();
  await expect(panel.getByText('Fragment.',{exact:true})).toBeVisible();
  await expect(comment).toHaveValue(oldDraft);
  await expect(open).toHaveCount(0);
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0],{path:feedbackPath,body:{version:first.feedbackVersion,reason:'other',comment:oldDraft}});

  await form.getByRole('button',{name:'Abandonner ce brouillon'}).click();
  await expect(open).toBeFocused();
  await open.click();
  await expect(comment).toBeEmpty();
  await reason.selectOption('inaccurate');
  const recorded=page.waitForResponse(r=>new URL(r.url()).pathname===feedbackPath&&r.request().method()==='POST');
  await submit.click();
  const saved=await recorded;
  assert.equal(saved.status(),201);
  assert.equal((await saved.json()).feedback.status,'recorded_locally');
  await expect(panel.getByText('Signalement enregistré localement.',{exact:true})).toBeVisible();
  await expect(panel.getByText(/n’est transmis ni au fournisseur/)).toBeVisible();
  assert.deepEqual(writes[1],{path:feedbackPath,body:{version:latest.feedbackVersion,reason:'inaccurate'}});
  await panel.getByLabel('Longueur souhaitée').selectOption('characters');
  await panel.getByLabel(/^Cible/).fill('25');
  await panel.getByLabel('Tolérance (%)').fill('0');
  await panel.getByRole('button',{name:'Générer un nouveau résumé'}).click();
  await expect(panel.getByText(/aucun résumé exploitable/)).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(panel.getByText('Signalement enregistré localement.',{exact:true})).toHaveCount(0);
  assert.equal(writes.filter(row=>row.path===feedbackPath).length,2,'Only explicit user submissions write feedback');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : confirmation locale, motif requis, texte « Autre », conflit réel sans réassociation et aucun signalement automatique.');
}finally{await session.close();await browser.close();}
