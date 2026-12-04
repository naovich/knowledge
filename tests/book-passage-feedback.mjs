/* E15-US11 passage feedback acceptance against disposable loopback Knowledge and synthetic S1/S2. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {makePdf} from './fixtures/pdf.mjs';

function local(input){
  const u=new URL(input);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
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
assert.equal(process.env.KNOWLEDGE_TEST_BOOK_PASSAGE_FEEDBACK,'1','Run only against the synthetic book summary fixture');
const sample=await pdf('livre');
const root='/api/sources/'+sample.id+'/book';
const {book}=await request(root);
const second=book.segments[1];assert.equal(second.page,2);
const secondSummary=root+'/segments/'+second.id+'/summary';
const scope='?'+new URLSearchParams({version:book.version});
const feedbackPath=secondSummary+'/feedback';
const available=await request(secondSummary+scope);
assert.equal(available.mode,'mock','Never contact a real provider in this test');
assert.equal(available.summary,null);
const generate=(unit,value)=>request(secondSummary,200,{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({version:book.version,length:{unit,value,tolerancePercent:0}})});

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[];
let obsoletePreparation=false;
try{
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(req.method()==='POST'){
      writes.push({path:url.pathname+url.search,body:req.postDataJSON()});
      if(obsoletePreparation&&url.pathname===feedbackPath){
        obsoletePreparation=false;
        return route.fulfill({status:409,json:{error:{code:'STALE_BOOK_VERSION',message:'Version périmée (fixture).'}}});
      }
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+sample.id+'/book?'+new URLSearchParams({context,segment:second.id}));
  const disclosure=page.getByText('Résumé S2 du passage',{exact:true});
  await disclosure.press('Enter');
  const panel=page.getByRole('region',{name:'Résumé du passage',exact:true});
  const open=panel.getByRole('button',{name:'Signaler ce résumé',exact:true});
  await expect(panel.getByText(/Mode test/)).toBeVisible();
  await expect(open).toHaveCount(0);
  assert.deepEqual(writes,[]);
  const start=(await generate('words',5)).summary;
  assert.match(start.feedbackVersion,/^[a-f0-9]{64}$/);
  await disclosure.click();
  await expect(panel).toHaveCount(0);
  await disclosure.click();
  await open.click();
  const form=panel.getByRole('form',{name:'Signalement du résumé'});
  const reason=form.getByLabel('Motif'),comment=form.getByLabel('Commentaire');
  const submit=form.getByRole('button',{name:'Enregistrer le signalement'});
  await reason.selectOption('other');
  await expect(submit).toBeDisabled();
  const oldDraft='Commentaire concernant seulement le premier résumé de ce passage.';
  await comment.fill(oldDraft);
  const latest=(await generate('source_percent',25)).summary;
  assert.notEqual(latest.feedbackVersion,start.feedbackVersion);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===feedbackPath&&r.request().method()==='POST');
  await submit.click();
  assert.equal((await response).status(),409);
  await expect(comment).toHaveValue(oldDraft);
  await expect(form.getByRole('alert')).toContainText('ne sera pas associé à un autre résultat');
  await expect(submit).toHaveCount(0);
  await form.getByRole('button',{name:'Actualiser le résumé'}).click();
  await expect(panel.getByText(/Cible : 25 /)).toBeVisible();
  await expect(comment).toHaveValue(oldDraft);
  await expect(open).toHaveCount(0);
  assert.equal(writes.length,1);

  await form.getByRole('button',{name:'Abandonner ce brouillon'}).click();
  await open.click();
  await expect(comment).toBeEmpty();
  await reason.selectOption('inaccurate');
  const recorded=page.waitForResponse(r=>new URL(r.url()).pathname===feedbackPath&&r.request().method()==='POST');
  await submit.click();
  const saved=await recorded;
  assert.equal(saved.status(),201);
  assert.equal((await saved.json()).feedback.status,'recorded_locally');
  await expect(panel.getByText('Signalement enregistré localement.',{exact:true})).toBeVisible();

  await page.getByRole('link',{name:'Passage précédent'}).click();
  await disclosure.click();
  await expect(panel.getByText(/Mode test/)).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(panel.getByText('Signalement enregistré localement.',{exact:true})).toHaveCount(0);
  await page.getByRole('link',{name:'Passage suivant'}).click();
  await disclosure.click();
  await open.click();
  await reason.selectOption('biased');
  const prepDraft='Brouillon lié à la préparation affichée.';
  await comment.fill(prepDraft);
  obsoletePreparation=true;
  await submit.click();
  await expect(form.getByRole('button',{name:'Recharger le passage'})).toBeVisible();
  await expect(comment).toHaveValue(prepDraft);
  await expect(submit).toHaveCount(0);
  await expect(form.getByRole('button',{name:'Actualiser le résumé'})).toHaveCount(0);
  await form.getByRole('button',{name:'Recharger le passage'}).click();
  await expect(panel).toHaveCount(0);
  await disclosure.click();
  await open.click();
  await expect(comment).toBeEmpty();
  assert.deepEqual(writes,[
    {path:feedbackPath+scope,body:{version:start.feedbackVersion,reason:'other',comment:oldDraft}},
    {path:feedbackPath+scope,body:{version:latest.feedbackVersion,reason:'inaccurate'}},
    {path:feedbackPath+scope,body:{version:latest.feedbackVersion,reason:'biased',comment:prepDraft}},
  ]);
  assert.equal((await request(root)).book.progress.completed,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : signalement local borné au passage et à son résumé, conflit de résultat réel, préparation périmée sans réassociation et aucune progression.');
}finally{await session.close();await browser.close();}
