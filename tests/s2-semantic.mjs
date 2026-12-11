import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

function localOrigin(value){
  const url=new URL(value);
  assert(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&!url.username&&!url.password);
  return url.origin;
}
const llm=process.env.KNOWLEDGE_TEST_S2_MODE==='llm';
const consent=label=>llm?'Autoriser l’envoi et '+label:label[0].toUpperCase()+label.slice(1);
const web=localOrigin(process.env.KNOWLEDGE_ORIGIN);
const api=localOrigin(process.env.KNOWLEDGE_API_ORIGIN);
const text='Une étoile produit sa propre lumière. Une planète peut décrire une orbite autour de cette étoile.';
const imported=await fetch(api+'/api/sources/text',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({text,title:'Source S2 synthétique',context:'Fixture fonctionnelle'}),
});
assert.equal(imported.status,201);
const {source}=await imported.json();
assert.equal(source.status,'ready');
assert.equal(source.prepared.blocks[0].blockId,'b0001');
const secondImported=await fetch(api+'/api/sources/text',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({text:'Une seconde source synthétique.',title:'Autre source S2 synthétique',context:'Fixture fonctionnelle'}),
});
assert.equal(secondImported.status,201);
const {source:otherSource}=await secondImported.json();

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext({viewport:{width:390,height:844}});
await context.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
try{
  await context.route('**/*',route=>{
    try{if([api,web].includes(localOrigin(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await context.newPage();
  const reactNaNWarnings=[];
  page.on('console',message=>{if(message.type()==='error'&&/NaN/.test(message.text()))reactNaNWarnings.push(message.text());});
  page.setDefaultTimeout(Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000));
  await page.goto(web+'/sources/'+source.id);

  const summary=page.getByRole('region',{name:'Résumé du document'});
  const warning=summary.getByText(/sera envoyé à l’IA configurée/);
  if(llm)await expect(warning).toBeVisible();
  else await expect(warning).toHaveCount(0);
  await page.waitForTimeout(150);
  const untouched=await (await fetch(api+'/api/sources/'+source.id+'/summary')).json();
  assert.equal(untouched.summary,null,'LLM generation must not start before explicit browser action');
  const summaryResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/summary')&&response.request().method()==='POST');
  await summary.getByRole('button',{name:consent('générer le résumé')}).click();
  const generatedSummary=await summaryResponse;
  assert.equal(generatedSummary.status(),200);
  assert.deepEqual(generatedSummary.request().postDataJSON(),llm?{authorizePreparedTextTransmission:true}:{},
    'automatic length must omit summaryLength from the Knowledge request');
  await expect(summary.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toBeVisible();
  await expect(summary.getByText('Résumé généré avec la longueur automatique.',{exact:true})).toBeVisible();
  await expect(summary.getByText(llm?'Provenance : analyse par l’IA.':'Provenance : mode démonstration, sans IA.',{exact:true})).toBeVisible();
  await expect(summary.getByRole('button',{name:'Passage 1'})).toBeVisible();

  await summary.getByLabel('Cible').selectOption('words');
  const lengthValue=summary.getByLabel('Valeur');
  const tolerancePercent=summary.getByLabel('Tolérance (%)');
  await lengthValue.fill('18');
  await tolerancePercent.fill('15');
  const failedSummary=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/summary')&&response.request().method()==='POST');
  await summary.getByRole('button',{name:(llm?consent('regénérer'):'Regénérer le résumé')}).click();
  assert.equal((await failedSummary).status(),502);
  await expect(summary.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toBeVisible();
  const actionError=summary.getByRole('alert');
  await expect(actionError.getByText(/sans perdre le dernier résultat/)).toBeVisible();
  await lengthValue.fill('');
  await tolerancePercent.fill('');
  await expect(lengthValue).toHaveValue('');
  await expect(tolerancePercent).toHaveValue('');
  await expect(summary.getByText(/Renseigne une cible supérieure à 0/)).toBeVisible();
  await expect(actionError.getByRole('button',{name:llm?'Autoriser l’envoi et réessayer':'Réessayer l’analyse'})).toBeDisabled();
  await expect(summary.getByRole('button',{name:(llm?consent('regénérer'):'Regénérer le résumé')})).toBeDisabled();
  await lengthValue.fill('18');
  await tolerancePercent.fill('15');
  const retriedSummary=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/summary')&&response.request().method()==='POST');
  await actionError.getByRole('button',{name:llm?'Autoriser l’envoi et réessayer':'Réessayer l’analyse'}).click();
  const generatedWithLength=await retriedSummary;
  assert.equal(generatedWithLength.status(),200);
  assert.deepEqual(generatedWithLength.request().postDataJSON(),{
    ...(llm?{authorizePreparedTextTransmission:true}:{}),
    summaryLength:{unit:'words',value:18,tolerancePercent:15},
  });
  await expect(actionError).toHaveCount(0);
  await expect(summary.getByText(/cible de 18 mots.*tolérance de ±15%/)).toBeVisible();
  await expect(summary.getByText('L’analyse signale : La fixture signale un résumé hors de la tolérance demandée.',{exact:true})).toBeVisible();

  const concepts=page.getByRole('region',{name:'Notions détectées'});
  await expect(concepts.getByText(/ne sont pas encore évalués/)).toBeVisible();
  const conceptResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/concept-candidates')&&response.request().method()==='POST');
  await concepts.getByRole('button',{name:consent('détecter les notions candidates')}).click();
  assert.equal((await conceptResponse).status(),200);
  await expect(concepts.getByRole('heading',{name:'Étoile',exact:true})).toBeVisible();
  await expect(concepts.getByRole('heading',{name:'Orbite planétaire',exact:true})).toBeVisible();
  await concepts.getByRole('button',{name:'Passage 1'}).first().click();
  await expect(page.locator('#source-block-b0001')).toBeFocused();
  async function create(path,payload,key){
    const r=await fetch(api+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
    assert.equal(r.status,201);
    return (await r.json())[key];
  }
  const domain=await create('/api/domains',{name:'Rapprochement synthétique'},'domain');
  const coursePath='/api/domains/'+domain.id+'/courses';
  const course=await create(coursePath,{name:'Astronomie synthétique',level:'beginner'},'course');
  const courseRoot=coursePath+'/'+course.id;
  const makeNode=(kind,parentId,name)=>create(courseRoot+'/structure',{kind,parentId,name},'node');
  const module=await makeNode('module',course.id,'Systèmes');
  const chapter=await makeNode('chapter',module.id,'Astres');
  const section=await makeNode('section',chapter.id,'Étoiles');
  const notionPath=courseRoot+'/sections/'+section.id+'/notions';
  const notion=await create(notionPath,{name:'Etoile'},'notion');
  const beforeNotions=await (await fetch(api+notionPath)).json();
  const qualification=concepts.getByRole('region',{name:'Rapprocher des notions d’un cours'});
  await qualification.getByRole('button',{name:'Choisir un cours à comparer'}).click();
  await qualification.getByLabel('Domaine de comparaison').selectOption(domain.id);
  await qualification.getByLabel('Cours de comparaison').selectOption(course.id);
  const compared=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/qualified-notions')&&r.request().method()==='POST');
  await qualification.getByRole('button',{name:'Rapprocher avec ce cours',exact:true}).click();
  const comparedResponse=await compared;
  const comparison=await comparedResponse.json();
  assert.equal(comparedResponse.status(),200,JSON.stringify(comparison));
  assert.equal(comparison.mode,'mock');
  assert.equal(comparison.notions[0].matches[0].id,notion.id);
  assert.equal(comparison.notions[0].references[0].blockId,'b0001');
  await expect(qualification.getByText('Intitulé identique dans le cours',{exact:true})).toBeVisible();
  await expect(qualification.getByText('Aucun intitulé proche trouvé',{exact:true})).toBeVisible();
  await expect(qualification.getByRole('link',{name:'Etoile',exact:true})).toHaveAttribute('href',notionPath.slice(4)+'/'+notion.id);
  assert.deepEqual(await (await fetch(api+notionPath)).json(),beforeNotions);
  const otherMeaning=await create(notionPath,{name:'Orbite planétaire',definition:'Éclairage scène spectacle théâtre.'},'notion');
  const beforeHomonym=await (await fetch(api+notionPath)).json();
  const homonymResponse=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/qualified-notions')&&r.request().method()==='POST');
  await qualification.getByRole('button',{name:'Rapprocher avec ce cours',exact:true}).click();
  const homonym=await homonymResponse;
  assert.equal(homonym.status(),200);
  const homonymResult=(await homonym.json()).notions.find(row=>row.title==='Orbite planétaire');
  assert.equal(homonymResult.status,'uncertain');
  assert.equal(homonymResult.matches[0].id,otherMeaning.id);
  assert.ok(homonymResult.references.length>0,'homonym warning retains its references');
  await expect(qualification.getByText('Intitulé identique, contexte à vérifier',{exact:true})).toBeVisible();
  await expect(qualification.getByText('Homonyme possible',{exact:false})).toBeVisible();
  assert.deepEqual(await (await fetch(api+notionPath)).json(),beforeHomonym);
  const otherCourse=await create(coursePath,{name:'Histoire synthétique',level:'beginner'},'course');
  const compareCourses=input=>fetch(api+'/api/sources/'+source.id+'/qualified-notions/compare',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),
  });
  const firstScope={domainId:domain.id,courseId:course.id};
  const multi=await compareCourses({courses:[firstScope,{domainId:domain.id,courseId:otherCourse.id}]});
  assert.equal(multi.status,200);
  const scopes=(await multi.json()).results;
  assert.deepEqual(scopes.map(scope=>scope.courseId),[course.id,otherCourse.id]);
  assert.equal(scopes[0].notions.find(row=>row.title==='Orbite planétaire').status,'uncertain');
  assert.ok(scopes[1].notions.every(row=>row.status==='unqualified'&&!row.matches.length));
  assert.equal((await compareCourses({courses:[firstScope,firstScope]})).status,400);
  assert.deepEqual(await (await fetch(api+notionPath)).json(),beforeHomonym);
  await qualification.getByRole('button',{name:'Comparer avec un autre cours'}).click();
  const alternatives=qualification.getByRole('region',{name:'Comparer deux cours'});
  await alternatives.getByLabel('Domaine du second cours').selectOption(domain.id);
  const scopeSelect=alternatives.getByLabel('Second cours à comparer');
  await expect(scopeSelect.locator('option[value="'+course.id+'"]')).toHaveCount(0);
  await scopeSelect.selectOption(otherCourse.id);
  await alternatives.getByRole('button',{name:'Comparer ces deux cours'}).click();
  await expect(alternatives.getByRole('status')).toHaveText('Deux cours comparés. Aucun contenu modifié.');
  await expect(alternatives.getByRole('heading',{name:course.name,exact:true})).toBeVisible();
  await expect(alternatives.getByRole('heading',{name:otherCourse.name,exact:true})).toBeVisible();
  await expect(alternatives.getByRole('link',{name:'Orbite planétaire',exact:true})).toHaveAttribute('href',notionPath.slice(4)+'/'+otherMeaning.id);
  await expect(alternatives.getByText('Aucune notion existante à comparer',{exact:false}).first()).toBeVisible();
  assert.deepEqual(await (await fetch(api+notionPath)).json(),beforeHomonym);
  console.log('Chrome E2-US05 : rapprochement S3 simulé et références vérifiées ; le cours est resté intact.');


  const lateSummaryRequest=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/summary')&&request.method()==='POST');
  await summary.getByRole('button',{name:(llm?consent('regénérer'):'Regénérer le résumé')}).click();
  await lateSummaryRequest;
  const preparationResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/prepare')&&response.request().method()==='POST');
  await page.getByRole('button',{name:'Relancer la préparation'}).click();
  const preparedAgain=await preparationResponse;
  assert.equal(preparedAgain.status(),200);
  assert.match((await preparedAgain.json()).source.prepared.fullText,/Nouvelle préparation S1 2\./);
  await expect(summary.getByRole('button',{name:consent('générer le résumé')})).toBeVisible();
  await expect(concepts.getByRole('button',{name:consent('détecter les notions candidates')})).toBeVisible();
  await expect(summary.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toHaveCount(0);
  await expect(concepts.getByRole('heading',{name:'Étoile',exact:true})).toHaveCount(0);
  await page.waitForTimeout(500);
  const cleared=await (await fetch(api+'/api/sources/'+source.id+'/summary')).json();
  assert.equal(cleared.summary,null,'The late response from the previous S1 preparation must not repopulate its cache');

  const sourceChangeRequest=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/summary')&&request.method()==='POST');
  await summary.getByRole('button',{name:consent('générer le résumé')}).click();
  await sourceChangeRequest;
  await page.evaluate(()=>{window.__knowledgeSpaTest='same-document';});
  // E16-US19: a document reads full width; the other documents are one step back.
  await page.getByRole('link',{name:'Importer ou choisir un document'}).click();
  await page.getByRole('link',{name:/Autre source S2 synthétique/}).click();
  assert.equal(new URL(page.url()).pathname,'/sources/'+otherSource.id);
  assert.equal(await page.evaluate(()=>window.__knowledgeSpaTest),'same-document');
  await expect(page.getByRole('heading',{name:'Autre source S2 synthétique',exact:true})).toBeVisible();
  await expect.poll(async()=>{
    const state=await (await fetch(api+'/api/sources/'+source.id+'/summary')).json();
    return state.summary?.text??null;
  }).toBe('Une étoile produit de la lumière et structure un système planétaire.');
  await expect(page.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toHaveCount(0);

  await page.getByRole('link',{name:'Importer ou choisir un document'}).click();
  await page.getByRole('link',{name:/^Source S2 synthétique/}).click();
  assert.equal(new URL(page.url()).pathname,'/sources/'+source.id);
  assert.equal(await page.evaluate(()=>window.__knowledgeSpaTest),'same-document');
  await expect(summary.getByText('Une étoile produit de la lumière et structure un système planétaire.',{exact:true})).toBeVisible();
  await expect(concepts.getByRole('heading',{name:'Étoile',exact:true})).toHaveCount(0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(await (await fetch(api+'/api/sources/'+source.id+'/original')).text(),text);
  assert.deepEqual(reactNaNWarnings,[],'clearing numeric controls must not pass NaN to React');
  console.log('S2 '+(llm?'LLM fictif':'mock')+' : consentement explicite, provenance, retry, invalidation S1 et réponses tardives isolées entre sources.');
}finally{await context.close();await browser.close();}
