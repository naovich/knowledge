import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { DeterministicMockLearningPlanGenerator } from '../../s3/src/mock-generator.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

/* E3-US01 first slice: synthetic topics only, real loopback S3 mock, no source and no provider. */

const host = '127.0.0.1:undefined';
const headers = { host, 'content-type': 'application/json' };
const valid = {
  topic: 'Cycles synthétiques des marées',
  objective: 'Expliquer un cycle synthétique sans faits externes.',
  targetLevel: 'intermediate',
};
const sourceShapedKeys = ['sourceIds', 'sourceVersions', 'refs', 'references', 'unusableSources', 'adoption', 'proposalId', 'draftId'];

type Api = Awaited<ReturnType<typeof buildApi>>;

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

async function scope(app: Api) {
  const post = (url: string, payload: unknown, extra: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url, headers: { ...headers, ...extra }, payload: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  const domain = (await post('/api/domains', { name: 'Domaine sujet synthétique' })).json().domain;
  const course = (await post(`/api/domains/${domain.id}/courses`, { name: 'Cours sujet synthétique', level: 'beginner' })).json().course;
  const root = `/api/domains/${domain.id}/courses/${course.id}`;
  return { domain, course, root, route: root + '/plan-proposals/s3-mock/topic', post };
}

function keysDeep(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach(item => keysDeep(item, found));
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { found.add(key); keysDeep(item, found); }
  return found;
}

async function withApi(t: test.TestContext, s3Port: number | undefined, extra: { s3TimeoutMs?: number; s3TopicModelEnabled?: boolean } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s3-topic-'));
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off', ...(s3Port === undefined ? {} : { s3Port }), ...extra });
  await app.ready();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  return { app, dataDir };
}

async function fakeS3(t: test.TestContext, respond: (body: unknown, req: IncomingMessage, res: ServerResponse) => void) {
  const received: unknown[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      received.push({ body, mode: req.headers['x-execution-mode'], path: req.url });
      respond(body, req, res);
    });
  });
  const port = await listen(server);
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { port, received };
}

function mockReply(res: ServerResponse, payload: unknown, mode = 'mock') {
  res.setHeader('content-type', 'application/json');
  if (mode) res.setHeader('x-knowledge-s3-mode', mode);
  res.end(JSON.stringify(payload));
}

const generatedPlan = (targetLevel: string) => ({
  contractVersion: '2', kind: 'learning_plan', targetLevel, title: 'Plan synthétique',
  modules: [{ moduleId: 'm-1', title: 'Module', blocks: [{
    blockId: 'b-1', title: 'Bloc', learningObjective: 'Objectif synthétique.',
    provenance: { kind: 'generated', disclosure: 'generated_without_source' },
  }] }],
  warnings: [], unusableSources: [],
});

test('topic preview uses the real loopback S3 mock, stays read-only and fabricates no source', async t => {
  const s3 = buildS3Service(new DeterministicMockLearningPlanGenerator());
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => s3.close());
  const { app, dataDir } = await withApi(t, s3Port);
  // A ready synthetic source exists in the library; the topic flow must ignore it.
  const sources = await makeSourceStore(dataDir);
  const libraryText = 'Bloc synthétique de bibliothèque à ne jamais envoyer.';
  const librarySource = await sources.create('library.txt', '', Buffer.from(libraryText), { kind: 'text', title: 'Source de bibliothèque' });
  await sources.save({ ...librarySource, status: 'ready', error: undefined, prepared: {
    fullText: libraryText,
    blocks: [{ blockId: 'b0001', text: libraryText, fullTextRange: { start: 0, end: libraryText.length, unit: 'character', format: 'plain' } }],
    tableOfContents: [], processingLimits: [],
  } });
  const scoped = await scope(app);
  const structureBefore = (await app.inject({ method: 'GET', url: scoped.root + '/structure', headers: { host } })).json();

  const capability = await app.inject({ method: 'GET', url: scoped.root + '/plan-proposals/s3-mock', headers: { host } });
  assert.deepEqual(capability.json(), { enabled: true, mode: 'mock', disclosure: 'S3 mock — pas une IA' });

  const response = await scoped.post(scoped.route, valid);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  const proposal = response.json().proposal;
  assert.equal(proposal.proposalKind, 's3-mock-topic-preview');
  assert.equal(proposal.executionMode, 'mock');
  assert.equal(proposal.disclosure, 'S3 mock — pas une IA');
  assert.equal(proposal.readOnly, true);
  assert.equal(proposal.origin, 'generated_without_source');
  assert.equal(proposal.courseId, scoped.course.id);
  assert.equal(proposal.courseRevision, scoped.course.revision);
  assert.equal(proposal.targetLevel, 'intermediate', 'the chosen level is kept even when the course is beginner');
  assert.equal(proposal.topic, valid.topic);
  assert.equal(proposal.objective, valid.objective);
  assert.match(proposal.title, /Cycles synthétiques des marées/u);
  assert.ok(proposal.modules.length > 0 && proposal.modules.every((module: { items: unknown[] }) => module.items.length > 0));
  for (const item of proposal.modules.flatMap((module: { items: unknown[] }) => module.items))
    assert.deepEqual(Object.keys(item as object).sort(), ['description', 'id', 'provenance', 'title']);
  assert.ok(proposal.modules.every((module: { items: Array<{ provenance: string; description: string }> }) =>
    module.items.every(item => item.provenance === 'generated' && /intermediate/u.test(item.description))));
  const keys = keysDeep(proposal);
  for (const key of sourceShapedKeys) assert.equal(keys.has(key), false, `${key} must not appear in a topic preview`);
  assert.equal(response.body.includes(librarySource.id), false, 'no library source identifier leaks into the preview');
  assert.equal(response.body.includes(libraryText), false, 'no library document content leaks into the preview');

  for (const targetLevel of ['beginner', 'advanced', 'expert']) {
    const levelled = (await scoped.post(scoped.route, { ...valid, targetLevel })).json().proposal;
    assert.equal(levelled.targetLevel, targetLevel);
    assert.match(levelled.title, new RegExp(targetLevel, 'u'));
  }

  const structureAfter = (await app.inject({ method: 'GET', url: scoped.root + '/structure', headers: { host } })).json();
  assert.deepEqual(structureAfter, structureBefore, 'previewing never writes the course structure');
  const courseAfter = (await app.inject({ method: 'GET', url: `/api/domains/${scoped.domain.id}/courses`, headers: { host } })).json();
  assert.deepEqual(courseAfter.courses.find((item: { id: string }) => item.id === scoped.course.id), scoped.course, 'the course itself is unchanged');
  const coursesInDomain = courseAfter.courses.length;
  assert.equal(coursesInDomain, 1, 'no course is created by a preview');
  const applyRoute = scoped.root + '/plan-proposals/s3-mock/apply';
  const applied = await scoped.post(applyRoute, { proposalId: 'x'.repeat(32), confirm: true });
  assert.equal(applied.statusCode, 409, 'a topic preview has no registered proposal that could be applied');
});

test('topic preview validates context, method, content type and strict input bounds', async t => {
  const s3 = buildS3Service(new DeterministicMockLearningPlanGenerator());
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => s3.close());
  const { app } = await withApi(t, s3Port);
  const scoped = await scope(app);

  const missingCourse = await scoped.post(`/api/domains/${scoped.domain.id}/courses/00000000-0000-0000-0000-000000000000/plan-proposals/s3-mock/topic`, valid);
  assert.equal(missingCourse.statusCode, 404);
  assert.equal(missingCourse.json().error.code, 'COURSE_NOT_FOUND');
  const otherDomain = (await scoped.post('/api/domains', { name: 'Autre domaine synthétique' })).json().domain;
  const crossDomain = await scoped.post(`/api/domains/${otherDomain.id}/courses/${scoped.course.id}/plan-proposals/s3-mock/topic`, valid);
  assert.equal(crossDomain.statusCode, 404, 'a course is only reachable from its own domain');

  const getTopic = await app.inject({ method: 'GET', url: scoped.route, headers: { host } });
  assert.equal(getTopic.statusCode, 404, 'only POST is served on the topic route');

  const notJson = await scoped.post(scoped.route, 'topic=x', { 'content-type': 'text/plain' });
  assert.equal(notJson.statusCode, 415);
  const tooLarge = await scoped.post(scoped.route, { ...valid, objective: 'x'.repeat(9_000) });
  assert.equal(tooLarge.statusCode, 413);
  const malformed = await scoped.post(scoped.route, '{"topic":');
  assert.equal(malformed.statusCode, 400);

  const invalid: Array<[string, unknown]> = [
    ['array body', [valid]],
    ['missing topic', { objective: valid.objective, targetLevel: valid.targetLevel }],
    ['missing objective', { topic: valid.topic, targetLevel: valid.targetLevel }],
    ['missing level', { topic: valid.topic, objective: valid.objective }],
    ['unknown level', { ...valid, targetLevel: 'master' }],
    ['source selection smuggled in', { ...valid, sourceIds: ['abc'] }],
    ['document text smuggled in', { ...valid, text: 'contenu client interdit' }],
    ['topic too short', { ...valid, topic: 'ab' }],
    ['topic too long', { ...valid, topic: 'x'.repeat(201) }],
    ['multi-line topic', { ...valid, topic: 'Ligne 1\nLigne 2' }],
    ['untrimmed topic', { ...valid, topic: ' ' + valid.topic }],
    ['control character', { ...valid, objective: 'Objectif\u0007 synthétique' }],
    ['objective too short', { ...valid, objective: 'Court' }],
    ['objective too long', { ...valid, objective: 'x'.repeat(1_001) }],
    ['non-string topic', { ...valid, topic: 42 }],
  ];
  for (const [label, payload] of invalid) {
    const response = await scoped.post(scoped.route, payload);
    assert.equal(response.statusCode, 400, label + ': ' + response.body);
    assert.equal(response.json().error.code, 'INVALID_S3_TOPIC_REQUEST', label);
  }
  const boundary = await scoped.post(scoped.route, { ...valid, topic: 'x'.repeat(200), objective: 'y'.repeat(1_000) });
  assert.equal(boundary.statusCode, 200, 'inclusive upper bounds are accepted');
  const minimal = await scoped.post(scoped.route, { ...valid, topic: 'abc', objective: 'y'.repeat(10) });
  assert.equal(minimal.statusCode, 200, 'inclusive lower bounds are accepted');
});

test('topic preview is disabled without an explicit S3 port', async t => {
  const { app } = await withApi(t, undefined);
  const scoped = await scope(app);
  const capability = await app.inject({ method: 'GET', url: scoped.root + '/plan-proposals/s3-mock', headers: { host } });
  assert.deepEqual(capability.json(), { enabled: false, mode: 'off', disclosure: 'S3 mock — pas une IA' });
  const response = await scoped.post(scoped.route, valid);
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, 'S3_DISABLED');
});

test('topic preview sends only topic, objective and level to S3 and publishes nothing from an invalid reply', async t => {
  let reply: (body: { targetLevel: string }, res: ServerResponse) => void = (body, res) => mockReply(res, generatedPlan(body.targetLevel));
  const fake = await fakeS3(t, (body, _req, res) => reply(body as { targetLevel: string }, res));
  const { app } = await withApi(t, fake.port, { s3TimeoutMs: 300 });
  const scoped = await scope(app);

  const accepted = await scoped.post(scoped.route, valid);
  assert.equal(accepted.statusCode, 200, accepted.body);
  assert.deepEqual(fake.received[0], {
    path: '/learning/topic-preview',
    mode: 'mock',
    body: { contractVersion: '2', task: 'learning_plan', targetLevel: 'intermediate', topic: valid.topic, objective: valid.objective, sources: [] },
  });

  const invalidReplies: Array<[string, (body: { targetLevel: string }, res: ServerResponse) => void, number]> = [
    ['fabricated source citation', (body, res) => {
      const plan = generatedPlan(body.targetLevel);
      plan.modules[0]!.blocks[0]!.provenance = { kind: 'source', references: [{ sourceId: 'invented', blockIds: ['b1'] }] } as never;
      mockReply(res, plan);
    }, 502],
    ['fabricated unusable source', (body, res) => mockReply(res, { ...generatedPlan(body.targetLevel),
      unusableSources: [{ sourceId: 'invented', reason: 'OTHER', message: 'Inventée.' }] }), 502],
    ['fabricated source warning', (body, res) => mockReply(res, { ...generatedPlan(body.targetLevel),
      warnings: [{ code: 'SOURCE_UNUSED', sourceId: 'invented', message: 'Inventée.' }] }), 502],
    ['different response version', (body, res) => mockReply(res,{...generatedPlan(body.targetLevel),contractVersion:'1'}), 502],
    ['different target level', (_body, res) => mockReply(res, generatedPlan('expert')), 502],
    ['unknown shape', (_body, res) => mockReply(res, { plan: 'libre', ok: true }), 502],
    ['extra field', (body, res) => mockReply(res, { ...generatedPlan(body.targetLevel), url: 'https://example.invalid' }), 502],
    ['empty modules', (body, res) => mockReply(res, { ...generatedPlan(body.targetLevel), modules: [] }), 502],
    ['not JSON', (_body, res) => { res.setHeader('x-knowledge-s3-mode', 'mock'); res.end('<html>'); }, 502],
    ['missing mock marker', (body, res) => mockReply(res, generatedPlan(body.targetLevel), ''), 502],
    ['model marker', (body, res) => mockReply(res, generatedPlan(body.targetLevel), 'model'), 502],
    ['HTTP error', (_body, res) => { res.statusCode = 500; res.setHeader('x-knowledge-s3-mode', 'mock'); res.end('{}'); }, 503],
    ['timeout', () => { /* never answers */ }, 504],
  ];
  for (const [label, handler, status] of invalidReplies) {
    reply = handler;
    const response = await scoped.post(scoped.route, valid);
    assert.equal(response.statusCode, status, label + ': ' + response.body);
    assert.equal(Object.hasOwn(response.json(), 'proposal'), false, label + ' must not publish a proposal');
  }
  assert.ok(fake.received.every(entry => {
    const body = (entry as { body: Record<string, unknown> }).body;
    return Array.isArray(body.sources) && body.sources.length === 0 &&
      Object.keys(body).sort().join(',') === 'contractVersion,objective,sources,targetLevel,task,topic';
  }), 'every S3 call carries an empty corpus and only the topic fields');
});

test('the topic flow leaves the multi-source S3 route unchanged', async t => {
  const fake = await fakeS3(t, (_body, _req, res) => mockReply(res, generatedPlan('beginner')));
  const { app } = await withApi(t, fake.port);
  const scoped = await scope(app);
  const sourceRoute = scoped.root + '/plan-proposals/s3-mock';
  const topicFieldsOnSourceRoute = await scoped.post(sourceRoute, valid);
  assert.equal(topicFieldsOnSourceRoute.statusCode, 400);
  assert.equal(topicFieldsOnSourceRoute.json().error.code, 'INVALID_S3_SELECTION');
  const emptySelection = await scoped.post(sourceRoute, { sourceIds: [], targetLevel: 'beginner' });
  assert.equal(emptySelection.statusCode, 400, 'the source route still requires at least one source');
  assert.equal(fake.received.length, 0, 'no S3 call is made for invalid source selections');
});

test('the AI topic outline goes through its own opt-in, sends only the topic and is labelled as AI without source', async t => {
  const seen: unknown[] = [];
  const s3 = buildS3Service({ modelModeEnabled: true, topicPlanModel: async request => {
    seen.push(request);
    return {
      contractVersion: '2', kind: 'learning_plan', targetLevel: request.targetLevel, title: 'Les marées synthétiques',
      modules: [{ moduleId: 'topic-module-1', title: 'Bases', blocks: [{
        blockId: 'topic-block-1-1', title: 'Le cycle', learningObjective: 'Décrire un cycle.',
        provenance: { kind: 'generated', disclosure: 'generated_without_source' },
      }] }],
      warnings: [{ code: 'OTHER', message: 'Sujet large : j’ai supposé un cycle simple. Lequel veux-tu ?' }], unusableSources: [],
    };
  } });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => s3.close());

  const off = await withApi(t, s3Port);
  const offScope = await scope(off.app);
  const offRoute = offScope.route.replace('s3-mock', 's3-model');
  assert.deepEqual((await off.app.inject({ method: 'GET', url: offRoute, headers: { host } })).json(),
    { enabled: false, mode: 'off', disclosure: 'Plan proposé par l’IA, sans source — à vérifier' });
  assert.equal((await offScope.post(offRoute, valid)).statusCode, 503);

  const { app } = await withApi(t, s3Port, { s3TopicModelEnabled: true });
  const { route, course, post } = await scope(app);
  const modelRoute = route.replace('s3-mock', 's3-model');
  assert.equal((await app.inject({ method: 'GET', url: modelRoute, headers: { host } })).json().enabled, true);
  const response = await post(modelRoute, valid);
  assert.equal(response.statusCode, 200, response.body);
  const proposal = response.json().proposal;
  assert.equal(proposal.proposalKind, 's3-model-topic-preview');
  assert.equal(proposal.executionMode, 'model');
  assert.equal(proposal.disclosure, 'Plan proposé par l’IA, sans source — à vérifier');
  assert.equal(proposal.courseId, course.id);
  assert.equal(proposal.modules[0].items[0].provenance, 'generated');
  assert.deepEqual(proposal.warnings, [{ code: 'OTHER', message: 'Sujet large : j’ai supposé un cycle simple. Lequel veux-tu ?' }]);
  assert.deepEqual(seen, [{ contractVersion: '2', task: 'learning_plan', targetLevel: 'intermediate', topic: valid.topic, objective: valid.objective, sources: [] }]);
  for (const key of sourceShapedKeys) assert.equal(keysDeep(proposal).has(key), false, key);
  // The mock route is unchanged next to it.
  assert.equal((await post(route, valid)).json().proposal.executionMode, 'mock');

  // Added to the course, the outline keeps saying the AI wrote it.
  const root = route.replace('/plan-proposals/s3-mock/topic', '');
  const structure = (await app.inject({ method: 'GET', url: root + '/structure', headers: { host } })).json();
  const applied = await post(root + '/structure/apply-topic', { confirm: true, courseId: course.id, courseRevision: proposal.courseRevision,
    expectedStructureRevision: structure.structureRevision, targetLevel: 'intermediate', generation: 'model', title: proposal.title,
    modules: [{ name: 'Bases', chapters: [{ name: 'Le cycle', description: 'Décrire un cycle.' }] }] });
  assert.equal(applied.statusCode, 201, applied.body);
  assert.ok(applied.json().nodes.every((node: { origin: { generation?: string } }) => node.origin.generation === 'model'));
  const refused = await post(root + '/structure/apply-topic', { confirm: true, courseId: course.id, courseRevision: proposal.courseRevision,
    expectedStructureRevision: structure.structureRevision + 1, targetLevel: 'intermediate', generation: 'mock', title: 'Autre',
    modules: [{ name: 'Bases', chapters: [{ name: 'Le cycle', description: 'Décrire un cycle.' }] }] });
  assert.equal(refused.statusCode, 400);
});

test('the AI topic outline is not announced when S3 itself cannot write it', async t => {
  const s3 = buildS3Service({ modelModeEnabled: true });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => s3.close());
  const { app } = await withApi(t, s3Port, { s3TopicModelEnabled: true });
  const { route } = await scope(app);
  assert.equal((await app.inject({ method: 'GET', url: route.replace('s3-mock', 's3-model'), headers: { host } })).json().enabled, false);
});
