import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeDomainStore } from '../src/domains.ts';
import { makeCourseStore } from '../src/courses.ts';
import { makeCourseStructureStore } from '../src/course-structure.ts';
import { handleNotionRequest, makeNotionStore, type Notion } from '../src/notions.ts';
import { ApiError } from '../src/model.ts';

const expectError = (status: number, code: string) =>
  (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-notion-test-'));
  const cleanup = () => rm(root, { force: true, recursive: true });
  try {
    const domains = await makeDomainStore(root);
    const courses = await makeCourseStore(root, domains.get);
    const structure = await makeCourseStructureStore(root, async (d,c)=>{
      const course=(await courses.list(d)).find(course=>course.id===c);
      if(!course)throw new ApiError(404,'COURSE_NOT_FOUND','Cours absent.');
      return course;
    }, async () => { throw new Error('unused'); });
    const domain=await domains.create({ name:'Sciences' });
    const course=await courses.create(domain.id,{name:'Physique',level:'beginner'});
    const module=await structure.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'Forces'});
    const chapter=await structure.create(domain.id,course.id,{kind:'chapter',parentId:module.id,name:'Mouvement'});
    const section=await structure.create(domain.id,course.id,{kind:'section',parentId:chapter.id,name:'Vecteurs'});
    const other=await structure.create(domain.id,course.id,{kind:'section',parentId:chapter.id,name:'Normes'});
    const requireSection=async(d:string,c:string,s:string)=>{
      const node=(await structure.list(d,c)).find(n=>n.id===s&&n.kind==='section');
      if(!node)throw new ApiError(404,'SECTION_NOT_FOUND','Section absente.');
      return node;
    };
    const scope=[domain.id,course.id,section.id] as const;
    return {root,scope,store:await makeNotionStore(root,requireSection),requireSection,cleanup,domain,course,module,chapter,section,other};
  } catch(error) { await cleanup(); throw error; }
}

test('creates a minimal notion only under its existing section and restores it from private storage',async()=>{
  const {root,scope,store,requireSection,cleanup,domain,course,chapter,other}=await fixture();
  try {
    assert.deepEqual(await store.list(...scope),[]);
    await assert.rejects(store.create(domain.id,course.id,chapter.id,{name:'Incorrect'}),
      expectError(404,'SECTION_NOT_FOUND'));
    await assert.rejects(store.create(...scope,{name:' \t '}),expectError(400,'NOTION_NAME_REQUIRED'));
    const notion=await store.create(...scope,{name:'  Énergie  '});
    assert.equal(notion.name,'Énergie');
    assert.equal(notion.sectionId,scope[2]);
    assert.equal(notion.revision,1);
    assert.deepEqual(notion.blocks,[]);
    assert.deepEqual(notion.sources,[]);
    await assert.rejects(store.create(...scope,{name:'E\u0301NERGIE'}),expectError(409,'DUPLICATE_NOTION'));

    const otherScope=[domain.id,course.id,other.id] as const;
    const distinct=await store.create(...otherScope,{name:'Énergie'});
    assert.notEqual(distinct.id,notion.id);
    await assert.rejects(store.get(...otherScope,notion.id),expectError(404,'NOTION_NOT_FOUND'));
    const restored=await makeNotionStore(root,requireSection);
    assert.deepEqual(await restored.list(...scope),[notion]);
    const dir=join(root,'notions');
    assert.equal((await lstat(dir)).mode & 0o777,0o700);
    const entries=await readdir(dir);
    assert.equal(entries.length,2);
    for(const entry of entries)assert.equal((await lstat(join(dir,entry))).mode & 0o777,0o600);
  } finally { await cleanup(); }
});

test('round-trips the seven rich block types in user order and stores provenance as safe text',async()=>{
  const {scope,store,cleanup}=await fixture();
  try {
    const notion=await store.create(...scope,{name:'Énergie'});
    const blocks=[
      {kind:'heading',text:'Introduction'},{kind:'subheading',text:'Définition'},
      {kind:'paragraph',text:' Un paragraphe \n sur deux lignes. '},{kind:'list',items:['premier','second']},
      {kind:'example',text:'Un exemple'},{kind:'caution',text:'Attention'},{kind:'quote',text:'Un extrait'},
    ] as const;
    const sources=[
      {kind:'web',label:'Source externe',url:'https://example.test/guide',locator:'Chapitre 2'},
      {kind:'book',label:'Livre physique',locator:'p. 10'},
      {kind:'ai',label:'Explication générée par IA'},
    ];
    const saved=await store.update(...scope,notion.id,{expectedRevision:1,title:'Cours',
      definition:'Définition',explanation:'Détail',example:'Illustration',caution:'Point sensible',blocks,sources});
    assert.equal(saved.revision,2);
    assert.deepEqual(saved.blocks,blocks);
    assert.deepEqual(saved.sources,sources);
    assert.deepEqual(await store.get(...scope,notion.id),saved);
    const reordered=await store.update(...scope,notion.id,{expectedRevision:2,blocks:[...blocks].reverse()});
    assert.deepEqual(reordered.blocks,[...blocks].reverse());
    assert.equal(reordered.id,notion.id);
    assert.deepEqual(await store.list(...scope),[reordered]);

    for(const url of ['javascript:alert(1)','file:///tmp/x','https://user:pass@example.test/secret','//example.test/']) {
      await assert.rejects(store.update(...scope,notion.id,{expectedRevision:3,sources:[{kind:'web',label:'Invalide',url}]}),
        expectError(400,'INVALID_NOTION_FIELDS'));
    }
    await assert.rejects(store.update(...scope,notion.id,{expectedRevision:3,blocks:[{kind:'html',text:'<marquee>Non</marquee>'}]}),
      expectError(400,'INVALID_NOTION_FIELDS'));
    assert.deepEqual(await store.get(...scope,notion.id),reordered);
  } finally { await cleanup(); }
});

test('serializes competing writes and rejects stale edits without losing the winner',async()=>{
  const {root,scope,store,requireSection,cleanup}=await fixture();
  try {
    const peer=await makeNotionStore(root,requireSection);
    const creates=await Promise.allSettled([store.create(...scope,{name:'Vecteur'}),peer.create(...scope,{name:'VECTEUR'})]);
    assert.equal(creates.filter(outcome=>outcome.status==='fulfilled').length,1);
    const duplicate=creates.find(outcome=>outcome.status==='rejected');
    assert(duplicate&&expectError(409,'DUPLICATE_NOTION')(duplicate.reason));
    const [notion]=await store.list(...scope);
    assert(notion);
    const edits=await Promise.allSettled([
      store.update(...scope,notion.id,{expectedRevision:1,definition:'Première révision'}),
      peer.update(...scope,notion.id,{expectedRevision:1,blocks:[{kind:'paragraph',text:'Autre essai'}]}),
    ]);
    const applied=edits.find(outcome=>outcome.status==='fulfilled');
    const conflict=edits.find(outcome=>outcome.status==='rejected');
    assert(applied&&conflict&&expectError(409,'STALE_REVISION')(conflict.reason));
    assert.deepEqual(await peer.get(...scope,notion.id),applied.value);
    await assert.rejects(peer.update(...scope,notion.id,{definition:'Pas de révision'}),expectError(400,'INVALID_NOTION_FIELDS'));
    await assert.rejects(peer.update(...scope,notion.id,{expectedRevision:2,name:' ',definition:'Non enregistré'}),
      expectError(400,'NOTION_NAME_REQUIRED'));
    assert.deepEqual(await peer.update(...scope,notion.id,{expectedRevision:2,name:applied.value.name}),applied.value);
  } finally { await cleanup(); }
});

test('serves collection and item endpoints, rejecting stale and oversized bodies',async()=>{
  const {store,scope,other,cleanup}=await fixture();
  const server=createServer((req,res)=>{
    req.on('error',()=>{});
    void handleNotionRequest(req,res,store).then(handled=>{ if(!handled)res.writeHead(404).end(); }).catch((error:unknown)=>{
      if(!(error instanceof ApiError)){ res.writeHead(500).end(); return; }
      res.writeHead(error.status,{'content-type':'application/json',connection:'close'});
      res.end(JSON.stringify({error:{code:error.code,message:error.message}}));
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const endpoint='/api/domains/'+scope[0]+'/courses/'+scope[1]+'/sections/'+scope[2]+'/notions';
    const call=(method:string,path:string,data?:unknown)=>fetch(base+path,{method,
      ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
    });
    assert.deepEqual(await (await call('GET',endpoint)).json(),{notions:[]});
    const made=await call('POST',endpoint,{name:'Force'});
    assert.equal(made.status,201);
    assert.equal(made.headers.get('cache-control'),'no-store');
    const {notion}=await made.json() as {notion:Notion};
    const item=endpoint+'/'+notion.id;
    assert.equal((await call('PATCH',item,{expectedRevision:1,definition:'Grandeur vectorielle'})).status,200);
    const stale=await call('PATCH',item,{expectedRevision:1,definition:'Périmée'});
    assert.equal(stale.status,409);
    assert.equal((await stale.json() as {error:{code:string}}).error.code,'STALE_REVISION');
    assert.equal((await (await call('GET',item)).json() as {notion:Notion}).notion.definition,'Grandeur vectorielle');
    assert.equal((await call('GET',item.replace(scope[2],other.id))).status,404);
    assert.equal((await call('POST',endpoint,{name:'x'.repeat(512*1024)})).status,413);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await cleanup();
  }
});

test('model-plan notions retain exact server provenance and replay without overwriting existing work',async()=>{
  const {root,scope,store,requireSection,cleanup}=await fixture();
  try {
    const origin={kind:'s3-model-plan' as const,adoptionKey:'a'.repeat(64),refs:[
      {sourceId:'00000000-0000-0000-0000-000000000001',blockId:'b0001',preparedVersion:'b'.repeat(64)}]};
    const input={name:'Gradient',title:'Gradient',definition:'Définition proposée'};
    const abort=async()=>{throw new ApiError(409,'PLAN_NOTION_CHANGED','Les références ont changé.');};
    await assert.rejects(store.createFromModelPlan(...scope,input,origin,abort),expectError(409,'PLAN_NOTION_CHANGED'));
    assert.deepEqual(await store.list(...scope),[]);
    await assert.rejects(store.create(...scope,{...input,planOrigin:origin}),expectError(400,'INVALID_NOTION_FIELDS'));
    const guard=async()=>{};
    const results=await Promise.all([store.createFromModelPlan(...scope,input,origin,guard),
      store.createFromModelPlan(...scope,input,origin,guard)]);
    assert.equal(results.filter(x=>x.replayed).length,1);
    const id=results[0]!.notion.id;
    assert.equal(results[1]!.notion.id,id);
    assert.deepEqual(results[0]!.notion.planOrigin,origin);
    const manual=await store.update(...scope,id,{expectedRevision:1,definition:'Définition relue'});
    const restored=await makeNotionStore(root,requireSection);
    const replay=await restored.createFromModelPlan(...scope,input,origin,guard);
    assert.deepEqual(replay,{notion:manual,replayed:true});
    await assert.rejects(restored.createFromModelPlan(...scope,input,{...origin,adoptionKey:'c'.repeat(64)},guard),
      expectError(409,'DUPLICATE_NOTION'));
    assert.deepEqual(await restored.list(...scope),[manual]);
  } finally { await cleanup(); }
});

test('persists an explicit practical case and removes it by revision without changing the existing notion', async()=>{
  const {root,scope,store,requireSection,cleanup}=await fixture();
  try {
    const authored={
      context:'L’accélération varie entre deux mesures consécutives.',
      instruction:'Explique comment tu vérifierais les mesures.',
      criteria:['Proposer une vérification concrète','Identifier une hypothèse alternative'],
      referenceAnswer:'Comparer les horodatages avant de refaire les mesures avec une seconde méthode.',
    };
    const notion=await store.create(...scope,{name:'Vérification',definition:'Définition conservée.',practicalCase:authored});
    const old=await store.create(...scope,{name:'Notion préexistante'});
    assert.equal('practicalCase' in old,false);
    const restored=await makeNotionStore(root,requireSection);
    assert.deepEqual((await restored.get(...scope,notion.id)).practicalCase,authored);
    await assert.rejects(restored.update(...scope,notion.id,{expectedRevision:1,practicalCase:{...authored,criteria:[authored.referenceAnswer]}}),
      expectError(400,'INVALID_NOTION_FIELDS'));
    const updated=await restored.update(...scope,notion.id,{expectedRevision:1,practicalCase:null});
    assert.equal(updated.definition,'Définition conservée.');
    assert.equal(updated.practicalCase,null);
    assert.equal(updated.revision,2);
    assert.deepEqual(await store.get(...scope,notion.id),updated);
  } finally { await cleanup(); }
});

test('lists notions in the order they were added, also from a file written newest first',async()=>{
  const {root,scope,store,requireSection,cleanup}=await fixture();
  try {
    for(const name of ['Photosynthèse','Chloroplaste','Chlorophylle']){
      await store.create(...scope,{name});
      await new Promise(done=>setTimeout(done,2));
    }
    const names=async(from=store)=>(await from.list(...scope)).map(notion=>notion.name);
    assert.deepEqual(await names(),['Photosynthèse','Chloroplaste','Chlorophylle']);
    const file=join(root,'notions',scope.join('-')+'.json');
    const saved=JSON.parse(await readFile(file,'utf8'));
    await writeFile(file,JSON.stringify({...saved,notions:saved.notions.reverse()}),{mode:0o600});
    assert.deepEqual(await names(await makeNotionStore(root,requireSection)),['Photosynthèse','Chloroplaste','Chlorophylle']);
  } finally { await cleanup(); }
});
