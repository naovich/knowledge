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
  assert.equal(app.version, '5.11.3');
  assert(app.hasRoute({ method: 'GET', url: '/api/health' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId/original' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId/summary' }));
  assert(app.hasRoute({ method: 'GET', url: '/api/sources/:sourceId/concept-candidates' }));
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/sources' }), false);
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/sources/text' }), false);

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

test('contract documents guarded imports separately from glue-mounted reads', async () => {
  const contract = await readFile(new URL('../src/openapi/api.openapi.yaml', import.meta.url), 'utf8');
  for (const operationId of ['getHealth', 'listSources', 'getSource', 'getSourceOriginal', 'importPdf', 'importText', 'importDocx', 'prepareSource',
    'getSourceSummary', 'generateSourceSummary', 'getSourceConceptCandidates', 'generateSourceConceptCandidates']) {
    assert.match(contract, new RegExp('operationId: ' + operationId + '\\b'));
  }
  assert.equal(contract.match(/x-no-fastify-config: true/g)?.length, 6);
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
