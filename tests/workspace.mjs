/* E13-US01–US05: run against disposable Knowledge data with loopback API and frontend. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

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
const initial=(await request('/workspace')).workspace;
assert.equal(initial.revision,0,'Run only against a fresh disposable workspace.');
assert.equal(initial.createdAt,null);
assert.equal(initial.startingLevel,null);
const suffix=randomUUID().slice(0,8), domainName='Domaine de test '+suffix, workspaceName='Mon espace pilote '+suffix;
const {domain}=await request('/domains','POST',{name:domainName},201);
const {chromium,expect}=await import('@playwright/test');
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources');
  await page.getByRole('link',{name:'Mon espace',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Mon espace',exact:true})).toBeVisible();
  const identity=page.getByRole('region',{name:'Espace de travail'});
  await expect(identity.getByLabel('Nom de l’espace')).toHaveValue('Mon espace');
  await expect(page.getByRole('combobox',{name:'Niveau de départ'})).toHaveValue('');
  await expect(page.getByRole('combobox',{name:'Langue d’apprentissage'})).toHaveValue('fr');
  await identity.getByLabel('Nom de l’espace').fill('   ');
  await expect(identity.getByRole('button',{name:'Créer mon espace personnel'})).toBeDisabled();
  await identity.getByLabel('Nom de l’espace').fill(workspaceName);
  await page.getByRole('combobox',{name:'Niveau de départ'}).selectOption('intermediate');
  await page.getByRole('checkbox',{name:'Préparer un examen'}).check();
  await page.getByRole('checkbox',{name:domainName}).check();
  await identity.getByRole('button',{name:'Créer mon espace personnel'}).click();
  await expect(identity.getByRole('status')).toHaveText('Enregistré.');
  await expect(page.getByRole('region',{name:'Prochains pas'}).getByText(/ressources du programme/)).toBeVisible();

  await page.getByRole('checkbox',{name:'Texte et lecture'}).check();
  await page.getByRole('combobox',{name:'Rythme'}).selectOption('regular');
  await page.getByRole('combobox',{name:'Langue d’apprentissage'}).selectOption('en');
  await page.getByRole('combobox',{name:'Niveau de détail'}).selectOption('detailed');
  await page.getByRole('combobox',{name:'Préférence de retour'}).selectOption('on_request');
  await expect(identity.getByRole('status')).toHaveText('Enregistré.');
  await page.getByRole('button',{name:'Terminer la configuration'}).click();
  await expect(page.getByText('Configuration terminée',{exact:true})).toBeVisible();
  let current=(await request('/workspace')).workspace;
  assert.equal(current.name,workspaceName);
  assert.deepEqual(current.initialDomainIds,[domain.id]);
  assert.deepEqual(current.formats,['text']);
  assert.equal(current.language,'en');assert.equal(current.detail,'detailed');assert.equal(current.feedback,'on_request');
  assert.equal(current.pace,'regular');assert.equal(current.startingLevel,'intermediate');
  assert.equal(current.onboardingCompleted,true);

  await page.reload();
  await expect(page.getByRole('combobox',{name:'Langue d’apprentissage'})).toHaveValue('en');
  await page.getByRole('button',{name:'Revoir mes choix de départ'}).click();
  await expect(page.getByRole('checkbox',{name:domainName})).toBeChecked();
  await request('/workspace','PATCH',{expectedRevision:current.revision,detail:'concise'});
  await page.getByRole('checkbox',{name:'Réaliser un projet'}).check();
  await expect(identity.getByRole('status')).toContainText('Conflit');
  await expect(page.getByRole('checkbox',{name:'Réaliser un projet'})).toBeChecked();
  await identity.getByRole('button',{name:'Voir la version enregistrée'}).click();
  await identity.getByRole('button',{name:'Réappliquer mes choix'}).click();
  await expect(identity.getByRole('status')).toHaveText('Enregistré.');
  current=(await request('/workspace')).workspace;
  assert(current.goals.includes('project'));
  assert.equal(current.detail,'concise');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : création locale, préférences et domaines persistés, suggestions, configuration, autosave et fusion des choix sans écrasement.');
}finally{await session.close();await browser.close();}
