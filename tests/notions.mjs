/* E1-US05: run against disposable Knowledge data, with loopback API and frontend.
 * KNOWLEDGE_ACCEPTANCE_API_ONLY=1 skips the browser; CHROMIUM_PATH is optional.
 */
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
const suffix=randomUUID().slice(0,8);
const base='/api/domains';
async function json(path,want,method='GET',body){
  const response=await fetch(api+path,{method,redirect:'error',signal:AbortSignal.timeout(timeout),
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const errorCode=async (path,want,method,body,code)=>assert.equal((await json(path,want,method,body)).error.code,code);
async function setup(kind){
  const {domain}=await json(base,201,'POST',{name:'Notions '+kind+' '+suffix});
  const coursePath=base+'/'+domain.id+'/courses';
  const {course}=await json(coursePath,201,'POST',{name:'Cours écologique',level:'beginner'});
  const structure=coursePath+'/'+course.id+'/structure';
  const node=async (kind,parentId,name)=>(await json(structure,201,'POST',{kind,parentId,name})).node;
  const module=await node('module',course.id,'Milieux');
  const chapter=await node('chapter',module.id,'Biodiversité');
  const section=await node('section',chapter.id,'Espèces');
  const notionsFor=id=>coursePath+'/'+course.id+'/sections/'+id+'/notions';
  return {domain,course,module,chapter,section,notionsFor,structure,node};
}

async function apiChecks(){
  const {notionsFor,section,chapter,node}=await setup('API');
  const path=notionsFor(section.id), name='Réseau trophique';
  assert.deepEqual((await json(path,200)).notions,[]);
  await errorCode(notionsFor(chapter.id),404,'POST',{name},'SECTION_NOT_FOUND');
  await errorCode(path,400,'POST',{name:'   '},'NOTION_NAME_REQUIRED');
  const {notion}=await json(path,201,'POST',{name});
  assert.equal(notion.sectionId,section.id);
  assert.equal(notion.revision,1);
  assert.equal(notion.definition,'');
  assert.deepEqual(notion.blocks,[]);
  assert.deepEqual(notion.sources,[]);
  await errorCode(path,409,'POST',{name:' '+name.toUpperCase().normalize('NFD')+' '},'DUPLICATE_NOTION');
  const distinct=await node('section',chapter.id,'Autre section');
  const sameName=(await json(notionsFor(distinct.id),201,'POST',{name})).notion;
  assert.notEqual(sameName.id,notion.id);
  await errorCode(notionsFor(distinct.id)+'/'+notion.id,404,'GET',undefined,'NOTION_NOT_FOUND');

  const target=path+'/'+notion.id;
  const blocks=[
    {kind:'heading',text:'Chaîne du vivant'},
    {kind:'subheading',text:'Interactions'},
    {kind:'paragraph',text:'Les espèces interagissent.'},
    {kind:'list',items:['Observations','Hypothèses']},
    {kind:'example',text:'Un exemple fictif'},
    {kind:'caution',text:'Ne pas mélanger causalité et association.'},
    {kind:'quote',text:'« Donnée de source synthétique. »'},
  ];
  const sources=[
    {kind:'document',label:'Document de référence synthétique',url:api+'/api/health#page=4',locator:'page 4'},
    {kind:'ai',label:'Origine : contenu généré par IA',locator:'illustration fictive'},
  ];
  const changes={definition:'Dépendances alimentaires',blocks,sources};
  const {notion:written}=await json(target,200,'PATCH',{expectedRevision:notion.revision,...changes});
  assert.equal(written.revision,2);
  assert.deepEqual(written.blocks,blocks);
  assert.deepEqual(written.sources,sources);
  const reverse=blocks.toReversed();
  const {notion:reordered}=await json(target,200,'PATCH',{expectedRevision:written.revision,blocks:reverse});
  assert.equal(reordered.revision,3);
  assert.deepEqual(reordered.blocks,reverse);
  await errorCode(target,409,'PATCH',{expectedRevision:written.revision,definition:'Ne doit jamais être enregistrée'},'STALE_REVISION');
  assert.deepEqual((await json(target,200)).notion,reordered);
  console.log('API notions: name-only, section-local uniqueness, all block types, order/citations, scoped reload and stale revision.');
}

async function browserChecks(){
  const {chromium,expect}=await import('@playwright/test');
  const {domain,course,section,notionsFor,structure}=await setup('Chrome');
  const path=notionsFor(section.id), name='Relations écologiques '+suffix;
  const browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext();
  await session.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
  try{
    await session.route('**/*',route=>{
      try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
      return route.abort();
    });
    const page=await session.newPage();page.setDefaultTimeout(timeout);
    const panel=page.getByRole('region',{name:'Notions de la section « '+section.name+' »'});
    const editor=panel.getByRole('group',{name:'Blocs de lecture'});
    async function openSection(){
      const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:domain.name,exact:true})});
      await card.getByRole('button',{name:'Modifier le domaine'}).click();
      await card.getByRole('heading',{name:course.name,exact:true}).locator('..').getByRole('button',{name:'Ouvrir la structure du cours'}).click();
      await card.getByRole('region',{name:'Structure du cours « '+course.name+' »'}).getByRole('button',{name:'Voir les notions de la section'}).click();
      await expect(panel.getByRole('button',{name:'Nouvelle notion'})).toBeVisible();
    }
    await page.goto(web+'/domains');
    await openSection();
    const before=(await json(structure,200)).nodes;
    await panel.getByRole('button',{name:'Nouvelle notion'}).click();
    const form=panel.getByRole('form',{name:'Créer une notion'});
    await form.getByLabel('Nom de la notion').fill(name);
    await form.getByRole('button',{name:'Créer la notion'}).click();
    await expect(form).toHaveCount(0);
    const findEditor=()=>panel.getByRole('button',{name:'Ouvrir l’éditeur de '+name});
    await findEditor().click();
    await expect(editor).toBeVisible();
    async function addBlock(kind,index,value){
      await editor.getByLabel('Type de bloc').selectOption(kind);
      await editor.getByRole('button',{name:'Ajouter un bloc'}).click();
      await editor.getByLabel(new RegExp('^Bloc '+index+' :')).fill(value);
    }
    await addBlock('heading',1,'Titre pédagogique interne');
    await addBlock('paragraph',2,'Le paragraphe rédigé survit au rechargement.');
    await editor.getByRole('button',{name:'Monter Bloc 2 : Paragraphe'}).click();
    const sourceGroup=panel.getByRole('group',{name:/Sources associées/});
    await sourceGroup.getByRole('button',{name:'Ajouter une source'}).click();
    const firstSource=sourceGroup.getByRole('group',{name:'Source 1'});
    await firstSource.getByLabel('Nom de la source').fill('Appui documentaire fictif');
    await firstSource.getByLabel(/Lien HTTP/).fill(api+'/api/health#page=2');
    await firstSource.getByLabel(/^Repère/).fill('page 2');
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    const {notions}=await json(path,200);
    assert.deepEqual(notions.map(n=>n.name),[name]);
    assert.deepEqual(notions[0].blocks.map(b=>b.kind),['paragraph','heading']);
    assert.equal(notions[0].sources[0].locator,'page 2');
    assert.deepEqual((await json(structure,200)).nodes,before,'Internal content must not modify the main tree');

    await page.reload();
    await openSection();
    await expect(panel.getByRole('list',{name:'Liste des notions'}).getByRole('listitem')).toHaveCount(1);
    await expect(panel.getByText('Titre pédagogique interne',{exact:true})).toHaveCount(0);
    await findEditor().click();
    await expect(editor.getByLabel(/^Bloc 1 : Paragraphe/)).toHaveValue('Le paragraphe rédigé survit au rechargement.');
    await expect(editor.getByLabel(/^Bloc 2 : Titre/)).toHaveValue('Titre pédagogique interne');
    await panel.getByText('Aperçu des blocs et des sources',{exact:true}).click();
    await expect(panel.getByRole('link',{name:'Appui documentaire fictif'})).toHaveAttribute('href',api+'/api/health#page=2');
    const notionId=notions[0].id,detail=path+'/'+notionId;
    const writes=[];
    page.on('request',req=>{if(new URL(req.url()).pathname===detail&&req.method()==='PATCH')writes.push(req.postDataJSON());});
    const waiting=page.waitForRequest(req=>new URL(req.url()).pathname===detail&&req.method()==='PATCH',{timeout});
    void waiting.catch(()=>{});
    let cancel;
    const gate=new Promise(resolve=>{cancel=resolve;});
    await page.route('**'+detail,route=>route.request().method()==='PATCH'?gate.then(()=>route.abort().catch(()=>{})):route.continue(),{times:1});
    const newBlock=editor.getByLabel(/^Bloc 1 : Paragraphe/);
    try{
      await newBlock.fill('Brouillon interrompu pendant la navigation.');
      await waiting;
      await page.goto(web+'/');
    }finally{cancel();}
    await page.goto(web+'/domains');
    await openSection();await findEditor().click();
    await expect(panel.getByText('Brouillon récupéré, non enregistré.',{exact:true})).toBeVisible();
    await expect(newBlock).toHaveValue('Brouillon interrompu pendant la navigation.');
    assert.equal(writes.length,1,'Recovery never retries an interrupted PATCH');
    assert.deepEqual((await json(detail,200)).notion.blocks,notions[0].blocks);
    await panel.getByRole('button',{name:'Reprendre l’enregistrement',exact:true}).click();
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    const {notion:baseline}=await json(detail,200);
    assert.equal(baseline.blocks[0].text,'Brouillon interrompu pendant la navigation.');

    const remoteBlocks=[{kind:'paragraph',text:'Texte écrit dans l’autre onglet.'},baseline.blocks[1]];
    const {notion:concurrent}=await json(detail,200,'PATCH',{expectedRevision:baseline.revision,blocks:remoteBlocks});
    await newBlock.fill('Brouillon local en conflit.');
    await expect(panel.getByText('Conflit : modifications non enregistrées.',{exact:true})).toBeVisible();
    const beforeReload=writes.length;
    await page.reload();await openSection();await findEditor().click();
    await expect(panel.getByText('Conflit : modifications non enregistrées.',{exact:true})).toBeVisible();
    await expect(newBlock).toHaveValue('Brouillon local en conflit.');
    await expect(panel.getByText(/Modifiés des deux côtés : blocs de lecture/)).toBeVisible();
    await expect(panel.getByRole('button',{name:'Réappliquer mes modifications',exact:true})).toBeDisabled();
    assert.equal(writes.length,beforeReload,'The conflict draft is not replayed after reload');
    assert.deepEqual((await json(detail,200)).notion,concurrent);
    await panel.getByRole('button',{name:'Garder la version enregistrée',exact:true}).click();
    await expect(newBlock).toHaveValue(remoteBlocks[0].text);
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    await page.reload();await openSection();await findEditor().click();
    await expect(newBlock).toHaveValue(remoteBlocks[0].text);
    await expect(panel.getByText('Brouillon récupéré, non enregistré.',{exact:true})).toHaveCount(0);
    assert.equal(writes.length,beforeReload,'Keeping the remote version does not write');
    const urlInput=sourceGroup.getByRole('group',{name:'Source 1'}).getByLabel(/Lien HTTP/);
    const definition=panel.getByLabel('Définition courte',{exact:true});
    const unsavedDefinition='Une définition corrigée mais retenue par le brouillon invalide.';
    const savedState=(await json(detail,200)).notion;
    await urlInput.fill('file:///synthetic-invalid');
    await definition.fill(unsavedDefinition);
    await expect(panel.getByText(/aucune nouvelle modification de cette notion n’est enregistrée, même dans les autres champs/)).toBeVisible();
    await expect(panel.getByText(/Saisis une URL HTTP ou HTTPS valide/)).toBeVisible();
    // Go beyond the autosave delay to rule out either a whole-form or partial write.
    await page.waitForTimeout(650);
    assert.equal(writes.length,beforeReload);
    assert.deepEqual((await json(detail,200)).notion,savedState);

    let faultInjected=false;
    const rejected=page.waitForResponse(item=>new URL(item.url()).pathname===detail&&item.status()===503,{timeout});
    void rejected.catch(()=>{});
    await page.route('**'+detail,route=>{
      if(route.request().method()!=='PATCH'||faultInjected)return route.continue();
      faultInjected=true;
      return route.fulfill({status:503,json:{error:{code:'SYNTHETIC_UNAVAILABLE',message:'Erreur temporaire de test.'}}});
    });
    await urlInput.fill(api+'/api/health#page=5');
    await rejected;
    await expect(panel.getByText('Non enregistré.',{exact:true})).toBeVisible();
    await expect(definition).toHaveValue(unsavedDefinition);
    assert.deepEqual((await json(detail,200)).notion,savedState);
    const failedPayload=writes.at(-1);
    await panel.getByRole('button',{name:'Réessayer l’enregistrement',exact:true}).click();
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    assert.deepEqual(writes.at(-1),failedPayload,'Explicit retry uses the same unsaved draft and revision');
    const {notion:retried}=await json(detail,200);
    assert.equal(retried.definition,unsavedDefinition);
    assert.equal(retried.sources[0].url,api+'/api/health#page=5');

    const existingName='Nom déjà utilisé '+suffix;
    await json(path,201,'POST',{name:existingName});
    const nameField=panel.getByLabel('Nom de la notion',{exact:true});
    await nameField.fill(existingName);
    await expect(nameField).toHaveAttribute('aria-invalid','true');
    await expect(panel.getByText(/Une notion porte déjà ce nom dans cette section/)).toBeVisible();
    assert.equal((await json(detail,200)).notion.name,name);
    await nameField.fill(name+' renommée');
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    assert.equal((await json(detail,200)).notion.name,name+' renommée');
    await panel.getByText('Cas pratique de la notion',{exact:true}).click();
    await panel.getByRole('button',{name:'Préparer un cas pratique'}).click();
    const practical=panel.getByRole('group',{name:'Cas pratique',exact:true});
    const exercise={
      context:'Dans un aquarium, deux populations changent simultanément.',
      instruction:'Propose une démarche pour tester l’hypothèse.',
      criteria:['Formuler une hypothèse','Décrire une comparaison'],
      referenceAnswer:'Comparer deux aquariums en ne faisant varier qu’un facteur.',
    };
    await practical.getByLabel('Contexte du cas').fill(exercise.context);
    await practical.getByLabel('Consigne du cas').fill(exercise.instruction);
    await practical.getByLabel('Critères (un par ligne)').fill(exercise.criteria.join('\n'));
    await practical.getByLabel('Corrigé de référence').fill(exercise.referenceAnswer);
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    assert.deepEqual((await json(detail,200)).notion.practicalCase,exercise);
    await page.reload();await openSection();
    await panel.getByRole('button',{name:'Ouvrir l’éditeur de '+name+' renommée'}).click();
    await expect(practical.getByLabel('Corrigé de référence')).toHaveValue(exercise.referenceAnswer);
    await practical.getByRole('button',{name:'Retirer le cas pratique'}).click();
    await expect(panel.getByText('Enregistré.',{exact:true})).toBeVisible();
    assert.equal((await json(detail,200)).notion.practicalCase,null);
    console.log('Chrome notions: recovery and conflict protection; invalid draft blocks all autosave, explicit retry succeeds and duplicate rename is explained inline.');
  }finally{await session.close();await browser.close();}
}
await apiChecks();
if(process.env.KNOWLEDGE_ACCEPTANCE_API_ONLY!=='1')await browserChecks();
