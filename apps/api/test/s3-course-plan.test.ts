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
