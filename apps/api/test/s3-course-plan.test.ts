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
