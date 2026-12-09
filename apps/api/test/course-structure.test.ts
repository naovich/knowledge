import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { handleCourseStructureRequest, makeCourseStructureStore, type StructureNode } from '../src/course-structure.ts';
import { makeDomainStore } from '../src/domains.ts';
import { makeCourseStore } from '../src/courses.ts';
import { ApiError } from '../src/model.ts';

const expectError = (status: number, code: string) =>
  (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;
const preparedVersion = 'a'.repeat(64);
const resolveReferences = async (sourceId:string,blockIds:readonly string[]) =>
  blockIds.map(blockId=>({sourceId,blockId,sourceName:'Source canonique',page:7,preparedVersion}));

async function fixture(resolver = resolveReferences) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-structure-test-'));
  const cleanup = () => rm(root, { force: true, recursive: true });
  try {
    const domains = await makeDomainStore(root);
    const courses = await makeCourseStore(root, domains.get);
    const requireCourse = async (domainId: string, courseId: string) => {
      const match = (await courses.list(domainId)).find(course => course.id === courseId);
      if (!match) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
      return match;
    };
    const domain = await domains.create({ name: 'Sciences' });
    const another = await domains.create({ name: 'Lettres' });
    return { root, domain, another, store: await makeCourseStructureStore(root, requireCourse, resolver), requireCourse, cleanup,
      course: await courses.create(domain.id, { name: 'Physique', level: 'beginner' }),
      siblingCourse: await courses.create(domain.id, { name: 'Chimie', level: 'intermediate' }),
    };
  } catch (error) { await cleanup(); throw error; }
}

test('applies a confirmed topic skeleton atomically without inventing provenance or duplicates',async()=>{
  const {root,store,domain,course,siblingCourse,requireCourse,cleanup}=await fixture(async()=>{throw new Error('No source may be read');});
  try{
    const manual=await store.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'Module existant'});
    const before=await store.snapshot(domain.id,course.id);
    const input={confirm:true,courseId:course.id,courseRevision:course.revision,expectedStructureRevision:before.structureRevision,
      title:'Titre relu',targetLevel:'intermediate',modules:[{name:'Module proposé',chapters:[{name:'Chapitre relu',description:'Objectif du chapitre'}]}]};
    await assert.rejects(store.applyTopicSkeleton(domain.id,course.id,{...input,confirm:false}),expectError(400,'INVALID_STRUCTURE_FIELDS'));
    await assert.rejects(store.applyTopicSkeleton(domain.id,siblingCourse.id,input),expectError(400,'INVALID_STRUCTURE_FIELDS'));
    await assert.rejects(store.applyTopicSkeleton(domain.id,course.id,{...input,courseRevision:999}),expectError(409,'TOPIC_COURSE_CHANGED'));
    await assert.rejects(store.applyTopicSkeleton(domain.id,course.id,{...input,expectedStructureRevision:0}),expectError(409,'STALE_STRUCTURE_REVISION'));
    await assert.rejects(store.applyTopicSkeleton(domain.id,course.id,{...input,modules:[{name:'Module proposé',chapters:[{name:'x',description:'',refs:[]}]}]}),
      expectError(400,'INVALID_STRUCTURE_FIELDS'));
    assert.deepEqual(await store.snapshot(domain.id,course.id),before);
    const results=await Promise.all([store.applyTopicSkeleton(domain.id,course.id,input),store.applyTopicSkeleton(domain.id,course.id,input)]);
    assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
    assert.deepEqual(results[0]!.nodes,results[1]!.nodes);
    assert.deepEqual(results[0]!.nodes.map(n=>[n.kind,n.name,n.origin]),
      [['module','Module proposé',{kind:'local-topic-skeleton',targetLevel:'intermediate',refs:[]}],
       ['chapter','Chapitre relu',{kind:'local-topic-skeleton',targetLevel:'intermediate',refs:[]}]]);
    const reopen=await makeCourseStructureStore(root,requireCourse,async()=>{throw new Error('No source may be read');});
    const saved=await reopen.snapshot(domain.id,course.id);
    assert.equal(saved.structureRevision,before.structureRevision+1);
    assert.deepEqual(saved.nodes,[manual,...results[0]!.nodes]);
    assert.equal((await reopen.applyTopicSkeleton(domain.id,course.id,input)).replayed,true);
  }finally{await cleanup();}
});

test('creates an ordered, partial course without auto-creating children', async () => {
  const {root, store, domain, course, requireCourse, cleanup}=await fixture();
  try {
    assert.deepEqual(await store.list(domain.id, course.id), []);
    const create = (kind: StructureNode['kind'], parentId: string, name: string) =>
      store.create(domain.id, course.id, { kind, parentId, name });
    const a=await create('module',course.id,'  Étape initiale  ');
    assert.equal(a.name,'Étape initiale');
    assert.deepEqual(await store.list(domain.id,course.id),[a]);
    const b=await create('module',course.id,'Étape initiale');
    assert.equal(b.position,1);
    assert.notEqual(a.id,b.id);
    const chapter=await create('chapter',a.id,'Sous-thème');
    const section=await create('section',chapter.id,'Première section');
    assert.equal(section.goal,'');
    assert.equal(chapter.position,0);
    assert.equal(section.position,0);
    const reopened=await makeCourseStructureStore(root,requireCourse,resolveReferences);
    assert.deepEqual(await reopened.list(domain.id,course.id),[a, chapter, section, b]);
    const dir=join(root,'course-structure');
    const snapshot=domain.id+'-'+course.id+'.json';
    assert.deepEqual(await readdir(dir),[snapshot]);
    assert.equal((await lstat(dir)).mode & 0o777, 0o700);
    assert.equal((await lstat(join(dir,snapshot))).mode & 0o777, 0o600);
  } finally { await cleanup(); }
});

test('rejects invalid nesting, blank names and cross-course parents without mutations', async () => {
  const {store, domain, another, course, siblingCourse, cleanup}=await fixture();
  try {
    const module=await store.create(domain.id,course.id,{ kind:'module',parentId:course.id,name:'Énergie',goal:'Comprendre' });
    const outside=await store.create(domain.id,siblingCourse.id,{ kind:'module',parentId:siblingCourse.id,name:'Réactions' });
    const chapter=await store.create(domain.id,course.id,{ kind:'chapter',parentId:module.id,name:'Mouvement',goal:'Expliquer' });
    await assert.rejects(store.create(domain.id,course.id,{ kind:'chapter',parentId:course.id,name:'Pas de module' }),
      expectError(400,'INVALID_STRUCTURE_PARENT'));
    await assert.rejects(store.create(domain.id,course.id,{ kind:'section',parentId:module.id,name:'Pas de chapitre' }),
      expectError(400,'INVALID_STRUCTURE_PARENT'));
    await assert.rejects(store.create(domain.id,course.id,{ kind:'chapter',parentId:outside.id,name:'Autre cours' }),
      expectError(400,'INVALID_STRUCTURE_PARENT'));
    await assert.rejects(store.create(domain.id,course.id,{ kind:'section',parentId:chapter.id,name:'Avec objectif',goal:'Non' }),
      expectError(400,'INVALID_STRUCTURE_FIELDS'));
    await assert.rejects(store.create(domain.id,course.id,{ kind:'section',parentId:chapter.id,name:'  ' }),
      expectError(400,'STRUCTURE_NAME_REQUIRED'));
    await assert.rejects(store.create(domain.id,course.id,{ kind:'notion',parentId:chapter.id,name:'Hors story' }),
      expectError(400,'INVALID_STRUCTURE_FIELDS'));
    await assert.rejects(store.list(another.id,course.id),expectError(404,'COURSE_NOT_FOUND'));
    assert.deepEqual(await store.list(domain.id,course.id),[module,chapter]);
  } finally { await cleanup(); }
});

test('enforces compare-and-set on sibling permutations while preserving descendants', async () => {
  const {root, store, domain, course, requireCourse, cleanup}=await fixture();
  try {
    const a=await store.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'A'});
    const b=await store.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'B'});
    const c=await store.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'C'});
    const child=await store.create(domain.id,course.id,{kind:'chapter',parentId:b.id,name:'Enfant'});
    const peer=await makeCourseStructureStore(root,requireCourse,resolveReferences);
    const baseline=[a.id,b.id,c.id];
    await assert.rejects(store.reorder(domain.id,course.id,{parentId:course.id,order:[b.id,child.id,c.id],expectedOrder:baseline}),
      expectError(400,'INVALID_STRUCTURE_FIELDS'));
    await assert.rejects(store.reorder(domain.id,course.id,{parentId:course.id,order:[a.id,a.id,c.id],expectedOrder:baseline}),
      expectError(400,'INVALID_STRUCTURE_FIELDS'));

    const operations=await Promise.allSettled([
      store.reorder(domain.id,course.id,{parentId:course.id,order:[c.id,a.id,b.id],expectedOrder:baseline}),
      peer.reorder(domain.id,course.id,{parentId:course.id,order:[b.id,c.id,a.id],expectedOrder:baseline}),
    ]);
    const applied=operations.find(outcome=>outcome.status==='fulfilled');
    const conflict=operations.find(outcome=>outcome.status==='rejected');
    assert(applied && conflict && expectError(409,'STALE_ORDER')(conflict.reason));
    const tree=await peer.list(domain.id,course.id);
    assert.deepEqual(tree,applied.value);
    const rootSiblings=tree.filter(node=>node.parentId===course.id);
    assert.deepEqual(rootSiblings.map(node=>node.position),[0,1,2]);
    assert.deepEqual(tree[tree.findIndex(node=>node.id===b.id)+1],child);

    await peer.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'Nouveau'});
    const staleExpected=rootSiblings.map(node=>node.id);
    await assert.rejects(store.reorder(domain.id,course.id,{parentId:course.id,order:staleExpected,expectedOrder:staleExpected}),
      expectError(409,'STALE_ORDER'));
  } finally { await cleanup(); }
});

test('serves the local structure endpoint and keeps course scopes separate', async () => {
  const {store, domain, another, course, cleanup}=await fixture();
  const server=createServer((req,res)=>{
    req.on('error',()=>{});
    void handleCourseStructureRequest(req,res,store).then(handled=>{
      if(!handled)res.writeHead(404).end();
    }).catch((error: unknown)=>{
      if(!(error instanceof ApiError)){ res.writeHead(500).end(); return; }
      res.writeHead(error.status,{'content-type':'application/json',connection:'close'});
      res.end(JSON.stringify({error:{code:error.code,message:error.message}}));
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const endpoint='/api/domains/'+domain.id+'/courses/'+course.id+'/structure';
    const call=(method:string,path:string,data?:unknown)=>fetch(base+path,{method,
      ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
    });
    assert.deepEqual(await (await call('GET',endpoint)).json(),{nodes:[],structureRevision:0});
    const response=await call('POST',endpoint,{kind:'module',parentId:course.id,name:'Vitesse'});
    assert.equal(response.status,201);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const {node}=await response.json() as {node:StructureNode};
    const ordered=await call('PATCH',endpoint+'/order',{parentId:course.id,order:[node.id],expectedOrder:[node.id]});
    assert.equal(ordered.status,200);
    assert.deepEqual(await ordered.json(),{nodes:[node]});
    const stale=await call('PATCH',endpoint+'/order',{parentId:course.id,order:[],expectedOrder:[]});
    assert.equal(stale.status,409);
    assert.equal((await stale.json() as {error:{code:string}}).error.code,'STALE_ORDER');
    assert.equal((await call('GET',endpoint.replace(domain.id,another.id))).status,404);
    assert.equal((await call('POST',endpoint,{kind:'module',parentId:course.id,name:'x'.repeat(65536)})).status,413);
    assert.deepEqual(await (await call('GET',endpoint)).json(),{nodes:[node],structureRevision:1});
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await cleanup();
  }
});

test('atomically appends a traced draft once and rejects stale or ambiguous applications', async () => {
  const sourceId='10000000-0000-4000-8000-000000000001';
  const secondSourceId='10000000-0000-4000-8000-000000000002';
  const applicationId='20000000-0000-4000-8000-000000000001';
  const resolutions:Array<{sourceId:string;blockIds:string[]}>=[];
  let resolution:'available'|'unavailable'|'mismatch'|'missing'='available';
  const resolver=async (requestedSourceId:string,requestedBlockIds:readonly string[])=>{
    resolutions.push({sourceId:requestedSourceId,blockIds:[...requestedBlockIds]});
    if(resolution==='unavailable')throw new Error('source unavailable');
    const refs=requestedBlockIds.map(blockId=>({
      sourceId:resolution==='mismatch'?'10000000-0000-4000-8000-000000000099':requestedSourceId,
      blockId,sourceName:'Nom persistant',page:9,preparedVersion,
    }));
    return resolution==='missing'?refs.slice(1):refs;
  };
  const {root, store, domain, course, requireCourse, cleanup}=await fixture(resolver);
  const input=(id=applicationId,title='Module adopté',expectedStructureRevision=1)=>({
    applicationId:id,expectedStructureRevision,draft:{
      schemaVersion:1,draftId:id,courseId:course.id,title:'Plan relu',targetLevel:'advanced',sourceIds:[sourceId,secondSourceId],
      createdAt:'2026-12-01T10:00:00.000Z',updatedAt:'2026-12-01T10:05:00.000Z',proposalKind:'deterministic-preview',
      modules:[{id:'module-local',title,description:'Description relue',basis:'deterministic',refs:[],items:[{
        id:'partie-locale',title:'Chapitre adopté',description:'Contenu relu',basis:'s1-block',
        refs:[
          {sourceId,sourceName:'Source locale',blockId:'b0001',page:2},
          {sourceId,sourceName:'Doublon local',blockId:'b0001',page:3},
          {sourceId,sourceName:'Source locale',blockId:'b0002'},
          {sourceId:secondSourceId,sourceName:'Autre source locale',blockId:'b0003'},
        ],
      }]}],
    },
  });
  try {
    const existing=await store.create(domain.id,course.id,{kind:'module',parentId:course.id,name:'Module existant'});
    assert.equal((await store.snapshot(domain.id,course.id)).structureRevision,1);
    const [first,second]=await Promise.all([
      store.applyDraft(domain.id,course.id,input()),store.applyDraft(domain.id,course.id,input()),
    ]);
    assert.deepEqual(new Set([first.replayed,second.replayed]),new Set([false,true]));
    assert.deepEqual(resolutions,[
      {sourceId,blockIds:['b0001','b0002']},{sourceId:secondSourceId,blockIds:['b0003']},
    ],'one prepared snapshot is resolved per distinct source, with unique requested block IDs');
    const snapshot=await store.snapshot(domain.id,course.id);
    assert.equal(snapshot.structureRevision,2);
    assert.equal(snapshot.nodes.length,3);
    assert.equal(snapshot.nodes[0].id,existing.id,'existing structure is not replaced');
    const canonicalRefs=[
      {sourceId,sourceName:'Nom persistant',blockId:'b0001',preparedVersion,page:9},
      {sourceId,sourceName:'Nom persistant',blockId:'b0002',preparedVersion,page:9},
      {sourceId:secondSourceId,sourceName:'Nom persistant',blockId:'b0003',preparedVersion,page:9},
    ];
    assert.deepEqual(snapshot.nodes[1].origin?.refs,canonicalRefs,
      'a module inherits unique canonical chapter provenance when it has no summary reference');
    assert.deepEqual(snapshot.nodes[2].origin?.refs,canonicalRefs,
      'browser-supplied names and pages are replaced and duplicate refs are removed');

    resolution='unavailable';
    const replay=await store.applyDraft(domain.id,course.id,input());
    assert.equal(replay.replayed,true,'an exact replay does not depend on later source availability');
    assert.equal(resolutions.length,2);
    const unavailableId='20000000-0000-4000-8000-000000000004';
    await assert.rejects(store.applyDraft(domain.id,course.id,input(unavailableId,'Source absente',2)),expectError(409,'DRAFT_SOURCE_UNAVAILABLE'));
    assert.deepEqual(await store.snapshot(domain.id,course.id),snapshot,'failed verification cannot partially append nodes');
    resolution='missing';
    const missingId='20000000-0000-4000-8000-000000000008';
    await assert.rejects(store.applyDraft(domain.id,course.id,input(missingId,'Bloc absent',2)),expectError(409,'DRAFT_SOURCE_MISMATCH'));
    assert.deepEqual(await store.snapshot(domain.id,course.id),snapshot,'a missing reference cannot partially append nodes');
    resolution='mismatch';
    const mismatchId='20000000-0000-4000-8000-000000000005';
    await assert.rejects(store.applyDraft(domain.id,course.id,input(mismatchId,'Bloc déplacé',2)),expectError(409,'DRAFT_SOURCE_MISMATCH'));
    assert.deepEqual(await store.snapshot(domain.id,course.id),snapshot);

    const staleId='20000000-0000-4000-8000-000000000002';
    await assert.rejects(store.applyDraft(domain.id,course.id,input(staleId,'Brouillon périmé',1)),expectError(409,'STALE_STRUCTURE_REVISION'));
    assert.deepEqual(await store.snapshot(domain.id,course.id),snapshot,'a stale application leaves no partial nodes');
    await assert.rejects(store.applyDraft(domain.id,course.id,input(applicationId,'Autre contenu',2)),expectError(409,'DRAFT_APPLICATION_MISMATCH'));
    const changedTimestamp=input();
    changedTimestamp.draft.updatedAt='2026-12-01T10:06:00.000Z';
    await assert.rejects(store.applyDraft(domain.id,course.id,changedTimestamp),expectError(409,'DRAFT_APPLICATION_MISMATCH'));
    const changedRevision=input();
    changedRevision.expectedStructureRevision=2;
    await assert.rejects(store.applyDraft(domain.id,course.id,changedRevision),expectError(409,'DRAFT_APPLICATION_MISMATCH'));
    const reopened=await makeCourseStructureStore(root,requireCourse,resolver);
    assert.deepEqual(await reopened.snapshot(domain.id,course.id),snapshot,'revision, idempotency and provenance survive restart');

    const unsafeId='20000000-0000-4000-8000-000000000003';
    const unsafe=input(unsafeId,'Sans origine',2);
    unsafe.draft.modules[0].items[0].refs=[];
    await assert.rejects(store.applyDraft(domain.id,course.id,unsafe),expectError(400,'INVALID_STRUCTURE_FIELDS'));
    const objectEnum=input('20000000-0000-4000-8000-000000000006','Enum objet',2) as unknown as {draft:{targetLevel:unknown}};
    objectEnum.draft.targetLevel={toString:()=> 'advanced'};
    await assert.rejects(store.applyDraft(domain.id,course.id,objectEnum),expectError(400,'INVALID_STRUCTURE_FIELDS'));
    const oversizedId=input('20000000-0000-4000-8000-000000000007','Identifiant trop long',2);
    oversizedId.draft.modules[0].id='x'.repeat(161);
    await assert.rejects(store.applyDraft(domain.id,course.id,oversizedId),expectError(400,'INVALID_STRUCTURE_FIELDS'));
    assert.deepEqual(await store.snapshot(domain.id,course.id),snapshot);
  } finally { await cleanup(); }
});
