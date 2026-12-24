/* E1-US04 acceptance: disposable loopback Knowledge instance only.
 * Defaults web :5173/api :4320; supports KNOWLEDGE_ORIGIN,
 * KNOWLEDGE_API_ORIGIN, KNOWLEDGE_ACCEPTANCE_API_ONLY and CHROMIUM_PATH.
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
const nameSuffix=randomUUID().slice(0,8);
const base='/api/domains';
async function json(path,want,method='GET',body){
  const response=await fetch(api+path,{method,redirect:'error',signal:AbortSignal.timeout(timeout),
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const courseRoot=domainId=>base+'/'+domainId+'/courses';
const endpoint=(domainId,courseId)=>courseRoot(domainId)+'/'+courseId+'/structure';
const createDomain=async name=>(await json(base,201,'POST',{name})).domain;
const createCourse=async (domain,name)=>(await json(courseRoot(domain.id),201,'POST',{name,level:'beginner'})).course;
const load=async path=>(await json(path,200)).nodes;
const makeNode=async (path,kind,parentId,name,details={})=>(await json(path,201,'POST',{kind,parentId,name,...details})).node;
const errorCode=async (path,want,method,body,code)=>assert.equal((await json(path,want,method,body)).error.code,code);

async function apiChecks(){
  const domain=await createDomain('Géologie API '+nameSuffix);
  const a=await createCourse(domain,'Géologie synthétique A');
  const b=await createCourse(domain,'Géologie synthétique B');
  const path=endpoint(domain.id,a.id),other=endpoint(domain.id,b.id);
  assert.deepEqual(await load(path),[]);
  await errorCode(path,400,'POST',{parentId:a.id,kind:'chapter',name:'Chapitre sans module'},'INVALID_STRUCTURE_PARENT');
  await errorCode(path,400,'POST',{parentId:a.id,kind:'notion',name:'Hors périmètre'},'INVALID_STRUCTURE_FIELDS');
  await errorCode(path,400,'POST',{parentId:a.id,kind:'module',name:'  '},'STRUCTURE_NAME_REQUIRED');
  const foreign=await makeNode(other,'module',b.id,'Hors cours');
  await errorCode(path,400,'POST',{parentId:foreign.id,kind:'chapter',name:'Mauvais cours'},'INVALID_STRUCTURE_PARENT');
  const empty=await makeNode(path,'module',a.id,'Module vide');
  const module=await makeNode(path,'module',a.id,'Module actif',{goal:'Comprendre les roches'});
  assert.deepEqual((await load(path)).map(n=>n.id),[empty.id,module.id],'Empty and partial modules are valid');
  await errorCode(path,400,'POST',{parentId:module.id,kind:'section',name:'Saut de niveau'},'INVALID_STRUCTURE_PARENT');
  const chapter=await makeNode(path,'chapter',module.id,'Le volcanisme');
  assert.deepEqual((await load(path)).map(n=>n.id),[empty.id,module.id,chapter.id],'A chapter can remain empty');
  await errorCode(path,400,'POST',{parentId:chapter.id,kind:'section',name:'Section avec objectif',goal:'Non applicable'},'INVALID_STRUCTURE_FIELDS');
  const first=await makeNode(path,'section',chapter.id,'Étude',{description:'Cas A'});
  const second=await makeNode(path,'section',chapter.id,'Étude',{description:'Cas B'});
  assert.notEqual(first.id,second.id);
  const reordered=(await json(path+'/order',200,'PATCH',{
    parentId:chapter.id,expectedOrder:[first.id,second.id],order:[second.id,first.id],
  })).nodes;
  assert.deepEqual(reordered.map(n=>n.id),[empty.id,module.id,chapter.id,second.id,first.id]);
  assert.deepEqual(reordered.slice(-2).map(n=>[n.parentId,n.position,n.description]),
    [[chapter.id,0,'Cas B'],[chapter.id,1,'Cas A']]);
  await errorCode(path+'/order',409,'PATCH',{
    parentId:chapter.id,expectedOrder:[first.id,second.id],order:[second.id,first.id],
  },'STALE_ORDER');
  assert.deepEqual(await load(path),reordered);
  const foreignDomain=await createDomain('Autre domaine API '+nameSuffix);
  await errorCode(endpoint(foreignDomain.id,a.id),404,'GET',undefined,'COURSE_NOT_FOUND');
  const notePath=path.replace(/\/structure$/,'')+'/sections/'+first.id+'/learning-note';
  const emptyNote=(await json(notePath,200)).note;
  assert.equal(emptyNote.revision,0);
  assert.equal(emptyNote.text,'');
  const text='  Première ligne.\nDeuxième ligne.  ';
  const concurrent=await Promise.all(['Autre écriture',text].map(value=>fetch(api+notePath,{method:'PATCH',
    headers:{'content-type':'application/json'},body:JSON.stringify({text:value,expectedRevision:0}),
  }).then(response=>response.status)));
  assert.deepEqual(concurrent.toSorted(),[200,409]);
  const saved=(await json(notePath,200)).note;
  assert.equal(saved.revision,1);
  assert(['Autre écriture',text].includes(saved.text));
  assert.equal((await json(notePath,200,'PATCH',{text,expectedRevision:1})).note.text,text);
  await errorCode(notePath,400,'PATCH',{text:'x'.repeat(20_001),expectedRevision:1},'INVALID_LEARNING_NOTE');
  await errorCode(notePath.replace(a.id,b.id),404,'GET',undefined,'SECTION_NOT_FOUND');
  assert.deepEqual(await load(path),reordered,'A personal note does not edit the canonical course structure.');
  console.log('API E4-US08 : notes scoped to content, line breaks preserved, one concurrent save succeeds, no content edits.');
  const freshModule=await makeNode(path,'module',a.id,'Destination nouvelle');
  const freshChapter=await makeNode(path,'chapter',freshModule.id,'Chapitre destination');
  await makeNode(path,'section',freshChapter.id,first.name);
  const scope=courseRoot(domain.id)+'/'+a.id;
  const originalScope=scope+'/sections/'+first.id+'/notions';
  const original=(await json(originalScope,201,'POST',{name:'Notion avec preuve'})).notion;
  const evidence={kind:'book',label:'Livre fictif',locator:'p. 7'};
  const withEvidence=(await json(originalScope+'/'+original.id,200,'PATCH',{expectedRevision:original.revision,sources:[evidence]})).notion;
  const otherNotion=(await json(scope+'/sections/'+second.id+'/notions',201,'POST',{name:'Autre notion'})).notion;
  const relation=(await json(originalScope+'/'+original.id+'/links',201,'POST',{
    target:{domainId:domain.id,courseId:a.id,sectionId:second.id,notionId:otherNotion.id},relation:'prerequisite',
  })).link;
  const {tag}=await json('/api/tags',201,'POST',{label:'Tag déplacement '+nameSuffix,scope:{kind:'global'}});
  const tags='/api/tag-associations/section/'+first.id;
  const query='?domainId='+domain.id+'&courseId='+a.id;
  await json(tags+'/'+tag.id+query,200,'PUT');
  const initial=await json(path,200);
  const command={nodeId:first.id,destinationId:freshChapter.id,expectedStructureRevision:initial.structureRevision,confirm:true};
  await errorCode(path+'/move',400,'POST',{...command,destinationId:foreign.id},'INVALID_STRUCTURE_PARENT');
  await errorCode(path+'/move',400,'POST',{...command,confirm:false},'INVALID_STRUCTURE_FIELDS');
  await errorCode(path+'/move',409,'POST',command,'STRUCTURE_MOVE_DUPLICATE');
  await errorCode(path+'/move',409,'POST',{...command,expectedStructureRevision:initial.structureRevision-1},'STRUCTURE_MOVE_CHANGED');
  assert.deepEqual(await json(path,200),initial);
  const moved=await json(path+'/move',200,'POST',{...command,name:'Étude déplacée'});
  assert.equal(moved.node.parentId,freshChapter.id);
  assert.equal(moved.node.id,first.id);
  assert.equal(moved.node.description,first.description);
  assert.deepEqual((await json(originalScope+'/'+original.id,200)).notion,withEvidence);
  assert.equal((await json(originalScope+'/'+original.id+'/links',200)).links[0].id,relation.id);
  assert.equal((await json(tags+query,200)).tags[0].id,tag.id);
  assert.deepEqual((await load(path)).filter(n=>n.parentId===chapter.id).map(n=>n.position),[0]);
  const chapterMove=await json(path+'/move',200,'POST',{nodeId:freshChapter.id,destinationId:module.id,
    expectedStructureRevision:moved.structureRevision,confirm:true});
  assert.equal(chapterMove.node.parentId,module.id);
  assert.equal(chapterMove.nodes.find(n=>n.id===first.id).parentId,freshChapter.id);
  assert.deepEqual((await json(originalScope+'/'+original.id,200)).notion.sources,[evidence]);
  console.log('API E1-US07 : déplacements internes, double confirmation refusée quand obsolète, homonyme confirmé avec nom distinct et conservation des preuves.');
  console.log('API structure: strict hierarchy, cross-course/domain isolation, partial tree, distinct duplicates, persisted order, stale refusal.');
}

/** Moving, editing and deleting an element of the plan sit behind its « … » button. */
async function openActions(row){
  const actions=row.getByRole('button',{name:/^Actions : /}).first();
  if(await actions.getAttribute('aria-expanded')==='false')await actions.click();
}

async function browserChecks(){
  const {chromium,expect}=await import('@playwright/test');
  const domain=await createDomain('Astronomie navigateur '+nameSuffix);
  const course=await createCourse(domain,'Cours synthétique '+nameSuffix);
  const otherCourse=await createCourse(domain,'Cours de comparaison '+nameSuffix);
  const path=endpoint(domain.id,course.id);
  const browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext();
  await session.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
  try{
    await session.route('**/*',route=>{
      try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* block */}
      return route.abort();
    });
    const page=await session.newPage();
    page.setDefaultTimeout(timeout);
    function panel(){return page.getByRole('region',{name:'Structure du cours « '+course.name+' »'});}
    async function openStructure(){
      // E16-US13: the outline is the default tab of the course workshop, opened from the domain grid.
      if(new URL(page.url()).searchParams.get('courseId')!==course.id)
        await page.getByRole('link',{name:'Ouvrir l’atelier du cours '+course.name,exact:true}).click();
      await page.getByRole('tab',{name:'Plan'}).click();
      await expect(panel().getByRole('button',{name:'Ajouter un module'})).toBeVisible();
    }
    function row(name){return panel().getByText(name,{exact:true}).locator('xpath=ancestor::li[1]');}
    async function add(button,label,name,submit,description=''){
      await button.click();
      const form=panel().getByRole('form',{name:/^Ajouter/});
      await form.getByLabel(label).fill(name);
      if(description)await form.getByLabel(/^Description/).fill(description);
      await form.getByRole('button',{name:submit}).click();
      await expect(form).toHaveCount(0);
    }
    await page.goto(web+'/domains');
    await openStructure();
    await expect(panel().getByText('Aucun module pour le moment.')).toBeVisible();
    await expect(panel().getByRole('button',{name:'Ajouter un chapitre'})).toHaveCount(0);
    await expect(panel().getByRole('button',{name:'Ajouter une section'})).toHaveCount(0);

    await panel().getByRole('button',{name:'Ajouter un module'}).click();
    const invalid=panel().getByRole('form',{name:/Ajouter un module/});
    await invalid.getByLabel(/^Nom du module/).fill('  ');
    await invalid.getByRole('button',{name:'Enregistrer le module'}).click();
    await expect(invalid.getByRole('alert')).toBeVisible();
    assert.deepEqual(await load(path),[]);
    await invalid.getByLabel(/^Nom du module/).fill('Module principal');
    await invalid.getByRole('button',{name:'Enregistrer le module'}).click();
    await expect(invalid).toHaveCount(0);
    await add(panel().getByRole('button',{name:'Ajouter un module'}),/^Nom du module/,'Module partiel','Enregistrer le module');
    await expect(row('Module 2 : Module partiel').getByRole('button',{name:'Ajouter une section'})).toHaveCount(0);

    await add(row('Module 1 : Module principal').getByRole('button',{name:'Ajouter un chapitre'}),/^Nom du chapitre/,'Saisons','Enregistrer le chapitre');
    await add(row('Chapitre 1 : Saisons').getByRole('button',{name:'Ajouter une section'}),/^Nom de la section/,'Observation','Enregistrer la section','Détail A');
    await add(row('Chapitre 1 : Saisons').getByRole('button',{name:'Ajouter une section'}),/^Nom de la section/,'Observation','Enregistrer la section','Détail B');
    await expect(row('Section 1 : Observation').getByText('Détail A')).toBeVisible();
    await expect(row('Section 2 : Observation').getByText('Détail B')).toBeVisible();
    await openActions(row('Section 2 : Observation'));
    await row('Section 2 : Observation').getByRole('button',{name:'Monter Section 2 : Observation'}).click();
    await expect(row('Section 1 : Observation').getByText('Détail B')).toBeVisible();

    await page.reload();
    await openStructure();
    await expect(row('Section 1 : Observation').getByText('Détail B')).toBeVisible();
    await expect(row('Section 2 : Observation').getByText('Détail A')).toBeVisible();
    const tree=await load(path),modules=tree.filter(node=>node.kind==='module').map(node=>node.id);
    // Simulate another session reordering after this browser loaded.
    await json(path+'/order',200,'PATCH',{parentId:course.id,expectedOrder:modules,order:modules.toReversed()});
    const rejected=page.waitForResponse(r=>new URL(r.url()).pathname===path+'/order'&&r.request().method()==='PATCH',{timeout});
    await openActions(row('Module 2 : Module partiel'));
    await row('Module 2 : Module partiel').getByRole('button',{name:'Monter Module 2 : Module partiel'}).click();
    assert.equal((await rejected).status(),409);
    await expect(panel().getByRole('alert')).toContainText('L’ordre a changé dans une autre session');
    await expect(panel().getByText('Module 1 : Module partiel',{exact:true})).toBeVisible();
    assert.deepEqual((await load(path)).filter(n=>n.kind==='module').map(n=>n.id),modules.toReversed());
    console.log('Chrome structure: create nested and partial nodes, duplicate labels discernible, reorder survives reload, stale mutation alerts and reloads actual order.');
    await page.getByRole('tab',{name:'Infos et tags'}).click();
    const courseEditor=page.getByRole('region',{name:'Édition du cours'});
    await courseEditor.getByLabel('Niveau cible').selectOption('advanced');
    await expect.poll(async()=>(await json(courseRoot(domain.id)+'/'+course.id,200)).course.level).toBe('advanced');
    await page.getByRole('tab',{name:'Plan'}).click();
    const changed=[['Module 1 : Module partiel','module','du module'],
      ['Chapitre 1 : Saisons','chapter','du chapitre'],['Section 1 : Observation','section','de la section']];
    const original=await load(path);
    for(const [name,kind,label] of changed){
      const suffix=kind==='module'?'le module':kind==='chapter'?'le chapitre':'la section';
      await openActions(row(name));
      await row(name).getByRole('button',{name:'Modifier '+suffix}).click();
      const editor=panel().getByRole('region',{name:'Édition '+label}).first();
      const input=editor.getByLabel('Description',{exact:true});
      const newDescription='Description persistée '+kind;
      await input.fill(newDescription);
      await expect.poll(async()=>(await load(path)).some(node=>node.kind===kind&&node.description===newDescription)).toBe(true);
      await expect(editor.getByRole('status')).toContainText('enregistr', {ignoreCase:true});
      if(kind==='section')await expect(editor.getByLabel('Objectif',{exact:true})).toHaveCount(0);
    }
    const edited=await load(path);
    assert.deepEqual(edited.map(n=>[n.id,n.parentId,n.position]),original.map(n=>[n.id,n.parentId,n.position]));
    await page.reload();
    await openStructure();
    await expect(panel().getByText('Description persistée section',{exact:true})).toBeVisible();
    console.log('Chrome hierarchy edition: course level, module/chapter/section autosave, reload, unchanged order and parent.');

    const savedSection=(await load(path)).find(node=>node.kind==='section'&&node.description==='Description persistée section');
    assert(savedSection,'The edited section must exist before testing recovery');
    const detail=path+'/'+savedSection.id,writes=[];
    page.on('request',request=>{
      if(new URL(request.url()).pathname===detail&&request.method()==='PATCH')writes.push(request.postDataJSON());
    });
    const pending=page.waitForRequest(request=>new URL(request.url()).pathname===detail&&request.method()==='PATCH',{timeout});
    void pending.catch(()=>{});
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    await page.route('**'+detail,route=>route.request().method()==='PATCH'?gate.then(()=>route.abort().catch(()=>{})):route.continue(),{times:1});
    await openActions(row('Section 1 : Observation'));
    await row('Section 1 : Observation').getByRole('button',{name:'Modifier la section'}).click();
    const sectionEditor=row('Section 1 : Observation').getByRole('region',{name:'Édition de la section'});
    const interrupted='Brouillon de structure interrompu pendant le changement de cours.';
    await sectionEditor.getByLabel('Description',{exact:true}).fill(interrupted);
    try{
      await pending;
      await page.getByRole('navigation',{name:'Fil d’Ariane'}).getByRole('link',{name:domain.name,exact:true}).click();
      await page.getByRole('link',{name:'Ouvrir l’atelier du cours '+otherCourse.name,exact:true}).click();
      await expect(page.getByRole('region',{name:'Structure du cours « '+otherCourse.name+' »'})).toBeVisible();
      await page.goto(web+'/');
    }finally{release();}
    await page.goto(web+'/domains');
    await openStructure();
    await openActions(row('Section 1 : Observation'));
    await row('Section 1 : Observation').getByRole('button',{name:'Modifier la section'}).click();
    const recovered=row('Section 1 : Observation').getByRole('region',{name:'Édition de la section'});
    await expect(recovered.getByRole('status')).toHaveText('Brouillon récupéré, non enregistré.');
    await expect(recovered.getByLabel('Description',{exact:true})).toHaveValue(interrupted);
    assert.equal(writes.length,1,'Recovery does not replay the interrupted PATCH');
    assert.equal((await load(path)).find(node=>node.id===savedSection.id).description,'Description persistée section');
    await recovered.getByRole('button',{name:'Abandonner le brouillon',exact:true}).click();
    await expect(recovered.getByLabel('Description',{exact:true})).toHaveValue('Description persistée section');
    await expect(recovered.getByRole('status')).toHaveText('Enregistré.');
    assert.equal(writes.length,1,'Discarding a recovered draft never writes silently');
    await page.reload();await openStructure();
    await openActions(row('Section 1 : Observation'));
    await row('Section 1 : Observation').getByRole('button',{name:'Modifier la section'}).click();
    await expect(row('Section 1 : Observation').getByRole('status')).toHaveText('Enregistré.');
    await expect(row('Section 1 : Observation').getByText('Brouillon récupéré, non enregistré.',{exact:true})).toHaveCount(0);
    console.log('Chrome draft recovery: rapid course/view switch preserves the scoped section draft; recovery is idle and explicit discard performs no PATCH.');
    const treeDomain=await createDomain('Arbre de vérification '+nameSuffix);
    const treeCourse=await createCourse(treeDomain,'Plan ordonné '+nameSuffix);
    const treePath=endpoint(treeDomain.id,treeCourse.id);
    const moduleA=await makeNode(treePath,'module',treeCourse.id,'Alpha');
    const moduleB=await makeNode(treePath,'module',treeCourse.id,'Beta');
    await json(treePath+'/order',200,'PATCH',{parentId:treeCourse.id,expectedOrder:[moduleA.id,moduleB.id],order:[moduleB.id,moduleA.id]});
    const treeChapter=await makeNode(treePath,'chapter',moduleB.id,'Chapitre accessible');
    const treeSection=await makeNode(treePath,'section',treeChapter.id,'Section accessible');
    const {notion}=await json(courseRoot(treeDomain.id)+'/'+treeCourse.id+'/sections/'+treeSection.id+'/notions',201,'POST',{name:'Notion de bibliothèque'});
    await page.goto(web+'/domains');
    await page.getByText('Arbre de la bibliothèque',{exact:true}).click();
    const library=page.getByRole('region',{name:'Structure de la bibliothèque'});
    await library.getByText('Domaine : '+treeDomain.name,{exact:true}).click();
    await library.getByText('Cours : '+treeCourse.name,{exact:true}).click();
    const branches=library.locator('summary').filter({hasText:/^Module : (Alpha|Beta)$/});
    await expect(branches).toHaveText(['Module : Beta','Module : Alpha']);
    await library.getByText('Module : Beta',{exact:true}).click();
    await library.getByText('Chapitre : Chapitre accessible',{exact:true}).click();
    await library.getByText('Section : Section accessible',{exact:true}).click();
    const notionLink=library.getByRole('link',{name:'Notion : Notion de bibliothèque',exact:true});
    await expect(notionLink).toHaveAttribute('href','/domains/'+treeDomain.id+'/courses/'+treeCourse.id+'/sections/'+treeSection.id+'/notions/'+notion.id);
    await notionLink.click();
    await expect(page.getByRole('heading',{name:'Notion de bibliothèque',exact:true})).toBeVisible();
    console.log('Chrome E1-US18 : arbre de la bibliothèque, ordre persistant des modules et navigation jusqu’à la notion.');
    await page.goto(web+'/domains');
    await page.getByText('Arbre de la bibliothèque',{exact:true}).click();
    const scopedTree=page.locator('.library-tree');
    await scopedTree.getByText('Domaine : '+treeDomain.name,{exact:true}).click();
    const center=async(kind,name)=>{
      await scopedTree.getByRole('button',{name:'Centrer sur '+kind+' : '+name,exact:true}).click();
      await expect(scopedTree.getByRole('heading',{name:'Arbre centré : '+name,exact:true})).toBeFocused();
    };
    await center('domaine',treeDomain.name);
    await scopedTree.getByText('Cours : '+treeCourse.name,{exact:true}).click();
    await center('cours',treeCourse.name);
    await scopedTree.getByText('Module : Beta',{exact:true}).click();
    await center('module','Beta');
    await expect(scopedTree.getByText('Module : Alpha',{exact:true})).toHaveCount(0);
    await scopedTree.getByText('Chapitre : Chapitre accessible',{exact:true}).click();
    await center('chapitre','Chapitre accessible');
    await scopedTree.getByText('Section : Section accessible',{exact:true}).click();
    await center('section','Section accessible');
    await expect(scopedTree.getByRole('link',{name:'Notion : Notion de bibliothèque'})).toBeVisible();
    await scopedTree.getByRole('button',{name:'Revenir au niveau parent',exact:true}).click();
    await expect(scopedTree.getByRole('heading',{name:'Arbre centré : Chapitre accessible',exact:true})).toBeFocused();
    await scopedTree.getByRole('button',{name:'Bibliothèque',exact:true}).click();
    await expect(scopedTree.getByRole('heading',{name:'Structure de la bibliothèque',exact:true})).toBeFocused();
    await expect(scopedTree.getByText('Domaine : '+domain.name,{exact:true})).toBeVisible();
    console.log('Chrome E1-US19 : centrage des cinq niveaux, retour au parent et à la bibliothèque sans modifier la hiérarchie.');
    const notionPath=courseRoot(treeDomain.id)+'/'+treeCourse.id+'/sections/'+treeSection.id+'/notions/'+notion.id;
    await json(notionPath,200,'PATCH',{expectedRevision:notion.revision,definition:'Une définition enregistrée, sans génération.',example:'Un exemple déjà enregistré.',caution:'Un piège déjà enregistré.',blocks:[
      {kind:'list',items:['Lire l’observation','Comparer les faits']},
    ]});
    const emptySection=await makeNode(treePath,'section',treeChapter.id,'Section de lecture vide');
    await page.setViewportSize({width:390,height:844});
    const readerDomain=page.getByRole('article').filter({has:page.getByRole('heading',{name:treeDomain.name,exact:true})});
    await readerDomain.getByRole('link',{name:'Lire le cours '+treeCourse.name,exact:true}).click();
    const reader=page.getByRole('region',{name:treeCourse.name});
    // E16-US06: the course page shows its plan first; « Commencer » opens the first section.
    await expect(reader.getByRole('navigation',{name:'Plan du cours'})).toBeVisible();
    await reader.getByRole('link',{name:'Commencer',exact:true}).click();
    await expect(reader.getByText('Une définition enregistrée, sans génération.',{exact:true})).toBeVisible();
    await expect(reader.getByText('Lire l’observation',{exact:true})).toBeVisible();
    await expect(reader.getByRole('link',{name:'Ouvrir la fiche « Notion de bibliothèque »'})).toHaveAttribute('href',notionPath.slice(4));
    await expect(reader.getByRole('link',{name:'Réviser ce cours'})).toHaveAttribute('href','/revision?courseId='+treeCourse.id);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await reader.getByRole('link',{name:'Section suivante'}).click();
    await expect(reader.getByText('Aucune notion n’est enregistrée dans cette section.',{exact:true})).toBeVisible();
    await expect(reader.getByRole('heading',{name:'Section de lecture vide',exact:true})).toBeFocused();
    assert.equal(new URL(page.url()).searchParams.get('sectionId'),emptySection.id);
    await page.reload();
    await expect(reader.getByRole('heading',{name:'Section de lecture vide',exact:true})).toBeVisible();
    await reader.getByRole('link',{name:'Section précédente'}).click();
    await expect(reader.getByText('Une définition enregistrée, sans génération.',{exact:true})).toBeVisible();
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Focus',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('mode'),'focus');
    await expect(reader.getByRole('navigation',{name:'Plan du cours',exact:true})).toHaveCount(0);
    await expect(reader.getByText('Une définition enregistrée, sans génération.',{exact:true})).toBeVisible();
    await expect(reader.getByText(/Beta › Chapitre accessible/)).toBeVisible();
    await reader.getByRole('link',{name:'Section suivante'}).click();
    assert.equal(new URL(page.url()).searchParams.get('mode'),'focus');
    await page.reload();
    await expect(reader.getByRole('heading',{name:'Section de lecture vide',exact:true})).toBeVisible();
    await expect(reader.getByRole('navigation',{name:'Plan du cours',exact:true})).toHaveCount(0);
    await reader.getByRole('link',{name:'Quitter le mode focus'}).click();
    await expect(reader.getByRole('navigation',{name:'Plan du cours',exact:true})).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get('sectionId'),emptySection.id);
    console.log('Chrome E4-US03 : focus conserve la section et le contexte, masque le plan et revient à la lecture complète.');
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Arbre',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('mode'),'tree');
    const courseTree=reader.getByRole('region',{name:'Arbre centré : '+treeCourse.name});
    await expect(courseTree.getByText('Domaine : '+treeDomain.name,{exact:true})).toBeVisible();
    await expect(courseTree.getByText('Domaine : '+domain.name,{exact:true})).toHaveCount(0);
    await courseTree.getByText('Module : Beta',{exact:true}).click();
    await courseTree.getByText('Chapitre : Chapitre accessible',{exact:true}).click();
    await courseTree.getByText('Section : Section accessible',{exact:true}).click();
    await expect(courseTree.getByRole('link',{name:'Notion : Notion de bibliothèque'})).toHaveAttribute('href',notionPath.slice(4));
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Lecture',exact:true}).click();
    await expect(reader.getByRole('heading',{name:'Section de lecture vide',exact:true})).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get('sectionId'),emptySection.id);
    console.log('Chrome E4-US07 : arbre du seul cours en lecture, accès à la notion et retour à la section exacte.');
    await reader.getByRole('link',{name:'Section précédente'}).click();
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Fiche',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('mode'),'card');
    await expect(reader.getByRole('heading',{name:'Points clés',exact:true})).toBeVisible();
    await expect(reader.getByText('Une définition enregistrée, sans génération.',{exact:true})).toBeVisible();
    await expect(reader.getByText('Un exemple déjà enregistré.',{exact:true})).toBeVisible();
    await expect(reader.getByText('Un piège déjà enregistré.',{exact:true})).toBeVisible();
    await expect(reader.getByRole('link',{name:'Ouvrir la fiche « Notion de bibliothèque »'})).toHaveAttribute('href',notionPath.slice(4));
    await reader.getByRole('link',{name:'Section suivante'}).click();
    assert.equal(new URL(page.url()).searchParams.get('mode'),'card');
    await page.reload();
    await expect(reader.getByText('Aucune notion n’est enregistrée dans cette section.',{exact:true})).toBeVisible();
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Lecture',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('sectionId'),emptySection.id);
    console.log('Chrome E4-US02 : fiche tirée des données enregistrées, points clés, exemple, piège et reprise de la section.');

    // Map mode shows saved section ideas, can open a notion and resume the same map.
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Carte mentale',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('mode'),'mind-map');
    await expect(reader.getByText('Aucune notion enregistrée à représenter dans cette section.',{exact:true})).toBeVisible();
    await reader.getByRole('link',{name:'Section précédente',exact:true}).click();
    const map=reader.getByRole('region',{name:'Section accessible',exact:true});
    const mindBranches=map.getByRole('list',{name:'Branches de la carte mentale',exact:true});
    await expect(mindBranches.getByText('Une définition enregistrée, sans génération.',{exact:true})).toBeVisible();
    await expect(mindBranches.getByText('Lire l’observation',{exact:true})).toBeVisible();
    await expect(map.getByText('Note personnelle de la section',{exact:true})).toBeVisible();
    await expect(reader.getByRole('link',{name:'Réviser ce cours'})).toHaveAttribute('href','/revision?courseId='+treeCourse.id);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await mindBranches.getByRole('link',{name:'Notion de bibliothèque',exact:true}).click();
    await page.getByRole('link',{name:'Retour à la carte mentale',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('sectionId'),treeSection.id);
    assert.equal(new URL(page.url()).searchParams.get('mode'),'mind-map');
    await expect(mindBranches).toBeVisible();
    await reader.getByRole('link',{name:'Section suivante',exact:true}).click();
    await page.reload();
    await expect(reader.getByText('Aucune notion enregistrée à représenter dans cette section.',{exact:true})).toBeVisible();
    await reader.getByRole('navigation',{name:'Affichage',exact:true}).getByRole('link',{name:'Lecture',exact:true}).click();
    assert.equal(new URL(page.url()).searchParams.get('sectionId'),emptySection.id);
    assert.equal(new URL(page.url()).searchParams.has('mode'),false);
    console.log('Chrome E4-US06 : carte mentale des notions enregistrées, état vide, retour depuis une notion et reprise sans perdre la section (390 px).');


    const root=courseRoot(treeDomain.id)+'/'+treeCourse.id;
    const notePanel=label=>reader.locator('details.learning-note').filter({has:page.getByText(label,{exact:true})});
    const courseNote=notePanel('Note personnelle du cours'),sectionNote=notePanel('Note personnelle de la section');
    await courseNote.getByText('Note personnelle du cours',{exact:true}).click();
    await courseNote.getByRole('textbox',{name:'Texte de la note'}).fill('Notes du cours');
    await expect(courseNote.getByText('Note enregistrée.',{exact:true})).toBeVisible();
    await sectionNote.getByText('Note personnelle de la section',{exact:true}).click();
    const area=sectionNote.getByRole('textbox',{name:'Texte de la note'});
    await expect(area).toHaveValue('');
    await area.fill('À revoir ici');
    await expect(sectionNote.getByText('Note enregistrée.',{exact:true})).toBeVisible();
    const emptyPath=root+'/sections/'+emptySection.id+'/learning-note';
    assert.equal((await json(emptyPath,200)).note.text,'À revoir ici');
    assert.equal((await json(root+'/learning-note',200)).note.text,'Notes du cours');
    await json(emptyPath,200,'PATCH',{text:'Autre onglet',expectedRevision:1});
    await area.fill('Ma copie à comparer');
    await expect(sectionNote.getByText('Autre onglet',{exact:true})).toBeVisible();
    assert.equal((await json(emptyPath,200)).note.text,'Autre onglet');
    await area.fill('À revoir ici');
    assert.equal(await page.evaluate(path=>sessionStorage.getItem('knowledge:learning-note:'+path),emptyPath),'À revoir ici',
      'Editing back to an older baseline during conflict must not drop the unsaved draft.');
    await area.fill('Ma copie à comparer');
    await sectionNote.getByRole('button',{name:'Enregistrer ma version',exact:true}).click();
    await expect(sectionNote.getByText('Note enregistrée.',{exact:true})).toBeVisible();
    assert.equal((await json(emptyPath,200)).note.text,'Ma copie à comparer');
    await page.evaluate(({path})=>sessionStorage.setItem('knowledge:learning-note:'+path,'Brouillon récupéré'),{path:emptyPath});
    await page.reload();
    await sectionNote.getByText('Note personnelle de la section',{exact:true}).click();
    await expect(area).toHaveValue('Brouillon récupéré');
    await expect(sectionNote.getByText('Brouillon non enregistré.',{exact:true})).toBeVisible();
    assert.equal((await json(emptyPath,200)).note.text,'Ma copie à comparer');
    await sectionNote.getByRole('button',{name:'Abandonner mon brouillon',exact:true}).click();
    await expect(area).toHaveValue('Ma copie à comparer');
    await reader.getByRole('link',{name:'Section précédente'}).click();
    await sectionNote.getByText('Note personnelle de la section',{exact:true}).click();
    await expect(area).toHaveValue('');
    await reader.getByRole('link',{name:'Ouvrir la fiche « Notion de bibliothèque »'}).click();
    await page.getByRole('tab',{name:'Notes et sources'}).click();
    await page.getByRole('textbox',{name:'Texte de la note'}).fill('Ma note sur la notion');
    await expect(page.getByText('Note enregistrée.',{exact:true})).toBeVisible();
    assert.equal((await json(notionPath+'/learning-note',200)).note.text,'Ma note sur la notion');
    assert.equal((await json(notionPath,200)).notion.definition,'Une définition enregistrée, sans génération.');
    await page.goBack();
    await expect(reader).toBeVisible();
    console.log('Chrome E4-US08 : notes privées de cours/section/notion, autosave, versions concurrentes et brouillon sans rejeu.');

    await reader.getByRole('link',{name:'Retour au cours'}).click();
    await reader.getByRole('navigation',{name:'Fil d’Ariane'}).getByRole('link',{name:treeDomain.name,exact:true}).click();
    await expect(page.getByRole('heading',{name:'Domaines de la bibliothèque'})).toBeVisible();
    console.log('Chrome E4-US01 : lecture du cours à 390 px, contenu enregistré, section vide, reprise et actions contextuelles.');
    const moveDomain=await createDomain('Déplacement '+nameSuffix);
    const moveCourse=await createCourse(moveDomain,'Cours de test du déplacement');
    const movePath=endpoint(moveDomain.id,moveCourse.id);
    const fromModule=await makeNode(movePath,'module',moveCourse.id,'Module de départ');
    const toModule=await makeNode(movePath,'module',moveCourse.id,'Module de destination');
    const chapterToMove=await makeNode(movePath,'chapter',fromModule.id,'Chapitre mobile');
    const child=await makeNode(movePath,'section',chapterToMove.id,'Enfant conservé');
    await page.goto(web+'/domains?domainId='+moveDomain.id+'&courseId='+moveCourse.id);
    const card=page.locator('.course-workshop');
    const moveUI=card.getByRole('region',{name:'Structure du cours « '+moveCourse.name+' »'});
    const moveButton=moveUI.getByRole('button',{name:'Déplacer chapitre : Chapitre mobile',exact:true});
    await openActions(moveUI.locator('#course-node-'+chapterToMove.id));
    await moveButton.click();
    const moveForm=moveUI.getByRole('form',{name:'Déplacer Chapitre mobile',exact:true});
    const target=moveForm.getByLabel('Nouvel emplacement', {exact:true});
    await target.selectOption(toModule.id);
    await expect(moveForm.getByText('Nouvel emplacement : '+moveCourse.name+' › '+toModule.name+'.',{exact:true})).toBeVisible();
    await moveForm.getByRole('button',{name:'Annuler le déplacement',exact:true}).click();
    assert.equal((await load(movePath)).find(item=>item.id===chapterToMove.id).parentId,fromModule.id);
    await moveButton.click();
    await target.selectOption(toModule.id);
    await moveForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(moveUI.getByText(/Chapitre mobile.*déplacé vers/)).toBeVisible();
    await expect(moveUI.getByText('Section 1 : Enfant conservé',{exact:true})).toBeVisible();
    assert.equal((await load(movePath)).find(item=>item.id===chapterToMove.id).parentId,toModule.id);
    assert.equal((await load(movePath)).find(item=>item.id===child.id).parentId,chapterToMove.id);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E1-US07 : destination explicite, annulation sans écriture, confirmation, enfants conservés au nouvel emplacement.');
    {// E1-US07 to another course (another domain): the chapter leaves with its section and notion.
    const awayDomain=await createDomain('Accueil du déplacement '+nameSuffix);
    const awayCourse=await createCourse(awayDomain,'Cours d’accueil');
    const awayPath=endpoint(awayDomain.id,awayCourse.id);
    const awayModule=await makeNode(awayPath,'module',awayCourse.id,'Module d’accueil');
    const childNotions=courseRoot(moveDomain.id)+'/'+moveCourse.id+'/sections/'+child.id+'/notions';
    const passenger=(await json(childNotions,201,'POST',{name:'Notion embarquée'})).notion;
    await page.reload();
    await openActions(moveUI.locator('#course-node-'+chapterToMove.id));
    await moveButton.click();
    await moveForm.getByLabel('Cours de destination',{exact:true}).selectOption(awayDomain.id+'/'+awayCourse.id);
    await target.selectOption(awayModule.id);
    const awayLabel=awayDomain.name+' › '+awayCourse.name+' › Module d’accueil';
    await expect(moveForm.getByText('Nouvel emplacement : '+awayLabel+'.',{exact:true})).toBeVisible();
    await moveForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(moveUI.getByText('« Chapitre mobile » déplacé vers '+awayLabel+'.',{exact:true})).toBeVisible();
    await expect(moveUI.getByText('Chapitre 1 : Chapitre mobile',{exact:true})).toHaveCount(0);
    assert.ok(!(await load(movePath)).some(item=>item.id===chapterToMove.id));
    const arrived=await load(awayPath);
    assert.deepEqual([arrived.find(item=>item.id===chapterToMove.id).parentId,arrived.find(item=>item.id===child.id).parentId],[awayModule.id,chapterToMove.id]);
    assert.equal((await json(courseRoot(awayDomain.id)+'/'+awayCourse.id+'/sections/'+child.id+'/notions/'+passenger.id,200)).notion.name,'Notion embarquée');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E1-US07 : chapitre déplacé vers un cours d’un autre domaine, avec sa section et sa notion.');
    }
    {// E1-US07 course to another domain: the course leaves its domain card and appears in the other one, with its content.
    const homeDomain=await createDomain('Départ du cours '+nameSuffix);
    const newHome=await createDomain('Arrivée du cours '+nameSuffix);
    const travelling=await createCourse(homeDomain,'Cours voyageur');
    const tPath=endpoint(homeDomain.id,travelling.id);
    const tSection=await makeNode(tPath,'section',(await makeNode(tPath,'chapter',(await makeNode(tPath,'module',travelling.id,'M')).id,'C')).id,'S');
    const tNotion=(await json(courseRoot(homeDomain.id)+'/'+travelling.id+'/sections/'+tSection.id+'/notions',201,'POST',{name:'Bagage'})).notion;
    // E16-US13: moving a course lives in the « Paramètres » tab of its workshop.
    await page.goto(web+'/domains?domainId='+homeDomain.id+'&courseId='+travelling.id+'&tab=parametres');
    const homeCard=page.locator('.course-workshop');
    await homeCard.getByRole('button',{name:'Déplacer vers un autre domaine : Cours voyageur',exact:true}).click();
    const courseForm=homeCard.getByRole('form',{name:'Déplacer le cours Cours voyageur',exact:true});
    await courseForm.getByLabel('Domaine de destination',{exact:true}).selectOption(newHome.id);
    await expect(courseForm.getByText('Nouvel emplacement : '+newHome.name+'.',{exact:true})).toBeVisible();
    await courseForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(page.getByText('Cours « Cours voyageur » déplacé vers le domaine « '+newHome.name+' ».',{exact:true})).toBeVisible();
    await page.waitForURL(url=>url.searchParams.get('domainId')===newHome.id);
    await expect(page.getByRole('navigation',{name:'Fil d’Ariane'}).getByRole('link',{name:newHome.name,exact:true})).toBeVisible();
    assert.deepEqual((await json(courseRoot(newHome.id),200)).courses.map(item=>item.id),[travelling.id]);
    assert.deepEqual((await json(courseRoot(homeDomain.id),200)).courses,[]);
    assert.equal((await json(courseRoot(newHome.id)+'/'+travelling.id+'/sections/'+tSection.id+'/notions/'+tNotion.id,200)).notion.name,'Bagage');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E1-US07 : cours déplacé vers un autre domaine, avec sa structure et ses notions.');
    }
    {// E1-US07 notions: synthetic course, a notion with content, link, tag and personal note moved to a homonymous section.
    const notionDomain=await createDomain('Déplacement de notions '+nameSuffix);
    const notionCourse=await createCourse(notionDomain,'Cours synthétique des notions');
    const notionPath=endpoint(notionDomain.id,notionCourse.id);
    const nModule=await makeNode(notionPath,'module',notionCourse.id,'Messagerie');
    const nChapterA=await makeNode(notionPath,'chapter',nModule.id,'Livraison');
    const nChapterB=await makeNode(notionPath,'chapter',nModule.id,'Fiabilité');
    const departure=await makeNode(notionPath,'section',nChapterA.id,'Départ');
    const arrival=await makeNode(notionPath,'section',nChapterB.id,'Arrivée');
    const notionsOf=section=>courseRoot(notionDomain.id)+'/'+notionCourse.id+'/sections/'+section.id+'/notions';
    const movable=(await json(notionsOf(departure),201,'POST',{name:'Rejeu'})).notion;
    const content=(await json(notionsOf(departure)+'/'+movable.id,200,'PATCH',{expectedRevision:1,
      definition:'Relire un message sans double effet.',sources:[{kind:'book',label:'Manuel fictif',locator:'p. 4'}]})).notion;
    const neighbour=(await json(notionsOf(departure),201,'POST',{name:'Accusé de réception'})).notion;
    await json(notionsOf(arrival),201,'POST',{name:'rejeu'});
    const refAt=section=>({domainId:notionDomain.id,courseId:notionCourse.id,sectionId:section.id,notionId:movable.id});
    const link=(await json(notionsOf(departure)+'/'+movable.id+'/links',201,'POST',{
      target:{...refAt(departure),notionId:neighbour.id},relation:'depends_on'})).link;
    const notionTag=(await json('/api/tags',201,'POST',{label:'Synthétique '+nameSuffix,scope:{kind:'global'}})).tag;
    const tagQuery=section=>'?domainId='+notionDomain.id+'&courseId='+notionCourse.id+'&sectionId='+section.id;
    await json('/api/tag-associations/notion/'+movable.id+'/'+notionTag.id+tagQuery(departure),200,'PUT');
    await json(notionsOf(departure)+'/'+movable.id+'/learning-note',200,'PATCH',{text:'Note synthétique',expectedRevision:0});
    await page.goto(web+'/domains?domainId='+notionDomain.id+'&courseId='+notionCourse.id);
    const notionCard=page.locator('.course-workshop');
    const notionUI=notionCard.getByRole('region',{name:'Structure du cours « '+notionCourse.name+' »'});
    const sectionRow=section=>notionUI.locator('#course-node-'+section.id);
    await sectionRow(arrival).getByRole('button',{name:/^Section \d+ :/}).click();
    await expect(sectionRow(arrival).getByText('rejeu',{exact:true})).toBeVisible();
    await sectionRow(departure).getByRole('button',{name:/^Section \d+ :/}).click();
    const notionMove=sectionRow(departure).getByRole('button',{name:'Déplacer la notion : Rejeu',exact:true});
    await notionMove.click();
    const notionForm=sectionRow(departure).getByRole('form',{name:'Déplacer la notion Rejeu',exact:true});
    const notionTarget=notionForm.getByLabel('Nouvel emplacement',{exact:true});
    await expect(notionTarget.locator('option')).toHaveCount(2);
    await notionTarget.selectOption(arrival.id);
    await expect(notionForm.getByText('Nouvel emplacement : '+notionCourse.name+' › Messagerie › Fiabilité › Arrivée.',{exact:true})).toBeVisible();
    await notionForm.getByRole('button',{name:'Annuler le déplacement',exact:true}).click();
    assert.equal((await json(notionsOf(departure)+'/'+movable.id,200)).notion.sectionId,departure.id,'Cancelling writes nothing.');
    await notionMove.click();
    await notionTarget.selectOption(arrival.id);
    await expect(notionForm.getByRole('alert').filter({hasText:'Choisis un nom distinct'})).toBeVisible();
    await expect(notionForm.getByRole('button',{name:'Confirmer le déplacement',exact:true})).toBeDisabled();
    await notionForm.getByLabel('Nom à destination',{exact:true}).fill('Rejeu de messages');
    await notionForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(sectionRow(departure).getByText('Notion « Rejeu de messages » déplacée vers '+notionCourse.name+' › Messagerie › Fiabilité › Arrivée.',{exact:true})).toBeVisible();
    await expect(sectionRow(departure).getByText('Rejeu',{exact:true})).toHaveCount(0);
    await sectionRow(arrival).getByRole('button',{name:/^Section \d+ :/}).click();
    const arrived=sectionRow(arrival).getByRole('listitem').filter({has:page.getByText('Rejeu de messages',{exact:true})});
    await expect(arrived).toBeVisible();
    await arrived.getByText('Tags : Rejeu de messages',{exact:true}).click();
    await expect(arrived.getByRole('list',{name:'Tags associés'}).getByText(notionTag.label)).toBeVisible();
    const after=(await json(notionsOf(arrival)+'/'+movable.id,200)).notion;
    assert.deepEqual([after.id,after.definition,after.sources,after.createdAt],[content.id,content.definition,content.sources,content.createdAt]);
    await json(notionsOf(departure)+'/'+movable.id,404);
    const movedLinks=(await json(notionsOf(arrival)+'/'+movable.id+'/links',200)).links;
    assert.deepEqual(movedLinks.map(item=>[item.id,item.relation,item.target.notionId]),[[link.id,'depends_on',neighbour.id]]);
    assert.equal((await json(notionsOf(arrival)+'/'+movable.id+'/learning-note',200)).note.text,'Note synthétique');
    assert.deepEqual((await json('/api/tag-associations/notion/'+movable.id+tagQuery(arrival),200)).tags.map(item=>item.id),[notionTag.id]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E1-US07 notions : section explicite, annulation sans écriture, homonyme renommé, identité, contenu, lien, tag et note conservés.');

    // Regressions: the move uses the notion revision read from the server (never the list prop), an uncertain answer
    // offers no replay, and a real unsaved editor draft follows the notion with the returned revision and name.
    const stale=(await json(notionsOf(departure),201,'POST',{name:'Horodatage'})).notion;
    const drafted=(await json(notionsOf(departure),201,'POST',{name:'Fenêtre'})).notion;
    await page.goto(web+'/domains?domainId='+notionDomain.id+'&courseId='+notionCourse.id);
    for(const section of [arrival,departure])await sectionRow(section).getByRole('button',{name:/^Section \d+ :/}).click();
    const item=(section,name)=>sectionRow(section).getByRole('listitem').filter({has:page.getByText(name,{exact:true})});
    await expect(item(departure,'Horodatage')).toBeVisible();
    const movesSent=[];
    page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/move'))movesSent.push(request.postDataJSON());});
    const arrivalPath=notionCourse.name+' › Messagerie › Fiabilité › Arrivée';
    // Another tab edits the notion after this list was loaded (the list still says revision 1).
    await json(notionsOf(departure)+'/'+stale.id,200,'PATCH',{expectedRevision:1,title:'Édité ailleurs'});
    await item(departure,'Horodatage').getByRole('button',{name:'Déplacer la notion : Horodatage',exact:true}).click();
    const staleForm=sectionRow(departure).getByRole('form',{name:'Déplacer la notion Horodatage',exact:true});
    await staleForm.getByLabel('Nouvel emplacement',{exact:true}).selectOption(arrival.id);
    // …and once more while the form is open: the confirmation is refused and no replay of it is offered.
    await json(notionsOf(departure)+'/'+stale.id,200,'PATCH',{expectedRevision:2,caution:'Encore édité ailleurs'});
    const staleConfirm=staleForm.getByRole('button',{name:'Confirmer le déplacement',exact:true});
    await staleConfirm.click();
    await expect(staleForm.getByRole('alert').filter({hasText:'Cette notion a changé'})).toBeVisible();
    await expect(staleConfirm).toHaveCount(0);
    assert.equal((await json(notionsOf(departure)+'/'+stale.id,200)).notion.revision,3,'A refused move writes nothing.');
    await staleForm.getByRole('button',{name:'Revérifier la notion et les destinations',exact:true}).click();
    await staleForm.getByLabel('Nouvel emplacement',{exact:true}).selectOption(arrival.id);
    await staleConfirm.click();
    await expect(sectionRow(departure).getByText('Notion « Horodatage » déplacée vers '+arrivalPath+'.',{exact:true})).toBeVisible();
    assert.deepEqual(movesSent.map(body=>body.expectedRevision),[2,3],'Each confirmation sends the revision just read from the server.');
    const staleMoved=(await json(notionsOf(arrival)+'/'+stale.id,200)).notion;
    assert.deepEqual([staleMoved.revision,staleMoved.title,staleMoved.caution],[4,'Édité ailleurs','Encore édité ailleurs']);

    // A real unsaved draft: the browser refuses the autosave once (synthetic 503, the server is not reached).
    const notionUrl=url=>url.pathname.endsWith('/notions/'+drafted.id);
    const refuseSave=route=>route.request().method()==='PATCH'?route.fulfill({status:503,contentType:'application/json',
      body:JSON.stringify({error:{code:'REQUEST_FAILED',message:'Enregistrement indisponible (test).'}})}):route.fallback();
    await page.route(notionUrl,refuseSave);
    await item(departure,'Fenêtre').getByRole('button',{name:'Ouvrir l’éditeur de Fenêtre',exact:true}).click();
    await item(departure,'Fenêtre').getByLabel('Définition courte',{exact:true}).fill('Saisie locale non enregistrée');
    await expect(item(departure,'Fenêtre').getByText('Non enregistré.',{exact:true})).toBeVisible();
    await page.unroute(notionUrl,refuseSave);
    await item(departure,'Fenêtre').getByRole('button',{name:'Masquer l’éditeur',exact:true}).click();
    const draftKeys=()=>page.evaluate(id=>Object.keys(sessionStorage).filter(key=>key.endsWith('/'+id)).sort(),drafted.id);
    assert.equal((await draftKeys()).length,1);

    // Uncertain outcome (synthetic 503 NOTION_MOVE_UNFINISHED fulfilled in the browser): no clean retry, draft kept at both places.
    const moveUrl=url=>url.pathname.endsWith('/notions/'+drafted.id+'/move');
    const unfinished=route=>route.fulfill({status:503,contentType:'application/json',
      body:JSON.stringify({error:{code:'NOTION_MOVE_UNFINISHED',message:'Un déplacement précédent n’a pas pu être finalisé.'}})});
    await page.route(moveUrl,unfinished);
    await item(departure,'Fenêtre').getByRole('button',{name:'Déplacer la notion : Fenêtre',exact:true}).click();
    const draftForm=sectionRow(departure).getByRole('form',{name:'Déplacer la notion Fenêtre',exact:true});
    await draftForm.getByLabel('Nouvel emplacement',{exact:true}).selectOption(arrival.id);
    await draftForm.getByLabel('Nom à destination',{exact:true}).fill('Fenêtre glissante');
    await draftForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(draftForm.getByText('n’a pas pu être confirmé',{exact:false})).toBeVisible();
    await expect(draftForm.getByRole('button',{name:'Confirmer le déplacement',exact:true})).toHaveCount(0);
    await expect(draftForm.getByRole('button',{name:'Recharger les sections concernées',exact:true})).toBeVisible();
    await expect(sectionRow(departure).getByText('Déplacement de « Fenêtre » non confirmé',{exact:false})).toBeVisible();
    assert.equal((await draftKeys()).length,2,'The draft is offered at both possible places.');
    await page.unroute(moveUrl,unfinished);
    assert.equal((await json(notionsOf(departure)+'/'+drafted.id,200)).notion.revision,1);

    // Re-check, then confirm for real: the draft follows with the moved revision and name, so it is recovered, not a conflict.
    await draftForm.getByRole('button',{name:'Revérifier la notion et les destinations',exact:true}).click();
    await draftForm.getByLabel('Nouvel emplacement',{exact:true}).selectOption(arrival.id);
    await draftForm.getByLabel('Nom à destination',{exact:true}).fill('Fenêtre glissante');
    await draftForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(sectionRow(departure).getByText('Notion « Fenêtre glissante » déplacée vers '+arrivalPath+'.',{exact:true})).toBeVisible();
    assert.equal((await draftKeys()).length,1,'Only the destination keeps the draft.');
    await sectionRow(arrival).getByRole('button',{name:/^Section \d+ :/}).click();
    const arrivedDraft=item(arrival,'Fenêtre glissante');
    await arrivedDraft.getByRole('button',{name:'Ouvrir l’éditeur de Fenêtre glissante',exact:true}).click();
    await expect(arrivedDraft.getByText('Brouillon récupéré, non enregistré.',{exact:true})).toBeVisible();
    await expect(arrivedDraft.getByLabel('Définition courte',{exact:true})).toHaveValue('Saisie locale non enregistrée');
    await expect(arrivedDraft.getByLabel('Nom de la notion',{exact:true})).toHaveValue('Fenêtre glissante');
    await arrivedDraft.getByRole('button',{name:'Reprendre l’enregistrement',exact:true}).click();
    await expect(arrivedDraft.getByText('Enregistré.',{exact:true})).toBeVisible();
    const saved=(await json(notionsOf(arrival)+'/'+drafted.id,200)).notion;
    assert.deepEqual([saved.revision,saved.name,saved.definition],[3,'Fenêtre glissante','Saisie locale non enregistrée']);
    assert.deepEqual(await draftKeys(),[],'A saved draft is cleared.');
    console.log('Chrome E1-US07 notions : révision relue (liste et formulaire périmés), 503 incertain sans rejeu, brouillon de session réel repris à destination.');

    // Cross-course, in another domain: tag, link and reading mark follow the notion; a course-scoped tag blocks the move.
    const farDomain=await createDomain('Arrivée de notions '+nameSuffix);
    const farCourse=await createCourse(farDomain,'Cours synthétique d’arrivée');
    const farPath=endpoint(farDomain.id,farCourse.id);
    const farSection=await makeNode(farPath,'section',(await makeNode(farPath,'chapter',(await makeNode(farPath,'module',farCourse.id,'Transport')).id,'Garanties')).id,'Livraison exacte');
    const farNotions=courseRoot(farDomain.id)+'/'+farCourse.id+'/sections/'+farSection.id+'/notions';
    const traveller=(await json(notionsOf(departure),201,'POST',{name:'Déduplication'})).notion;
    await json('/api/tag-associations/notion/'+traveller.id+'/'+notionTag.id+tagQuery(departure),200,'PUT');
    await json(notionsOf(departure)+'/'+traveller.id+'/links',201,'POST',{target:{...refAt(departure),notionId:neighbour.id},relation:'related'});
    await json(notionsOf(departure)+'/'+traveller.id+'/reading-mark',200,'PATCH',{read:true,expectedRevision:0});
    const courseTag=(await json('/api/tags',201,'POST',{label:'Propre au cours '+nameSuffix,scope:{kind:'course',domainId:notionDomain.id,courseId:notionCourse.id}})).tag;
    await json('/api/tag-associations/notion/'+traveller.id+'/'+courseTag.id+tagQuery(departure),200,'PUT');
    await page.goto(web+'/domains?domainId='+notionDomain.id+'&courseId='+notionCourse.id);
    await sectionRow(departure).getByRole('button',{name:/^Section \d+ :/}).click();
    await item(departure,'Déduplication').getByRole('button',{name:'Déplacer la notion : Déduplication',exact:true}).click();
    const farForm=sectionRow(departure).getByRole('form',{name:'Déplacer la notion Déduplication',exact:true});
    await farForm.getByLabel('Cours de destination',{exact:true}).selectOption(farDomain.id+'/'+farCourse.id);
    await farForm.getByLabel('Nouvel emplacement',{exact:true}).selectOption(farSection.id);
    const farLabel=farDomain.name+' › '+farCourse.name+' › Transport › Garanties › Livraison exacte';
    await expect(farForm.getByText('Nouvel emplacement : '+farLabel+'.',{exact:true})).toBeVisible();
    // A course-scoped tag cannot follow: the move is refused, nothing changes, and the tag is named.
    await farForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(farForm.getByRole('alert').filter({hasText:'Propre au cours '+nameSuffix})).toBeVisible();
    assert.equal((await json(notionsOf(departure)+'/'+traveller.id,200)).notion.sectionId,departure.id,'A refused cross-course move writes nothing.');
    await json('/api/tag-associations/notion/'+traveller.id+'/'+courseTag.id+tagQuery(departure),200,'DELETE');
    await farForm.getByRole('button',{name:'Confirmer le déplacement',exact:true}).click();
    await expect(sectionRow(departure).getByText('Notion « Déduplication » déplacée vers '+farLabel+'.',{exact:true})).toBeVisible();
    await expect(item(departure,'Déduplication')).toHaveCount(0);
    const farAt=farNotions+'/'+traveller.id;
    assert.equal((await json(farAt,200)).notion.id,traveller.id);
    assert.deepEqual((await json('/api/tag-associations/notion/'+traveller.id+'?domainId='+farDomain.id+'&courseId='+farCourse.id+'&sectionId='+farSection.id,200)).tags.map(tag=>tag.id),[notionTag.id]);
    assert.deepEqual((await json(farAt+'/links',200)).links.map(item=>[item.relation,item.target.notionId]),[['related',neighbour.id]]);
    assert.equal((await json(farAt+'/learning-evidence',200)).reading.status,'read');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('Chrome E1-US07 notions : déplacement vers un cours d’un autre domaine, tag de cours bloquant nommé, tag global, lien et lecture conservés.');
    }




  }finally{await session.close();await browser.close();}
}
await apiChecks();
if(process.env.KNOWLEDGE_ACCEPTANCE_API_ONLY!=='1')await browserChecks();
