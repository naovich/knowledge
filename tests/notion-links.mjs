/* E1-US14/15/16: exercise direct notion relations on disposable Knowledge data. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const apiOrigin=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=apiOrigin+'/api', timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const suffix=randomUUID().slice(0,8);
async function req(path,data,method='POST',status=201){
 const response=await fetch(api+path,{method,redirect:'error',signal:AbortSignal.timeout(timeout),headers:{'content-type':'application/json'},...(data!==undefined?{body:JSON.stringify(data)}:{})});
 const body=await response.json();assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(body));return body;
}
async function seed(domainName,courseName,sectionName,notionName){
 const {domain}=await req('/domains',{name:domainName+' '+suffix});const domainPath='/domains/'+domain.id;
 const {course}=await req(domainPath+'/courses',{name:courseName,level:'beginner'});
 const prefix=domainPath+'/courses/'+course.id, structure=prefix+'/structure';
 const {node:module}=await req(structure,{kind:'module',parentId:course.id,name:'Module 1'});
 const {node:chapter}=await req(structure,{kind:'chapter',parentId:module.id,name:'Chapitre 1'});
 const {node:section}=await req(structure,{kind:'section',parentId:chapter.id,name:sectionName});
 const path=prefix+'/sections/'+section.id+'/notions';
 const {notion}=await req(path,{name:notionName});return {domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id,url:path+'/'+notion.id};
}
const ids=({domainId,courseId,sectionId,notionId})=>({domainId,courseId,sectionId,notionId});
async function browserChecks(){
 const A=await seed('Atmosphère','Climat','Mesures','Température');
 const homonym='Boucle '+suffix;
 const B=await seed('Écologie','Biodiversité','Relations',homonym);
 const C=await seed('Mathématiques','Algèbre','Graphes',homonym);
 const {chromium,expect}=await import('@playwright/test');
 const browser=await chromium.launch({headless:true,
   ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const session=await browser.newContext({viewport:{width:390,height:844}});
 await session.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
 await session.route('**/*',route=>{
   try{if([apiOrigin,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
   return route.abort();
 });
 try {
  const page=await session.newPage();
  page.setDefaultTimeout(timeout);
  await page.goto(web+A.url);
  await expect(page.getByRole('heading',{name:'Température'})).toBeVisible();
  await page.getByRole('button',{name:'Voir le détail'}).click();
  const mastery=page.getByRole('region',{name:'Maîtrise'});
  await expect(mastery.getByText(/aucun score tant qu’aucune réponse ne compte/u)).toBeVisible();
  await expect(mastery.getByText('Débutant',{exact:true})).toBeVisible();
  const evidence=page.getByRole('region',{name:'Tes rappels avec les cartes'});
  await expect(evidence.getByText('Aucune carte révisée pour cette notion.',{exact:true})).toBeVisible();

  // E16-US16: relations live in the « Liens » tab of the notion page.
  await page.getByRole('tab',{name:'Liens'}).click();
  const relation=page.getByRole('region',{name:'Relations directes'});
  await expect(relation.getByText('Aucune relation directe pour cette notion.')).toBeVisible();
  await relation.getByText('Prérequis de la notion',{exact:true}).click();
  const prerequisites=relation.getByRole('region',{name:'À apprendre avant cette notion'});
  await expect(prerequisites.getByText('Aucun prérequis déclaré pour cette notion.')).toBeVisible();

  await relation.getByRole('button',{name:'Ajouter un lien'}).click();
  await relation.getByRole('searchbox',{name:'Rechercher une notion'}).fill(homonym);
  const select=relation.getByRole('combobox',{name:'Notion à relier'});
  await expect(select.locator('option')).toHaveCount(3);
  assert.match((await select.locator('option').allTextContents()).join(' '),/Écologie.*Mathématiques|Mathématiques.*Écologie/s);
  await select.selectOption(B.notionId);
  await relation.getByLabel('Type et sens de la relation').selectOption('prerequisite');
  await relation.getByLabel('Note du lien (facultative)').fill('Note du lien initiale');
  await relation.getByRole('button',{name:'Créer le lien'}).click();
  await expect(relation.getByRole('link',{name:'Ouvrir '+homonym})).toBeVisible();
  await expect(relation.getByRole('list',{name:'Notions directement liées'}).getByText(/Écologie .* → Biodiversité → Module 1 → Chapitre 1 → Relations/)).toBeVisible();
  const row=relation.getByRole('listitem').filter({has:page.getByRole('link',{name:'Ouvrir '+homonym})});
  const first=(await req(A.url+'/links',undefined,'GET',200)).links[0];
  assert.equal(first.relation,'prerequisite');
  await expect(row.getByText('Prérequis · Cette notion demande d’abord la notion liée.')).toBeVisible();
  await expect(prerequisites.getByRole('link',{name:'Ouvrir le prérequis : '+homonym,exact:true})).toHaveAttribute('href',B.url);
  await expect(prerequisites.getByText('Pourquoi : Note du lien initiale',{exact:true})).toBeVisible();
  await prerequisites.getByText('Où tu en es',{exact:true}).click();
  await prerequisites.getByRole('button',{name:'Voir le détail'}).click();
  await expect(prerequisites.getByText(/aucun score tant qu’aucune réponse ne compte/u)).toBeVisible();

  const typeFilter=relation.getByLabel('Filtrer les relations par type');
  await typeFilter.selectOption('Contradiction');
  await expect(relation.getByText('Aucune relation de ce type.')).toBeVisible();
  await expect(row).toBeHidden();
  await typeFilter.selectOption('Prérequis');
  await expect(row).toBeVisible();
  await typeFilter.selectOption('');
  await row.getByRole('textbox',{name:'Note du lien avec '+homonym}).fill('Nouvelle note');
  await expect(row.getByRole('status')).toHaveText('Note enregistrée.');
  const reverse=(await req(B.url+'/links',undefined,'GET',200)).links[0];
  assert.equal(first.id,reverse.id);assert.equal(reverse.note,'Nouvelle note');
  assert.equal(reverse.relation,'prerequisite_for');
  await req(A.url+'/links/'+first.id,{expectedRevision:reverse.revision,note:'Note externe',relation:'depends_on'},'PATCH',200);
  await row.getByRole('textbox',{name:'Note du lien avec '+homonym}).fill('Note locale');
  await expect(row.getByRole('status')).toHaveText('Conflit : note non enregistrée.');
  await row.getByRole('button',{name:'Voir la note enregistrée'}).click();
  await expect(row.getByText('Note enregistrée : Note externe')).toBeVisible();
  await row.getByRole('button',{name:'Réappliquer ma note'}).click();
  await expect(row.getByRole('status')).toHaveText('Note enregistrée.');
  await expect(prerequisites.getByText('Aucun prérequis déclaré pour cette notion.')).toBeVisible();
  await row.getByRole('link',{name:'Ouvrir '+homonym}).click();
  await expect(page.getByRole('heading',{name:homonym,exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Liens'}).click();
  await expect(relation.getByRole('link',{name:'Ouvrir Température'})).toBeVisible();
  await expect(relation.getByText('Dépendance · La notion liée dépend de cette notion.')).toBeVisible();
  await relation.getByText('Prérequis de la notion',{exact:true}).click();
  await expect(prerequisites.getByText('Aucun prérequis déclaré pour cette notion.')).toBeVisible();

  await relation.getByLabel('Type et sens du lien avec Température').selectOption('contradicts');
  await expect(relation.getByText('Type de relation enregistré.')).toBeVisible();
  assert.equal((await req(A.url+'/links',undefined,'GET',200)).links[0].relation,'contradicts');
  let map=relation.getByRole('region',{name:'Cartographie relationnelle'});
  await map.getByRole('button',{name:'Ouvrir la cartographie',exact:true}).click();
  await expect(map.locator('line')).toHaveCount(1);
  await relation.getByRole('button',{name:'Supprimer le lien avec Température'}).click();
  await relation.getByRole('button',{name:'Annuler la suppression'}).click();
  await expect(relation.getByRole('link',{name:'Ouvrir Température'})).toBeVisible();
  await relation.getByRole('button',{name:'Supprimer le lien avec Température'}).click();
  await relation.getByRole('button',{name:'Confirmer la suppression'}).click();
  await expect(relation.getByText('Aucune relation directe pour cette notion.')).toBeVisible();
  assert.equal((await req(A.url+'/links',undefined,'GET',200)).links.length,0);
  assert.equal((await req(A.url,undefined,'GET',200)).notion.name,'Température');
  assert.equal((await req(B.url,undefined,'GET',200)).notion.name,homonym);
  await expect(map.getByText('Aucun lien à représenter pour cette notion.',{exact:true})).toBeVisible();
  await req(A.url+'/links',{target:ids(B),relation:'prerequisite'});
  await req(A.url+'/links',{target:ids(C),relation:'based_on',note:'Justification du lien dans le graphe.'});
  await page.goto(web+A.url+'?tab=liens');
  map=page.getByRole('region',{name:'Cartographie relationnelle'});
  await map.getByRole('button',{name:'Ouvrir la cartographie',exact:true}).click();
  await expect(map.locator('line')).toHaveCount(2);
  const choice=map.getByRole('button',{name:/Boucle .*Mathématiques/});
  await choice.focus();
  await page.keyboard.press('Enter');
  await expect(choice).toHaveAttribute('aria-pressed','true');
  await expect(map.locator('line.is-active')).toHaveCount(1);
  await expect(map.locator('line.is-active[data-relation="source"]')).toHaveCount(1);
  await expect(map.getByRole('status').getByText(/Source : Cette notion s’appuie sur la notion liée/)).toBeVisible();
  await expect(map.getByText('Pourquoi ce lien : Justification du lien dans le graphe.',{exact:true})).toBeVisible();
  await relation.getByLabel('Filtrer les relations par type').selectOption('Source');
  await expect(map.locator('line')).toHaveCount(1);
  await expect(map.locator('line[data-relation="source"]')).toHaveCount(1);

  await expect(map.getByRole('link',{name:'Ouvrir la notion sélectionnée'})).toHaveAttribute('href',C.url);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await map.getByRole('link',{name:'Ouvrir la notion sélectionnée'}).click();
  await expect(page).toHaveURL(web+C.url);
  console.log('Chrome E1-US17 : carte de liens directs, homonymes, clavier, ouverture exacte et suppression répercutée.');

  console.log('Chrome 390px et API réelle : choix homonymes inter-domaines, lien aller-retour, autosave, conflit/réapplication, navigation, annulation et suppression sans perdre les notions.');
 }finally{await session.close();await browser.close();}
}


async function apiChecks(){
 const A=await seed('Climat API','Cours inter-domaines','Section A','Variation');
 const B=await seed('Physique API','Cours inter-domaines','Section B','Variation');
 const from=A.url+'/links', to=B.url+'/links';
 await req(from,{target:ids(A)},'POST',400);
 const added=(await req(from,{target:ids(B)})).link;
 assert.equal(added.note,'');
 assert.equal((await req(to,undefined,'GET',200)).links[0].id,added.id);
 await req(to,{target:ids(A)},'POST',409);
 const changed=(await req(from+'/'+added.id,{expectedRevision:added.revision,note:'À relire'},'PATCH',200)).link;
 const cleared=(await req(to+'/'+added.id,{expectedRevision:changed.revision,note:''},'PATCH',200)).link;
 assert.equal(cleared.note,'');
 await req(from+'/'+added.id,{expectedRevision:cleared.revision},'DELETE',200);
 assert.equal((await req(to,undefined,'GET',200)).links.length,0);
 assert.equal((await req(B.url,undefined,'GET',200)).notion.name,'Variation');
 console.log('API : pas de lien réflexif ni doublon, note facultative et effaçable, suppression réciproque.');
}
await apiChecks();
if(process.env.KNOWLEDGE_ACCEPTANCE_API_ONLY!=='1')await browserChecks();
