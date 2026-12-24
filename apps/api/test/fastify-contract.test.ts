import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const localHeaders = { host: '127.0.0.1:undefined' };

async function fixture(t: test.TestContext, beforeBuild?: (dataDir: string) => Promise<void>) {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-fastify-contract-'));
  await beforeBuild?.(dataDir);
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173 });
  await app.ready();
  t.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return app;
}

test('OpenAPI registers the representative read slice through Fastify glue', async t => {
  const app = await fixture(t);
  assert.equal(app.version, '5.12.10');
  assert(app.hasRoute({ method: 'GET', url: '/api/health' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId/original' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId/summary' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId/concept-candidates' }));
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/sources' }), false);
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/sources/text' }), false);
  assert.equal(app.hasRoute({ method: 'POST',
    url: '/api/domains/:domainId/courses/:courseId/sections/:sectionId/notions/:notionId/move' }), false);

  const health = await app.inject({ method: 'GET', url: '/api/health', headers: localHeaders });
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: 'ok' });
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(health.headers['x-content-type-options'], 'nosniff');

  const sources = await app.inject({ method: 'GET', url: '/api/sources', headers: localHeaders });
  assert.equal(sources.statusCode, 200);
  assert.deepEqual(sources.json(), { sources: [] });

  // Fastify must not silently add a method that the former server did not expose.
  const head = await app.inject({ method: 'HEAD', url: '/api/health', headers: localHeaders });
  assert.equal(head.statusCode, 404);
  assert.equal(head.headers['content-type'], 'application/json; charset=utf-8');
});

test('raw compatibility routes retain payload guards and stable error contracts', async t => {
  const app = await fixture(t);
  const invalidFields = await app.inject({
    method: 'POST', url: '/api/sources/text', headers: { ...localHeaders, 'content-type': 'application/json' },
    payload: JSON.stringify({ text: 'fixture', unexpected: true }),
  });
  assert.equal(invalidFields.statusCode, 400);
  assert.deepEqual(invalidFields.json(), {
    error: { code: 'INVALID_TEXT_INPUT', message: 'Utilise les champs text, title et context.' },
  });

  const wrongType = await app.inject({
    method: 'POST', url: '/api/sources/text', headers: { ...localHeaders, 'content-type': 'text/plain' }, payload: 'fixture',
  });
  assert.equal(wrongType.statusCode, 415);
  assert.equal(wrongType.json().error.code, 'JSON_REQUIRED');

  const oversized = await app.inject({
    method: 'POST', url: '/api/sources/text', headers: { ...localHeaders, 'content-type': 'application/json' },
    payload: JSON.stringify({ text: 'é'.repeat(300_000) }),
  });
  assert.equal(oversized.statusCode, 413);
  assert.equal(oversized.json().error.code, 'TEXT_TOO_LARGE');

  const unexpectedBody = await app.inject({
    method: 'POST', url: '/api/sources/00000000-0000-0000-0000-000000000001/prepare',
    headers: { ...localHeaders, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(unexpectedBody.statusCode, 400);
  assert.equal(unexpectedBody.json().error.code, 'UNEXPECTED_BODY');

  const denied = await app.inject({ method: 'GET', url: '/api/health', headers: { host: 'other.invalid' } });
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.json().error.code, 'ORIGIN_DENIED');
});

test('compatibility adapter keeps domain JSON routes and source streaming', async t => {
  const original = 'Contenu de fixture conservé octet pour octet.\n';
  let sourceId = '';
  const app = await fixture(t, async dataDir => {
    const store = await makeSourceStore(dataDir);
    sourceId = (await store.create('source.txt', '', Buffer.from(original), { kind: 'text', title: 'Fixture' })).id;
  });

  const created = await app.inject({
    method: 'POST', url: '/api/domains', headers: { ...localHeaders, 'content-type': 'application/json' },
    payload: JSON.stringify({ name: 'Domaine de fixture' }),
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().domain.name, 'Domaine de fixture');
  const domains = await app.inject({ method: 'GET', url: '/api/domains', headers: localHeaders });
  assert.equal(domains.statusCode, 200);
  assert.equal(domains.json().domains.length, 1);

  const streamed = await app.inject({ method: 'GET', url: `/api/sources/${sourceId}/original`, headers: localHeaders });
  assert.equal(streamed.statusCode, 200);
  assert.equal(streamed.headers['content-type'], 'text/plain; charset=utf-8');
  assert.equal(streamed.body, original);
  assert.match(streamed.headers['content-disposition'] ?? '', /^inline;/);
});

test('course draft application endpoint is atomic, revision-guarded and idempotent', async t => {
  let sourceId='';
  const app=await fixture(t,async dataDir=>{
    const sources=await makeSourceStore(dataDir);
    const source=await sources.create('navigateur.pdf','',Buffer.from('fixture'));
    sourceId=source.id;
    await sources.save({...source,status:'ready',error:undefined,prepared:{blocks:[{
      blockId:'b0001',text:'Bloc persistant',kind:'paragraph',sourceRef:{page:4},
    }]}});
  });
  const post=async(url:string,payload:unknown)=>app.inject({method:'POST',url,headers:{...localHeaders,'content-type':'application/json'},payload:JSON.stringify(payload)});
  const domain=(await post('/api/domains',{name:'Adoption API'})).json().domain;
  const course=(await post(`/api/domains/${domain.id}/courses`,{name:'Cours cible',level:'beginner'})).json().course;
  const structure=`/api/domains/${domain.id}/courses/${course.id}/structure`;
  const applicationId='40000000-0000-4000-8000-000000000001';
  const draft={schemaVersion:1,draftId:applicationId,courseId:course.id,title:'Plan API',targetLevel:'beginner',sourceIds:[sourceId],
    createdAt:'2026-12-01T00:00:00.000Z',updatedAt:'2026-12-01T00:00:00.000Z',proposalKind:'deterministic-preview',modules:[{
      id:'m1',title:'Module API',description:'Description',basis:'deterministic',refs:[],items:[{
        id:'i1',title:'Chapitre API',description:'Description',basis:'s1-block',refs:[{sourceId,sourceName:'Source API',blockId:'b0001'}],
      }],
    }]};
  const payload={applicationId,expectedStructureRevision:0,draft};
  const applied=await post(structure+'/apply-draft',payload);
  assert.equal(applied.statusCode,201);
  assert.equal(applied.json().replayed,false);
  assert.equal(applied.json().nodes.length,2);
  const replayed=await post(structure+'/apply-draft',payload);
  assert.equal(replayed.statusCode,200);
  assert.equal(replayed.json().replayed,true);
  const changed=await post(structure+'/apply-draft',{...payload,expectedStructureRevision:1,draft:{...draft,updatedAt:'2026-12-02T00:00:00.000Z'}});
  assert.equal(changed.statusCode,409);
  assert.equal(changed.json().error.code,'DRAFT_APPLICATION_MISMATCH');
  const current=await app.inject({method:'GET',url:structure,headers:localHeaders});
  assert.equal(current.statusCode,200);
  assert.equal(current.json().structureRevision,1);
  assert.equal(current.json().nodes.length,2);
  assert.deepEqual(current.json().nodes[1].origin.refs,[{
    sourceId,sourceName:'navigateur.pdf',blockId:'b0001',page:4,preparedVersion:current.json().nodes[1].origin.refs[0].preparedVersion,
  }]);
  assert.match(current.json().nodes[1].origin.refs[0].preparedVersion,/^[a-f0-9]{64}$/);
});

test('contract documents guarded imports separately from glue-mounted reads', async () => {
  const contract = await readFile(new URL('../src/openapi/api.openapi.yaml', import.meta.url), 'utf8');
  for (const operationId of ['getHealth', 'listSources', 'getSource', 'getSourceOriginal', 'importPdf', 'importText', 'importDocx', 'importImage', 'importWebPage', 'importMedia', 'prepareSource',
    'getSourceSummary', 'generateSourceSummary', 'getSourceConceptCandidates', 'generateSourceConceptCandidates']) {
    assert.match(contract, new RegExp('operationId: ' + operationId + '\\b'));
  }
  assert.equal(contract.match(/x-no-fastify-config: true/g)?.length, 23);
  // E1-US07: the raw notion move is documented, with its body and the refusal/uncertain statuses clients must handle.
  assert.match(contract, /operationId: moveNotionWithinCourse\b/);
  const move = contract.slice(contract.indexOf('operationId: moveNotionWithinCourse'), contract.indexOf('\ncomponents:'));
  for (const status of ['200', '400', '404', '409', '413', '415', '503']) assert.match(move, new RegExp("'" + status + "':"));
  for (const code of ['NOTION_MOVE_CHANGED', 'NOTION_MOVE_DUPLICATE', 'NOTION_NOT_FOUND', 'NOTION_MOVE_UNFINISHED']) assert.match(move, new RegExp(code));
  assert.match(contract, /NotionMoveCommand:\n {6}type: object\n {6}additionalProperties: false\n {6}required: \[destinationId, expectedRevision, confirm\]/);
  const reading = contract.slice(contract.indexOf('operationId: setNotionReadingMark'), contract.indexOf('\ncomponents:'));
  assert.match(contract, /operationId: getNotionLearningEvidence\b/);
  assert.match(reading, /x-no-fastify-config: true/);
  for (const status of ['200', '400', '404', '409', '413', '415', '422']) assert.match(reading, new RegExp("'" + status + "':"));
  assert.match(reading, /READING_MARK_CHANGED/);
  assert.match(contract, /required: \[read, expectedRevision\]/);
  // E10: mastery model v1 is documented, with its states and the progress aggregations.
  assert.match(contract, /model: \{ type: string, enum: \[mastery-v1\] \}/);
  assert.match(contract, /enum: \[not-started, discovery, fragile, in-progress, mastered, advanced\]/);
  for (const operationId of ['getCourseProgress', 'getDomainProgress', 'getFragileNotions']) assert.match(contract, new RegExp('operationId: ' + operationId + '\\b'));
  assert.match(contract, /maxLength: 2000/);
  assert.match(contract, /Limited to 512 KiB after UTF-8 encoding/);
  assert.match(contract, /S2GenerationAuthorization:/);
  assert.match(contract, /SummaryGenerationOptions:/);
  assert.match(contract, /SummaryLength:/);
  assert.match(contract, /summaryLength:/);
  assert.match(contract, /requestedLength:/);
  assert.match(contract, /authorizePreparedTextTransmission:/);
  assert.match(contract, /mode: \{ type: string, enum: \[mock, llm, off\] \}/);
  assert.match(contract, /executionMode: \{ type: string, enum: \[mock, llm\] \}/);
});

test('source attachment links are persisted and visible by source and target', async t => {
  let sourceId = '';
  const app = await fixture(t, async dataDir => {
    const sources = await makeSourceStore(dataDir);
    const source = await sources.create('fixture.pdf', '', Buffer.from('original fixture'));
    sourceId = source.id;
    await sources.save({ ...source, status: 'ready', prepared: { blocks: [
      { blockId: 'b0001', text: 'Passage de la page 7', kind: 'paragraph', sourceRef: { page: 7 } },
    ] } });
  });
  const post = (url: string, value: unknown) => app.inject({ method: 'POST', url,
    headers: { ...localHeaders, 'content-type': 'application/json' }, payload: JSON.stringify(value) });
  const get = (url: string) => app.inject({ method: 'GET', url, headers: localHeaders });
  const domain = (await post('/api/domains', { name: 'Domaine de test' })).json().domain;
  const courses = '/api/domains/' + domain.id + '/courses';
  const first = (await post(courses, { name: 'Premier cours', level: 'beginner' })).json().course;
  const second = (await post(courses, { name: 'Deuxième cours', level: 'beginner' })).json().course;
  const endpoint = '/api/source-attachments';
  const target = { kind: 'course', id: first.id, domainId: domain.id };
  const input = { sourceId, target, role: 'reference', blockIds: ['b0001'] };
  const created = await post(endpoint, input);
  assert.equal(created.statusCode, 201, created.body);
  const a = created.json().attachment;
  assert.equal(a.references[0].page, 7);
  assert.match(a.references[0].preparedVersion, /^[a-f0-9]{64}$/);
  assert.equal((await post(endpoint, input)).statusCode, 409);
  assert.equal((await post(endpoint, { ...input, target: { ...target, id: second.id }, role: 'example' })).statusCode, 201);
  assert.equal((await post(endpoint, { ...input, target: { ...target, id: a.id } })).statusCode, 404);
  assert.equal((await post(endpoint, { ...input, role: 'support', blockIds: ['b9999'] })).statusCode, 400);
  const bySource = await get(endpoint + '?sourceId=' + sourceId);
  assert.equal(bySource.statusCode, 200);
  assert.equal(bySource.json().items.length, 2);
  assert.deepEqual(bySource.json().items[0], a);
  const byTarget = await get(endpoint + '?' + new URLSearchParams(target));
  assert.deepEqual(byTarget.json().items, [a]);
  assert.equal((await get(endpoint + '?sourceId=' + sourceId + '&sourceId=' + sourceId)).statusCode, 400);
  assert.equal((await get('/api/sources/' + sourceId + '/original')).body, 'original fixture');
  const coursePath = courses + '/' + first.id;
  const makeNode = async (kind: string, parentId: string) => {
    const result = await post(coursePath + '/structure', { kind, parentId, name: 'Cible ' + kind });
    assert.equal(result.statusCode, 201, result.body);
    return result.json().node;
  };
  const module = await makeNode('module', first.id);
  const chapter = await makeNode('chapter', module.id);
  const section = await makeNode('section', chapter.id);
  const notion = (await post(coursePath + '/sections/' + section.id + '/notions', { name: 'Cible notion' })).json().notion;
  for (const [kind, id] of [['module', module.id], ['chapter', chapter.id], ['section', section.id], ['notion', notion.id]]) {
    const element = { kind, id, domainId: domain.id, courseId: first.id,
      ...(kind === 'notion' ? { sectionId: section.id } : {}) };
    const result = await post(endpoint, { sourceId, target: element, role: 'support' });
    assert.equal(result.statusCode, 201, result.body);
    const list = await get(endpoint + '?' + new URLSearchParams(element));
    assert.deepEqual(list.json().items, [result.json().attachment]);
    assert.equal((await get(endpoint + '?' + new URLSearchParams({ ...element, courseId: second.id }))).statusCode, 404);
  }
});
