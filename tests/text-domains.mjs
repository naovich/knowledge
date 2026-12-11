/*
 * Run against a disposable loopback Knowledge instance connected to native S1.
 * KNOWLEDGE_ACCEPTANCE_API_ONLY=1 runs API checks without the frontend.
 * KNOWLEDGE_ORIGIN/KNOWLEDGE_API_ORIGIN, CHROMIUM_PATH and KNOWLEDGE_DOMAINS_PATH
 * override the usual local defaults.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const loopback=value=>{
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
};
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const root='/api/domains',sources='/api/sources',suffix=randomUUID().slice(0,8);
const domainPath=process.env.KNOWLEDGE_DOMAINS_PATH??'/domains';
assert(/^\/[a-z\x2f-]*$/i.test(domainPath));
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const request=(path,method='GET',body)=>fetch(api+path,{
  method,redirect:'error',signal:AbortSignal.timeout(timeout),
  ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
});
async function json(path,status,method,body){
  const result=await request(path,method,body);
  assert.equal(result.status,status,method+' '+path+' returned '+result.status);
  return result.json();
}

const raw='  Été et idées 🧪 : résumé d’astronomie.\r\n\r\nDeuxième bloc : l’écologie explique les saisons.  \r\n';
const textTitle='Source texte astronomique '+suffix;
const domainContext='Cours synthétique '+suffix;
async function textApi(){
  const blank=await json(sources+'/text',400,'POST',{text:' \r\n '});
  assert.equal(blank.error.code,'EMPTY_TEXT');
  const {source}=await json(sources+'/text',201,'POST',{title:textTitle,context:domainContext,text:raw});
  assert.equal(source.kind,'text');
  assert.equal(source.title,textTitle);
  assert.equal(source.context,domainContext);
  assert.equal(source.status,'ready');
  const original=await request(sources+'/'+source.id+'/original');
  assert.equal(original.status,200);
  assert.match(original.headers.get('content-type')??'',/^text\/plain;\s*charset=utf-8$/i);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(raw,'utf8'));
  const detail=(await json(sources+'/'+source.id,200)).source;
  assert.deepEqual(detail.prepared,source.prepared,'The same prepared blocks are served on a fresh GET');
  const {fullText,blocks}=detail.prepared??{};
  assert(fullText?.includes('Été et idées 🧪'));
  assert(fullText.includes('Deuxième bloc'));
  assert(Array.isArray(blocks)&&blocks.length>=1);
  assert.equal(new Set(blocks.map(b=>b.blockId)).size,blocks.length);
  for(const block of blocks){
    assert.match(block.blockId,/^b\d{4,}$/);
    const range=block.fullTextRange;
    assert.equal(range.unit,'character');
    assert.equal(range.format,'plain');
    assert(range.start>=0&&range.end>range.start&&range.end<=fullText.length);
    assert.equal(fullText.slice(range.start,range.end).trim(),block.text,'Offsets resolve to the S1 passage');
    assert.equal(block.sourceRef?.page,undefined,'Do not invent page refs for plain text');
  }
  console.log('API text: UTF-8/CRLF original, persisted S1 block IDs and usable character offsets.');
  return detail;
}

async function domainsApi(){
  const invalid=await json(root,400,'POST',{name:'   '});
  assert.equal(invalid.error.code,'DOMAIN_NAME_REQUIRED');
  const name='Botanique '+suffix;
  const {domain:first}=await json(root,201,'POST',{name,description:'A',goal:'Objectif A'});
  const conflict=await json(root,409,'POST',{name:name.toUpperCase(),description:'B'});
  assert.equal(conflict.error.code,'DUPLICATE_DOMAIN');
  const {domain:second}=await json(root,201,'POST',{name,description:'B',confirmDuplicate:true});
  assert.notEqual(first.id,second.id);
  const {domains}=await json(root,200);
  assert.deepEqual(domains.filter(x=>x.name===name).map(x=>x.id).sort(),[first.id,second.id].sort());
  const {domain:updated}=await json(root+'/'+first.id,200,'PATCH',{
    expectedRevision:first.revision,goal:'Nouvel objectif externe',
  });
  assert.equal(updated.revision,first.revision+1);
  const stale=await json(root+'/'+first.id,409,'PATCH',{expectedRevision:first.revision,name:'Nom obsolète'});
  assert.equal(stale.error.code,'STALE_REVISION');
  assert.equal((await json(root+'/'+first.id,200)).domain.name,name);
  assert.equal((await json(root+'/'+second.id,200)).domain.description,'B');
  console.log('API domains: invalid names rejected, explicit duplicates persist separately, stale revisions cannot overwrite.');
}

async function browserChecks(source){
  const {chromium,expect}=await import('@playwright/test');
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
    await page.goto(web+'/sources/'+source.id+'?context='+encodeURIComponent(source.context));
    await expect(page.getByRole('heading',{name:textTitle,exact:true})).toBeVisible({timeout});
    await expect(page.getByRole('heading',{name:'Texte extrait'})).toBeVisible({timeout});
    await expect(page.getByText('Deuxième bloc',{exact:false}).first()).toBeVisible({timeout});
    const textOriginal=page.getByRole('link',{name:/texte original/i});
    await expect(textOriginal).toBeVisible({timeout});
    assert.equal(new URL(await textOriginal.getAttribute('href'),web).pathname,sources+'/'+source.id+'/original');
    await page.reload();
    await expect(page.getByText('Deuxième bloc',{exact:false}).first()).toBeVisible({timeout});

    await page.goto(web+'/sources');
    await page.getByRole('button',{name:'Texte brut',exact:true}).click();
    const browserTitle='Texte collé depuis Chrome '+suffix;
    const browserText='Texte fictif à conserver.\n\nLes saisons changent.';
    await page.getByLabel(/^Texte à importer/).fill(browserText);
    await page.getByLabel(/^Titre du texte/).fill(browserTitle);
    await page.getByLabel('Contexte pédagogique').fill(domainContext);
    const imported=page.waitForResponse(r=>new URL(r.url()).pathname===sources+'/text'&&r.request().method()==='POST',{timeout});
    await page.getByRole('button',{name:'Importer le texte'}).click();
    const {source:pasted}=await (await imported).json();
    assert.equal(pasted.status,'ready');
    await expect(page.getByRole('heading',{name:browserTitle,exact:true})).toBeVisible({timeout});
    await expect(page.getByRole('link',{name:/texte original/i})).toBeVisible({timeout});
    assert.equal(await (await request(sources+'/'+pasted.id+'/original')).text(),browserText);

    await page.goto(web+domainPath);
    await expect(page.getByRole('heading',{name:'Domaines de la bibliothèque'})).toBeVisible({timeout});
    const name='Astronomie UI '+suffix;
    await page.getByRole('button',{name:'Nouveau domaine'}).click();
    const create=page.getByRole('heading',{name:'Créer un domaine',exact:true}).locator('..');
    await create.getByLabel(/^Nom du domaine/).fill('  ');
    await create.getByRole('button',{name:'Créer le domaine',exact:true}).click();
    await expect(create.getByRole('alert')).toContainText('Renseigne un nom');
    await create.getByLabel(/^Nom du domaine/).fill(name);
    await create.getByRole('button',{name:'Créer le domaine',exact:true}).click();
    const originalCard=page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})});
    await expect(originalCard).toHaveCount(1,{timeout});
    const originalDomain=(await json(root,200)).domains.find(d=>d.name===name);
    assert(originalDomain);

    await page.getByRole('button',{name:'Nouveau domaine'}).click();
    await create.getByLabel(/^Nom du domaine/).fill(name);
    await create.getByRole('button',{name:'Créer le domaine',exact:true}).click();
    const duplicate=create.getByRole('complementary',{name:'Doublon de domaine'});
    await expect(duplicate).toBeVisible({timeout});
    assert.equal((await json(root,200)).domains.filter(d=>d.name===name).length,1,'Duplicate not created without confirmation');
    await duplicate.getByRole('button',{name:'Créer quand même'}).click();
    await expect(originalCard).toHaveCount(2,{timeout});
    assert.equal(new Set((await json(root,200)).domains.filter(d=>d.name===name).map(d=>d.id)).size,2);

    const cards=originalCard;
    const card=cards.first(); // the newly created duplicate appends to the list
    const edit=card.getByRole('button',{name:'Modifier le domaine'});
    if(await edit.isVisible())await edit.click();
    const endpoint=root+'/'+originalDomain.id;
    let allow;
    const release=new Promise(resolve=>{allow=resolve;});
    const observed=page.waitForRequest(r=>new URL(r.url()).pathname===endpoint&&r.method()==='PATCH',{timeout});
    await page.route('**'+endpoint,route=>route.request().method()==='PATCH'?release.then(()=>route.continue()):route.continue(),{times:1});
    await card.getByLabel(/^Nom du domaine/).fill(name+' (modifié)');
    const edited=page.getByRole('article').filter({has:page.getByRole('heading',{name:name+' (modifié)',exact:true})});
    try {
      await observed;
      await expect(edited.locator('.domains-status')).toHaveText('Enregistrement…',{timeout});
    } finally {allow();}
    await expect(edited.locator('.domains-status')).toHaveText('Enregistré.',{timeout});
    const {domain:saved}=await json(endpoint,200);
    assert.equal(saved.name,name+' (modifié)');

    await json(endpoint,200,'PATCH',{expectedRevision:saved.revision,description:'Modification externe contrôlée'});
    const goal=edited.getByLabel(/^Objectif général/);
    await goal.fill('Saisie locale conservée');
    await expect(edited.locator('.domains-status')).toContainText('Conflit',{timeout});
    await expect(edited.getByRole('alert')).toContainText('Ce domaine a été modifié ailleurs.');
    await expect(goal).toHaveValue('Saisie locale conservée');
    assert.equal((await json(endpoint,200)).domain.description,'Modification externe contrôlée');
    // A real server conflict must persist across a page reload without a silent retry.
    const writes=[];
    page.on('request',req=>{if(new URL(req.url()).pathname===endpoint&&req.method()==='PATCH')writes.push(req.postDataJSON());});
    await page.reload();
    await expect(edited.locator('.domains-status')).toContainText('Conflit',{timeout});
    await expect(goal).toHaveValue('Saisie locale conservée');
    await expect(edited.getByText('Modification externe contrôlée',{exact:true})).toBeVisible({timeout});
    assert.equal(writes.length,0);
    assert.equal((await json(endpoint,200)).domain.goal,saved.goal);
    await edited.getByRole('button',{name:'Réappliquer mes modifications'}).click();
    await expect(edited.locator('.domains-status')).toHaveText('Enregistré.',{timeout});
    const {domain:reconciled}=await json(endpoint,200);
    assert.equal(reconciled.description,'Modification externe contrôlée');
    assert.equal(reconciled.goal,'Saisie locale conservée');
    const courses=edited.getByRole('region',{name:'Cours de '+reconciled.name});
    await expect(courses.getByText('Aucun cours dans ce domaine.')).toBeVisible({timeout});
    await courses.getByRole('button',{name:'Nouveau cours'}).click();
    const form=courses.getByRole('form',{name:'Créer un cours'});
    await form.getByLabel(/^Nom du cours/).fill('Optique fictive');
    await form.getByRole('button',{name:'Créer le cours'}).click();
    await expect(form.getByRole('alert')).toContainText(/niveau/i,{timeout});
    await form.getByLabel(/^Niveau cible/).selectOption('beginner');
    await form.getByRole('button',{name:'Créer le cours'}).click();
    await expect(courses.getByRole('heading',{name:'Optique fictive'})).toBeVisible({timeout});
    await expect(courses.getByText(/Niveau cible :.*Débutant/)).toBeVisible({timeout});
    const courseEndpoint=endpoint+'/courses';
    const {courses:createdCourses}=await json(courseEndpoint,200);
    assert.equal(createdCourses.length,1);
    assert.equal(createdCourses[0].domainId,originalDomain.id);
    await courses.getByRole('button',{name:'Nouveau cours'}).click();
    await form.getByLabel(/^Nom du cours/).fill('Optique fictive');
    await form.getByLabel(/^Niveau cible/).selectOption('expert');
    await form.getByRole('button',{name:'Créer le cours'}).click();
    await expect(form.getByRole('alert')).toContainText(/porte déjà ce nom/i,{timeout});
    assert.equal((await json(courseEndpoint,200)).courses.length,1);
    // Lose the first response during same-tab navigation; restore into a deliberately idle editor.
    const localDescription='Brouillon récupéré après navigation';
    const writesBeforePending=writes.length;
    const pending=page.waitForRequest(r=>new URL(r.url()).pathname===endpoint&&r.method()==='PATCH',{timeout});
    void pending.catch(()=>{});
    let cancelPending;
    const pendingGate=new Promise(resolve=>{cancelPending=resolve;});
    await page.route('**'+endpoint,route=>route.request().method()==='PATCH'?pendingGate.then(()=>route.abort().catch(()=>{})):route.continue(),{times:1});
    await edited.getByLabel(/^Description \(facultative\)$/).fill(localDescription);
    try{
      await pending;
      await page.goto(web+'/sources/'+source.id+'?context='+encodeURIComponent(source.context));
    }finally{cancelPending();}
    await page.goto(web+domainPath);
    await expect(edited.locator('.domains-status')).toHaveText('Brouillon récupéré, non enregistré.',{timeout});
    await expect(edited.getByLabel(/^Description \(facultative\)$/)).toHaveValue(localDescription);
    assert.equal(writes.length,writesBeforePending+1,'No replay when restoring an interrupted save');
    assert.equal((await json(endpoint,200)).domain.description,'Modification externe contrôlée');
    await edited.getByRole('button',{name:'Reprendre l’enregistrement',exact:true}).click();
    await expect(edited.locator('.domains-status')).toHaveText('Enregistré.',{timeout});
    assert.equal((await json(endpoint,200)).domain.description,localDescription);

    const collisionName='Nom déjà utilisé '+suffix;
    const {domain:other}=await json(root,201,'POST',{name:collisionName});
    await edited.getByLabel(/^Nom du domaine/).fill(collisionName);
    const collision=page.getByRole('article').filter({has:page.getByRole('complementary',{name:'Doublon de domaine à la modification'})});
    await expect(collision.getByRole('alert')).toContainText(collisionName,{timeout});
    const rejected=writes.at(-1);
    assert.equal(rejected.confirmDuplicate,undefined);
    assert.equal((await json(endpoint,200)).domain.name,reconciled.name);
    await collision.getByRole('button',{name:'Conserver ce nom malgré le doublon',exact:true}).click();
    await expect.poll(async()=>(await json(endpoint,200)).domain.name,{timeout}).toBe(collisionName);
    assert.equal(writes.at(-1).confirmDuplicate,true);
    assert.equal(writes.at(-1).expectedRevision,rejected.expectedRevision);
    assert.deepEqual((await json(root,200)).domains.filter(item=>item.name===collisionName).map(item=>item.id).sort(),[originalDomain.id,other.id].sort());
    console.log('Browser: persisted text, duplicate creation/rename, safe autosave recovery, course level and same-domain duplicate.');
  }finally{await session.close();await browser.close();}
}
const source=await textApi();
await domainsApi();
if(process.env.KNOWLEDGE_ACCEPTANCE_API_ONLY!=='1')await browserChecks(source);
