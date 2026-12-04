/* E15-US05 local export; run against disposable Knowledge API and browser. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';
import {makePdf} from './fixtures/pdf.mjs';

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
    ...(body===undefined?{}:body instanceof FormData?{body}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(data));return data;
};
const suffix=randomUUID().slice(0,8),domainName='Domaine à exporter '+suffix;
const {domain}=await request('/domains','POST',{name:domainName},201);
const base='/domains/'+domain.id+'/courses';
const {course}=await request(base,'POST',{name:'Cours à exporter '+suffix,level:'beginner'},201);
const node=async(kind,parentId,name)=>(await request(base+'/'+course.id+'/structure','POST',{kind,parentId,name},201)).node;
const module=await node('module',course.id,'Mesures');
const chapter=await node('chapter',module.id,'Comparaisons');
const section=await node('section',chapter.id,'Source vérifiée');

const sourceName='original-exclu-'+suffix+'.pdf';
const form=new FormData();
form.set('file',new Blob([makePdf()],{type:'application/pdf'}),sourceName);
const {source}=await request('/sources','POST',form,201);
const bookPath='/sources/'+source.id+'/book';
const {book}=await request(bookPath);
const passage=book.segments.find(segment=>segment.page===2);
assert(passage,'The deterministic or native S1 fixture should expose page 2.');
const scope={domainId:domain.id,courseId:course.id,sectionId:section.id};
const {notion}=await request(bookPath+'/segments/'+passage.id+'/notions','POST',{version:book.version,...scope,name:'Comparer une mesure fictive'},201);
const target={...scope,notionId:notion.id};
const annotationText='Préciser le contexte de la mesure '+suffix;
const {annotation}=await request('/critical-annotations?'+new URLSearchParams(target),'POST',{type:'nuance',justification:annotationText},201);
const testNow=Date.now();
const date=delta=>new Date(testNow+(40+delta)*86_400_000).toISOString().slice(0,10);
const {plan}=await request('/study-reviews','POST',{target,dueDate:date(0),reason:'entretien'},201);
const {plan:sessionPlan}=await request('/study-reviews/'+plan.id+'/session','POST',
  {expectedRevision:plan.revision,assessment:'again',nextDueDate:date(1)});
const {plan:postponed}=await request('/study-reviews/'+plan.id,'PATCH',{expectedRevision:sessionPlan.revision,dueDate:date(2)});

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
  const includes=panel.getByText('Dans le fichier JSON',{exact:true}).locator('..');
  const excludes=panel.getByText('Non inclus dans ce pilote',{exact:true}).locator('..');
  await expect(includes.getByText(/Bibliothèque active.*provenance de livre/)).toBeVisible();
  await expect(includes.getByText('Annotations critiques des notions actives',{exact:true})).toBeVisible();
  await expect(includes.getByText('Planning, séances, réponses personnelles et reports de révision des notions actives',{exact:true})).toBeVisible();
  await expect(excludes.getByText('Mots de passe, clés et jetons d’accès',{exact:true})).toBeVisible();
  await expect(excludes.getByText('Fichiers sources d’origine',{exact:true})).toBeVisible();
  await expect(excludes.getByText('Scores et évaluations',{exact:true})).toBeVisible();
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
  assert.equal(documented.schemaVersion,1);
  assert(documented.scope.included.includes('critical_annotations')&&documented.scope.included.includes('revisions'));
  assert(!documented.scope.excluded.includes('critical_annotations')&&!documented.scope.excluded.includes('revisions'));
  assert.deepEqual(documented.library.find(row=>row.kind==='notion'&&row.id===notion.id).bookOrigin,notion.bookOrigin);
  assert.deepEqual(documented.criticalAnnotations.find(row=>row.id===annotation.id),{target,...annotation});
  const exported=documented.reviews.find(row=>row.id===plan.id);
  assert.deepEqual(exported.target,target);
  assert.equal(exported.dueDate,date(2));
  assert.deepEqual(exported.sessions,postponed.sessions);
  assert.deepEqual(exported.adjustments,postponed.adjustments);
  assert.equal(exported.sessions.length,1);
  assert.equal(exported.adjustments.length,1);
  // The trusted minimal book label can legitimately mention the document title.
  // This is not a source record, file body or a route to the original.
  assert(!Object.hasOwn(documented,'sources')&&!Object.hasOwn(documented,'originals'));
  assert(!/"(?:filename|mimeType|originalUrl|rawBytes)"\s*:/iu.test(content));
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
  console.log('Chrome 390px : export JSON local explicite, provenance vérifiée, annotations et révisions (séance/report), pas de téléchargement automatique, erreur et expiration récupérables.');
}finally{await session.close();await browser.close();}
