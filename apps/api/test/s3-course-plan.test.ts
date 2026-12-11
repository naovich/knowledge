import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { DeterministicMockLearningPlanGenerator } from '../../s3/src/mock-generator.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';
import { selectS3Candidate } from '../src/s3-course-plan.ts';

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

async function syntheticData(dataDir: string) {
  const sources = await makeSourceStore(dataDir);
  const fullText = 'Bloc synthétique persistant pour le plan S3.';
  const source = await sources.create('source.txt', '', Buffer.from(fullText), { kind: 'text', title: 'Source synthétique S3' });
  await sources.save({ ...source, status: 'ready', error: undefined, prepared: {
    fullText,
    blocks: [{ blockId: 'b0001', text: fullText, sourceRef: { page: 3 },
      fullTextRange: { start: 0, end: fullText.length, unit: 'character', format: 'plain' } }],
    tableOfContents: [], processingLimits: [],
  } });
  return source.id;
}

async function course(app: Awaited<ReturnType<typeof buildApi>>) {
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: JSON.stringify(payload) });
  const domain = (await post('/api/domains', { name: 'Domaine S3 synthétique' })).json().domain;
  const created = (await post(`/api/domains/${domain.id}/courses`, { name: 'Cours S3 synthétique', level: 'advanced' })).json().course;
  return { domain, course: created, post };
}

test('course-scoped API calls the real loopback S3 mock from persisted S1 state only', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s3-course-'));
  const sourceId = await syntheticData(dataDir);
  const s3 = buildS3Service(new DeterministicMockLearningPlanGenerator());
  const address = await s3.listen({ host: '127.0.0.1', port: 0 });
  const s3Port = Number(new URL(address).port);
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off', s3Port });
  await app.ready();
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const scoped = await course(app);
  const route = `/api/domains/${scoped.domain.id}/courses/${scoped.course.id}/plan-proposals/s3-mock`;

  const capability = await app.inject({ method: 'GET', url: route, headers: { host: headers.host } });
  assert.deepEqual(capability.json(), { enabled: true, mode: 'mock', disclosure: 'S3 mock — pas une IA' });

  const rejectedText = await scoped.post(route, { sourceIds: [sourceId], targetLevel: 'advanced', text: 'contenu client interdit' });
  assert.equal(rejectedText.statusCode, 400);
  assert.equal(rejectedText.json().error.code, 'INVALID_S3_SELECTION');

  const response = await scoped.post(route, { sourceIds: [sourceId], targetLevel: 'advanced' });
  assert.equal(response.statusCode, 200, response.body);
  const proposal = response.json().proposal;
  assert.equal(proposal.proposalKind, 's3-mock-preview');
  assert.equal(proposal.executionMode, 'mock');
  assert.equal(proposal.disclosure, 'S3 mock — pas une IA');
  assert.equal(proposal.courseId, scoped.course.id);
  assert.equal(proposal.courseRevision, scoped.course.revision);
  assert.equal(proposal.targetLevel, 'advanced');
  assert.deepEqual(proposal.sourceIds, [sourceId]);
  assert.match(proposal.sourceVersions[0].preparedVersion, /^[a-f0-9]{64}$/u);
  assert.deepEqual(proposal.modules[0].items[0].refs, [{
    sourceId, sourceName: 'Source synthétique S3', blockId: 'b0001',
    preparedVersion: proposal.sourceVersions[0].preparedVersion, page: 3,
  }]);
  assert.equal(Object.hasOwn(proposal, 'draftId'), false, 'mock output must not become an appendable deterministic draft');

  const wrongCourse = await scoped.post(`/api/domains/${scoped.domain.id}/courses/00000000-0000-0000-0000-000000000000/plan-proposals/s3-mock`,
    { sourceIds: [sourceId], targetLevel: 'advanced' });
  assert.equal(wrongCourse.statusCode, 404);
  assert.equal(wrongCourse.json().error.code, 'COURSE_NOT_FOUND');
});

test('adopts a server proposal only after explicit confirmation and never duplicates or replaces course data', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s3-course-adopt-'));
  const sourceId = await syntheticData(dataDir);
  const s3 = buildS3Service(new DeterministicMockLearningPlanGenerator());
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off', s3Port });
  await app.ready();
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const scoped = await course(app);
  const root = `/api/domains/${scoped.domain.id}/courses/${scoped.course.id}`;
  const route = root + '/plan-proposals/s3-mock';
  const structure = () => app.inject({ method: 'GET', url: root + '/structure', headers: { host: headers.host } });
  const edit = (name: string) => scoped.post(root + '/structure', { kind: 'module', parentId: scoped.course.id, name });
  assert.equal((await edit('Module existant')).statusCode, 201);
  const before = (await structure()).json();
  const preview = async () => {
    const response = await scoped.post(route, { sourceIds: [sourceId], targetLevel: 'advanced' });
    assert.equal(response.statusCode, 200, response.body);
    const proposal = response.json().proposal;
    assert.equal(proposal.disclosure, 'S3 mock — pas une IA');
    assert.match(proposal.adoption.proposalId, /^[A-Za-z0-9_-]{32}$/u);
    return proposal.adoption.proposalId as string;
  };
  const proposalId = await preview();
  assert.deepEqual((await structure()).json(), before, 'preview does not mutate the course');
  assert.equal((await scoped.post(route + '/apply', { proposalId })).statusCode, 400);
  assert.equal((await scoped.post(route + '/apply', { proposalId, confirm: true, modules: [] })).statusCode, 400);
  const other = (await scoped.post(`/api/domains/${scoped.domain.id}/courses`, { name: 'Autre cours', level: 'advanced' })).json().course;
  const cross = await scoped.post(`/api/domains/${scoped.domain.id}/courses/${other.id}/plan-proposals/s3-mock/apply`, { proposalId, confirm: true });
  assert.ok(cross.statusCode >= 400 && cross.statusCode < 500);
  assert.deepEqual((await structure()).json(), before);
  const applied = await Promise.all([
    scoped.post(route + '/apply', { proposalId, confirm: true }),
    scoped.post(route + '/apply', { proposalId, confirm: true }),
  ]);
  assert.ok(applied.some(response => response.statusCode >= 200 && response.statusCode < 300), applied.map(x => x.body).join(' / '));
  assert.ok(applied.every(response => [200, 201, 404, 409].includes(response.statusCode)), applied.map(x => x.body).join(' / '));
  const next = (await structure()).json();
  assert.deepEqual(next.nodes[0], before.nodes[0], 'the original course node is unchanged');
  const sourced = next.nodes.filter((node: { kind: string; origin?: { kind: string; provenanceKind: string } }) =>
    node.kind === 'chapter' && node.origin?.kind === 's3-learning-plan' && node.origin.provenanceKind === 'source');
  assert.equal(sourced.length, 1, 'a retried request never creates a second copy');
  assert.equal(sourced[0].origin.refs[0].blockId, 'b0001');
  assert.equal(sourced[0].origin.refs[0].page, 3);
  assert.equal(sourced[0].origin.refs[0].sourceId, sourceId);

  const staleSourceProposalId = await preview();
  const sources = await makeSourceStore(dataDir);
  const old = await sources.preparedSnapshot(sourceId);
  const changedText = 'Bloc synthétique modifié.';
  await sources.save({ ...old.source, prepared: {
    ...old.prepared, fullText: changedText,
    blocks: [{ ...old.prepared.blocks![0]!, text: changedText,
      fullTextRange: { start: 0, end: changedText.length, unit: 'character', format: 'plain' } }],
  } });
  const staleSource = await scoped.post(route + '/apply', { proposalId: staleSourceProposalId, confirm: true });
  assert.equal(staleSource.statusCode, 409);
  assert.equal(staleSource.json().error.code, 'S3_SOURCE_CHANGED');
  assert.deepEqual((await structure()).json(), next);

  const staleProposalId = await preview();
  assert.equal((await edit('Autre module')).statusCode, 201);
  const beforeStaleAttempt = (await structure()).json();
  assert.equal((await scoped.post(route + '/apply', { proposalId: staleProposalId, confirm: true })).statusCode, 409);
  assert.deepEqual((await structure()).json(), beforeStaleAttempt);
});

test('S3 is disabled by default', async t => {
  const disabledDir = await mkdtemp(join(tmpdir(), 'knowledge-s3-disabled-'));
  const disabledSource = await syntheticData(disabledDir);
  const disabled = await buildApi({ dataDir: disabledDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await disabled.ready();
  t.after(async () => { await disabled.close(); await rm(disabledDir, { recursive: true, force: true }); });
  const disabledScope = await course(disabled);
  const disabledRoute = `/api/domains/${disabledScope.domain.id}/courses/${disabledScope.course.id}/plan-proposals/s3-mock`;
  assert.deepEqual((await disabled.inject({ method: 'GET', url: disabledRoute, headers: { host: headers.host } })).json(),
    { enabled: false, mode: 'off', disclosure: 'S3 mock — pas une IA' });
  const disabledPost = await disabledScope.post(disabledRoute, { sourceIds: [disabledSource], targetLevel: 'beginner' });
  assert.equal(disabledPost.statusCode, 503);
  assert.equal(disabledPost.json().error.code, 'S3_DISABLED');
});

test('the API rejects a service response without the genuine mock header', async t => {
  const fake = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ contractVersion: '1', kind: 'learning_plan', targetLevel: 'beginner', title: 'Faux', modules: [], warnings: [], unusableSources: [] }));
    });
  });
  const fakePort = await listen(fake);
  const guardedDir = await mkdtemp(join(tmpdir(), 'knowledge-s3-header-'));
  const guardedSource = await syntheticData(guardedDir);
  const guarded = await buildApi({ dataDir: guardedDir, s1Port: 1, webPort: 5173, s2Mode: 'off', s3Port: fakePort });
  await guarded.ready();
  t.after(async () => {
    await guarded.close();
    fake.closeAllConnections();
    await new Promise<void>(resolve => fake.close(() => resolve()));
    await rm(guardedDir, { recursive: true, force: true });
  });
  const guardedScope = await course(guarded);
  const guardedRoute = `/api/domains/${guardedScope.domain.id}/courses/${guardedScope.course.id}/plan-proposals/s3-mock`;
  const badHeader = await guardedScope.post(guardedRoute, { sourceIds: [guardedSource], targetLevel: 'beginner' });
  assert.equal(badHeader.statusCode, 502);
  assert.equal(badHeader.json().error.code, 'S3_INVALID_RESPONSE');
});

test('model preview is off by default, requires per-request consent and makes no course writes', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'knowledge-s3-model-preview-'));
  const cleanup: Array<() => Promise<unknown>> = [];
  t.after(async () => { try { for (const close of cleanup.reverse()) await close(); }
    finally { await rm(temp, { recursive: true, force: true }); } });
  const generator = new DeterministicMockLearningPlanGenerator();
  const modelInputs: Array<{ sourceId: string; blocks: { blockId: string; text: string }[]; semanticAnalysis?: unknown }[]> = [];
  let mockCalls = 0;
  let invalidReference = false;
  let withNotions = false;
  const s3 = buildS3Service({
    modelModeEnabled:true,
    mockGenerator:{async generate(request){mockCalls++;return generator.generate(request);}},
    modelGenerator:{async generate(request, context) {
      assert(context?.signal instanceof AbortSignal);
      modelInputs.push(structuredClone(request.sources));
      const result = await generator.generate(request);
      result.title = 'Plan fictif du générateur de test';
      if (invalidReference) {
        const provenance = result.modules[0]!.blocks[0]!.provenance;
        assert.equal(provenance.kind, 'source');
        if (provenance.kind === 'source') provenance.references[0]!.blockIds = ['untrusted-block'];
      }
      if (withNotions) {
        const block = result.modules[0]!.blocks[0]!;
        assert.equal(block.provenance.kind, 'source');
        if (block.provenance.kind === 'source') block.notions = [{
          notionId: 'notion-synthetique-1',
          label: 'Notion synthétique',
          definition: 'Définition synthétique tirée du bloc cité.',
          references: [{ sourceId: block.provenance.references[0]!.sourceId, blockIds: [block.provenance.references[0]!.blockIds[0]!] }],
        }];
      }
      return result;
    }},
  });
  const s3Port = Number(new URL(await s3.listen({ host:'127.0.0.1', port:0 })).port);
  cleanup.push(() => s3.close());
  async function setup(label:string, enabled?:boolean) {
    const dataDir = join(temp,label);
    const sourceId = await syntheticData(dataDir);
    const app = await buildApi({ dataDir, s1Port:1, webPort:5173, s2Mode:'off', s3Port, s3ModelPreviewEnabled:enabled });
    cleanup.push(() => app.close());
    await app.ready();
    const scoped = await course(app);
    const root = '/api/domains/'+scoped.domain.id+'/courses/'+scoped.course.id;
    return { ...scoped, app, root, sourceId, model: root+'/plan-proposals/s3-model', mock: root+'/plan-proposals/s3-mock',
      snapshot: async () => (await app.inject({method:'GET',url:root+'/structure',headers})).json() };
  }
  const disabled = await setup('disabled');
  const disabledCapability = await disabled.app.inject({method:'GET',url:disabled.model,headers});
  assert.equal(disabledCapability.json().enabled,false);
  const denied = await disabled.post(disabled.model,{sourceIds:[disabled.sourceId],targetLevel:'advanced',authorizeSourceText:true});
  assert.equal(denied.statusCode,503);
  assert.equal(denied.json().error.code,'S3_MODEL_PREVIEW_DISABLED');

  const trial = await setup('trial',true);
  const enabled = await trial.app.inject({method:'GET',url:trial.model,headers});
  assert.equal(enabled.json().mode,'model');
  assert.equal(modelInputs.length,0,'capability checks must not contact the model');
  const selection = {sourceIds:[trial.sourceId],targetLevel:'advanced'};
  for (const authorization of [undefined,false,'true',1]) {
    const response = await trial.post(trial.model,{...selection,authorizeSourceText:authorization});
    assert.equal(response.statusCode,403,response.body);
    assert.equal(response.json().error.code,'S3_SOURCE_TEXT_AUTHORIZATION_REQUIRED');
  }
  const unknown = await trial.post(trial.model,{...selection,authorizeSourceText:true,text:'texte injecté par le client'});
  assert.equal(unknown.statusCode,400);
  const empty = await trial.post(trial.model,{sourceIds:[],targetLevel:'advanced',authorizeSourceText:true});
  assert.equal(empty.statusCode,400);
  assert.equal(modelInputs.length,0,'denied requests and invalid selections must not send text');
  const before = await trial.snapshot();
  const response = await trial.post(trial.model,{...selection,authorizeSourceText:true});
  assert.equal(response.statusCode,200,response.body);
  const {proposal}=response.json();
  assert.equal(proposal.proposalKind,'s3-model-preview');
  assert.equal(proposal.executionMode,'model');
  assert.equal(proposal.readOnly,true);
  assert.equal(proposal.title,'Plan fictif du générateur de test');
  assert(!Object.hasOwn(proposal,'adoption'));
  assert(!Object.hasOwn(proposal,'draftId'));
  assert.equal(proposal.modules[0].items[0].refs[0].sourceId,trial.sourceId);
  assert.match(proposal.modules[0].items[0].refs[0].preparedVersion,/^[a-f0-9]{64}$/);
  assert.deepEqual(modelInputs,[[{sourceId:trial.sourceId,blocks:[{blockId:'b0001',text:'Bloc synthétique persistant pour le plan S3.'}]}]]);
  assert.equal(mockCalls,0,'the model preview must not silently use the mock');
  assert.deepEqual(await trial.snapshot(),before);
  const apply = await trial.post(trial.model+'/apply',{confirm:true,proposalId:'a'.repeat(32)});
  assert.equal(apply.statusCode,409);
  assert.deepEqual(await trial.snapshot(),before);

  invalidReference=true;
  const invalid=await trial.post(trial.model,{...selection,authorizeSourceText:true});
  // S3's own generateLearningPlanV1 rejects this fake generator output before HTTP returns (500
  // INVALID_GENERATOR_RESULT). It is reported as an invalid response, without relaying upstream details.
  assert.equal(invalid.statusCode,502,invalid.body);
  assert.equal(invalid.json().error.code,'S3_INVALID_RESPONSE');
  assert(!Object.hasOwn(invalid.json(),'proposal'));
  assert.equal(modelInputs.length,2);
  assert.equal(mockCalls,0);
  assert.deepEqual(await trial.snapshot(),before);

  const simulated = await trial.post(trial.mock,selection);
  assert.equal(simulated.statusCode,200,simulated.body);
  assert.equal(simulated.json().proposal.executionMode,'mock');
  assert.equal(mockCalls,1);
  assert.equal(modelInputs.length,2);
  assert(simulated.json().proposal.modules.every((module: { items: object[] }) =>
    module.items.every(item => !Object.hasOwn(item,'suggestedNotions'))),'the mock preview never shows notions');
  assert(proposal.modules.every((module: { items: object[] }) =>
    module.items.every(item => !Object.hasOwn(item,'suggestedNotions'))),'no notions are invented when the model proposes none');

  invalidReference=false;
  withNotions=true;
  const makeNode=async(kind:string,parentId:string,name:string)=>{
    const created=await trial.post(trial.root+'/structure',{kind,parentId,name});
    assert.equal(created.statusCode,201,created.body);
    return created.json().node.id as string;
  };
  const moduleId=await makeNode('module',trial.course.id,'Optique');
  const chapterId=await makeNode('chapter',moduleId,'Définitions');
  const sectionId=await makeNode('section',chapterId,'Première section');
  const otherId=await makeNode('section',chapterId,'Autre section');
  const beforeNotions = await trial.snapshot();
  const suggested = await trial.post(trial.model,{...selection,authorizeSourceText:true});
  assert.equal(suggested.statusCode,200,suggested.body);
  const notionProposal = suggested.json().proposal;
  assert.equal(notionProposal.readOnly,true);
  assert(!Object.hasOwn(notionProposal,'adoption'));
  assert.deepEqual(notionProposal.modules[0].items[0].suggestedNotions,[{
    id:'notion-synthetique-1',
    label:'Notion synthétique',
    definition:'Définition synthétique tirée du bloc cité.',
    refs:[{ sourceId:trial.sourceId, sourceName:'Source synthétique S3', blockId:'b0001',
      preparedVersion:notionProposal.sourceVersions[0].preparedVersion, page:3 }],
  }]);
  assert.match(notionProposal.reportReceipt,/^[a-f0-9-]{36}$/u,'the report fingerprint covers the displayed notions');
  assert.deepEqual(await trial.snapshot(),beforeNotions,'suggested notions are never adopted or persisted');
  const payload={receipt:notionProposal.notionReceipt.id,notionId:'notion-synthetique-1',confirm:true};
  const adoptionPath=trial.root+'/sections/'+sectionId+'/notions/from-s3-model';
  const listNotions=async()=>await trial.app.inject({method:'GET',url:trial.root+'/sections/'+sectionId+'/notions',headers});
  assert.deepEqual((await listNotions()).json().notions,[]);
  for(const body of [{...payload,confirm:false},{...payload,label:'forgé'}])
    assert.equal((await trial.post(adoptionPath,body)).statusCode,400);
  assert.equal((await trial.post(adoptionPath,{...payload,notionId:'autre-notion'})).statusCode,409);
  const disabledAdoption=await disabled.post(disabled.root+'/sections/'+sectionId+'/notions/from-s3-model',payload);
  assert.equal(disabledAdoption.statusCode,503,disabledAdoption.body);
  assert.deepEqual((await listNotions()).json().notions,[]);
  const calls=modelInputs.length;
  const applied=await trial.post(adoptionPath,payload);
  assert.equal(applied.statusCode,201,applied.body);
  const added=(await listNotions()).json().notions;
  assert.equal(added.length,1);
  assert.equal(added[0].id,applied.json().notionId);
  assert.equal(added[0].definition,'Définition synthétique tirée du bloc cité.');
  assert.deepEqual(added[0].planOrigin.refs,[{sourceId:trial.sourceId,blockId:'b0001',
    preparedVersion:notionProposal.sourceVersions[0].preparedVersion}]);
  const replay=await trial.post(adoptionPath,payload);
  assert.equal(replay.statusCode,200,replay.body);
  assert.deepEqual(replay.json(),{notionId:added[0].id,sectionId,replayed:true});
  const elsewhere=await trial.post(trial.root+'/sections/'+otherId+'/notions/from-s3-model',payload);
  assert.equal(elsewhere.statusCode,409,elsewhere.body);
  assert.equal(elsewhere.json().error.code,'S3_PLAN_NOTION_ALREADY_ADDED');
  await makeNode('section',chapterId,'Plus récente');
  const stale=await trial.post(adoptionPath,payload);
  assert.equal(stale.statusCode,409,stale.body);
  assert.equal(stale.json().error.code,'S3_PLAN_NOTION_CHANGED');
  assert.equal(modelInputs.length,calls,'adoption never calls the model');
  assert.deepEqual((await listNotions()).json().notions,added);

  const oldStructureId=notionProposal.structureApplication.proposalId;
  assert.equal((await trial.post(trial.model+'/apply',{proposalId:oldStructureId,confirm:true})).statusCode,409);
  const latestBefore=await trial.snapshot();
  const next=await trial.post(trial.model,{...selection,authorizeSourceText:true});
  assert.equal(next.statusCode,200,next.body);
  const application=next.json().proposal.structureApplication;
  assert.equal(application.eligible,true);
  assert.equal(application.disclosure,'Plan proposé par IA (S3)');
  assert.equal(application.counts.modules,1);
  // A cited paragraph is not a section title: model mode gives each source-backed chapter one section named
  // after it, so the notions suggested for that chapter can be added.
  assert.equal(application.counts.sections,application.counts.chapters,'one section per source-backed chapter');
  assert.deepEqual(await trial.snapshot(),latestBefore);
  const structurePayload={proposalId:application.proposalId,confirm:true};
  assert.equal((await trial.post(trial.model+'/apply',{...structurePayload,confirm:false})).statusCode,400);
  assert.equal((await trial.post(trial.model+'/apply',{...structurePayload,selection:[{moduleId:'inconnu',chapters:[]}]})).statusCode,400);
  assert.equal((await trial.post(trial.model+'/apply',{...structurePayload,selection:[]})).statusCode,400);
  assert.equal((await trial.post(trial.mock+'/apply',structurePayload)).statusCode,409);
  assert.deepEqual(await trial.snapshot(),latestBefore);
  const callsBeforeApply=modelInputs.length;
  const adoptedStructure=await trial.post(trial.model+'/apply',structurePayload);
  assert.equal(adoptedStructure.statusCode,200,adoptedStructure.body);
  const adopted=adoptedStructure.json().applied;
  assert.equal(adopted.createdCount,application.counts.modules+application.counts.chapters+application.counts.sections);
  assert.equal(adopted.disclosure,application.disclosure);
  assert(adopted.nodes.every((node:{origin:{executionMode:string}})=>node.origin.executionMode==='model'));
  assert(adopted.nodes.some((node:{origin:{refs:Array<{sourceId:string;blockId:string}>}})=>
    node.origin.refs.some(ref=>ref.sourceId===trial.sourceId&&ref.blockId==='b0001')));
  const current=await trial.snapshot();
  assert.equal(current.nodes.length,latestBefore.nodes.length+adopted.createdCount);
  for(const node of latestBefore.nodes)assert.deepEqual(current.nodes.find((entry:{id:string})=>entry.id===node.id),node);
  assert.equal((await trial.post(trial.model+'/apply',structurePayload)).statusCode,409);
  assert.deepEqual(await trial.snapshot(),current);
  assert.deepEqual((await listNotions()).json().notions,added);
  assert.equal(modelInputs.length,callsBeforeApply);

});

test('E16-US04: a plan selection keeps, orders and renames registered items only', () => {
  const section=(name:string)=>({kind:'section',name,description:'',origin:{planModuleId:'m1',planBlockId:'c1',provenance:{kind:'source',refs:[]}}});
  const chapter=(id:string,sections:string[],sourceId='s')=>({kind:'chapter',name:'Chapitre '+id,description:'',goal:'',sections:sections.map(section),
    origin:{planModuleId:'m1',planBlockId:id,provenance:{kind:'source',refs:[{sourceId,blockId:'b0001'}]}}});
  const candidate={citedSourceIds:['s','t'],modules:[
    {kind:'module',name:'Module 1',description:'',goal:'',origin:{planModuleId:'m1'},chapters:[chapter('c1',['A','B']),chapter('c2',[])]},
    {kind:'module',name:'Module 2',description:'',goal:'',origin:{planModuleId:'m2'},chapters:[chapter('c3',['C'],'t')]},
  ]} as unknown as Parameters<typeof selectS3Candidate>[0];
  const chosen=selectS3Candidate(candidate,[
    {moduleId:'m2',chapters:[{blockId:'c3'}]},
    {moduleId:'m1',name:'Bases',chapters:[{blockId:'c2',sections:[]},{blockId:'c1',name:'Premiers pas',sections:[{index:1,name:'Deuxième'},{index:0}]}]},
  ]);
  assert.deepEqual(chosen.modules.map(module=>module.name),['Module 2','Bases']);
  assert.deepEqual(chosen.modules[1]!.chapters.map(chapter=>chapter.name),['Chapitre c2','Premiers pas']);
  assert.deepEqual(chosen.modules[1]!.chapters[1]!.sections.map(entry=>entry.name),['Deuxième','A']);
  assert.deepEqual(chosen.modules[1]!.chapters[1]!.origin,candidate.modules[0]!.chapters[0]!.origin,'citations are kept as registered');
  const kept=selectS3Candidate(candidate,[{moduleId:'m1',chapters:[{blockId:'c1'}]}]);
  assert.deepEqual(kept.citedSourceIds,['s'],'a source no kept item cites is no longer declared');
  assert.deepEqual(chosen.citedSourceIds,['s','t']);
  assert.deepEqual(kept.modules[0]!.chapters[0]!.sections.map(entry=>entry.name),['A','B'],'no sections list keeps every section');
  for(const bad of [
    [{moduleId:'m9',chapters:[{blockId:'c1'}]}],
    [{moduleId:'m1',chapters:[]}],
    [{moduleId:'m1',chapters:[{blockId:'c1'}]},{moduleId:'m1',chapters:[{blockId:'c2'}]}],
    [{moduleId:'m1',chapters:[{blockId:'c3',sections:[]}]}],
    [{moduleId:'m1',chapters:[{blockId:'c1',sections:[{index:2}]}]}],
  ])assert.throws(()=>selectS3Candidate(candidate,bad),/sélection/);
});
