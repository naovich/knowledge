import assert from 'node:assert/strict';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildApi } from '../src/server.ts';
import { maxS2RequestBytes } from '../src/s2.ts';
import { makeSourceStore } from '../src/storage.ts';

const headers = { host: '127.0.0.1:undefined' };
const first = 'Les étoiles produisent de la lumière.';
const second = 'Les planètes orbitent autour des étoiles.';
const text = first + ' ' + second;

test('requests S2 explicitly and keeps only provenance resolved to actual S1 block IDs', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s2-analysis-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('fixture.txt', 'Contexte privé', Buffer.from(text), { kind: 'text', title: 'Fixture privée' });
  await sources.save({ ...source, status: 'ready', error: undefined, prepared: {
    fullText: text,
    blocks: [
      { blockId: 'b0001', text: first, kind: 'paragraph', sourceRef: { page: 1 } },
      { blockId: 'b0002', text: second, kind: 'paragraph', sourceRef: { page: 2 } },
    ],
  } });

  const calls: Array<{ url: string; init?: RequestInit; body: Record<string, unknown> }> = [];
  let rejectSummary = false;
  let missingProviderKey = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url: String(input), init, body });
    const document = body.document as { documentId: string };
    const options = body.options as Record<string, unknown>;
    if (missingProviderKey) return new Response(JSON.stringify({ error: { code: 'LLM_PROVIDER_NOT_CONFIGURED', message: 'Provider "deepseek" has no API key configured on this server.' } }), { status: 500, headers: { 'content-type': 'application/json' } });
    if (Array.isArray(options.outputs) && options.outputs[0] === 'summary') {
      if (rejectSummary) return new Response(JSON.stringify({ error: 'indisponible' }), { status: 503, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({
        documentId: document.documentId,
        summary: { text: 'Les étoiles éclairent des planètes en orbite.', sourceBlockIds: ['b0001', 'b9999'] },
      }), { headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      documentId: document.documentId,
      conceptCandidates: [
        { label: 'Étoile', definition: 'Astre qui produit de la lumière.', sourceBlockIds: ['b0001'] },
        { label: 'Orbite', definition: 'Trajectoire autour d’un astre.', sourceBlockIds: ['b0002'] },
        { label: 'Sans définition', definition: '', sourceBlockIds: ['b0002'] },
      ],
    }), { headers: { 'content-type': 'application/json' } });
  };

  const app = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, webPort: 5173 });
  await app.ready();
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const path = '/api/sources/' + source.id;

  const initial = await app.inject({ method: 'GET', url: path + '/summary', headers });
  assert.deepEqual(initial.json(), { enabled: true, mode: 'mock', simulated: true, canGenerate: true, reason: null, summary: null });
  assert.equal(calls.length, 0, 'GET must never start S2');

  const summary = await app.inject({
    method: 'POST', url: path + '/summary', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(summary.statusCode, 200, summary.body);
  assert.equal(summary.json().summary.status, 'partial');
  assert.equal(summary.json().summary.executionMode, 'mock');
  assert.deepEqual(summary.json().summary.citations, [{ blockId: 'b0001', page: 1 }]);
  assert(!summary.body.includes('b9999'));

  const concepts = await app.inject({
    method: 'POST', url: path + '/concept-candidates', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(concepts.statusCode, 200, concepts.body);
  assert.deepEqual(concepts.json().analysis.candidates.map((candidate: { title: string; citations: unknown }) => ({
    title: candidate.title, citations: candidate.citations,
  })), [
    { title: 'Étoile', citations: [{ blockId: 'b0001', page: 1 }] },
    { title: 'Orbite', citations: [{ blockId: 'b0002', page: 2 }] },
    { title: 'Sans définition', citations: [{ blockId: 'b0002', page: 2 }] },
  ]);
  assert.equal('description' in concepts.json().analysis.candidates[2], false, 'an empty optional definition is omitted');

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, 'http://127.0.0.1:4319/v1/semantic/analyze');
  assert.equal(new Headers(calls[0]?.init?.headers).get('x-execution-mode'), 'mock');
  const wire = JSON.stringify(calls[0]?.body);
  assert(wire.includes('b0001') && wire.includes('b0002'));
  const request = calls[0]?.body.document as { fullText: string; fullTextFormat: string; blocks: { fullTextRange: { start: number; end: number } }[] };
  assert.equal(request.fullTextFormat, 'plain');
  assert.deepEqual(request.blocks.map(({fullTextRange:{start,end}}) => request.fullText.slice(start,end)),[first,second]);
  assert(!wire.includes('Contexte privé') && !wire.includes('Fixture privée'));
  assert.deepEqual(calls.map(call => call.body.options), [
    { outputs: ['summary'] },
    { outputs: ['conceptCandidates'] },
  ]);

  const stored = await app.inject({ method: 'GET', url: path + '/summary', headers });
  assert.equal(stored.json().summary.text, summary.json().summary.text);
  assert.equal(calls.length, 2, 'persisted reads must not contact S2');
  assert.equal((await lstat(join(dataDir, 'semantic-analysis', 'mock', source.id + '.json'))).mode & 0o777, 0o600);

  rejectSummary = true;
  const failed = await app.inject({
    method: 'POST', url: path + '/summary', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.json().error.code, 'S2_ANALYSIS_FAILED');
  const preserved = await app.inject({ method: 'GET', url: path + '/summary', headers });
  assert.equal(preserved.json().summary.text, summary.json().summary.text, 'a failed action preserves the previous result');

  rejectSummary = false;
  missingProviderKey = true;
  const unconfigured = await app.inject({
    method: 'POST', url: path + '/summary', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(unconfigured.statusCode, 503);
  assert.equal(unconfigured.json().error.code, 'S2_PROVIDER_NOT_CONFIGURED');
  assert.match(unconfigured.json().error.message, /clé API/);
  assert.doesNotMatch(unconfigured.body, /deepseek/, 'S2 diagnostics stay on the S2 side');
  const kept = await app.inject({ method: 'GET', url: path + '/summary', headers });
  assert.equal(kept.json().summary.text, summary.json().summary.text);
  const unconfiguredConcepts = await app.inject({
    method: 'POST', url: path + '/concept-candidates', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(unconfiguredConcepts.json().error.code, 'S2_PROVIDER_NOT_CONFIGURED');

  missingProviderKey = false;
  const retried = await app.inject({
    method: 'POST', url: path + '/summary', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(retried.statusCode, 200, retried.body);
  assert.equal(retried.json().summary.text, summary.json().summary.text);
});

test('passes an optional summary length to S2 and keeps the stored result tied to its actual request', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s2-length-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('fixture.txt', '', Buffer.from(text), { kind: 'text' });
  await sources.save({ ...source, status: 'ready', prepared: {
    fullText: text,
    blocks: [{ blockId: 'b0001', text, kind: 'paragraph' }],
  } });
  const bodies: Array<Record<string, unknown>> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown> & { document: { documentId: string } };
    bodies.push(body);
    if (bodies.length > 1) return new Response('{}', { status: 503 });
    return new Response(JSON.stringify({
      documentId: body.document.documentId,
      processingLimits: [{ code: 'SUMMARY_LENGTH_MISMATCH', message: 'Le résumé reste plus court que la plage demandée.' }],
      summary: { text: 'Résumé court.', sourceBlockIds: ['b0001'] },
    }), { headers: { 'content-type': 'application/json' } });
  };
  const app = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, webPort: 5173 });
  await app.ready();
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const path = '/api/sources/' + source.id + '/summary';

  const generated = await app.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ summaryLength: { unit: 'words', value: 12 } }),
  });
  assert.equal(generated.statusCode, 200, generated.body);
  assert.deepEqual((bodies[0]!.options as Record<string, unknown>).summary, {
    length: { unit: 'words', value: 12, tolerancePercent: 10 },
  });
  assert.deepEqual(generated.json().summary.requestedLength, { unit: 'words', value: 12, tolerancePercent: 10 });
  assert.deepEqual(generated.json().summary.warnings, ['S2 signale : Le résumé reste plus court que la plage demandée.']);
  assert.equal(generated.json().summary.status, 'partial');

  const failed = await app.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ summaryLength: { unit: 'characters', value: 200, tolerancePercent: 5 } }),
  });
  assert.equal(failed.statusCode, 502);
  const preserved = await app.inject({ method: 'GET', url: path, headers });
  assert.deepEqual(preserved.json().summary.requestedLength, { unit: 'words', value: 12, tolerancePercent: 10 },
    'a failed request must not relabel the cached summary with the new preference');

  const invalid = await app.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ summaryLength: { unit: 'source_percent', value: 101, tolerancePercent: 10 } }),
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error.code, 'INVALID_S2_OPTIONS');

  const invalidUnitType = await app.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ summaryLength: { unit: ['source_percent'], value: 50, tolerancePercent: 10 } }),
  });
  assert.equal(invalidUnitType.statusCode, 400);
  assert.equal(invalidUnitType.json().error.code, 'INVALID_S2_OPTIONS');
  assert.equal(bodies.length, 2, 'invalid preferences are rejected before contacting S2');
});

test('preserves the S2 input size error as HTTP 413', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s2-too-large-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('large.txt', '', Buffer.from('fixture'), { kind: 'text' });
  const oversized = 'x'.repeat(maxS2RequestBytes);
  await sources.save({ ...source, status: 'ready', prepared: {
    fullText: oversized,
    blocks: [{ blockId: 'b0001', text: oversized, kind: 'paragraph' }],
  } });
  const app = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, webPort: 5173 });
  await app.ready();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const path = '/api/sources/' + source.id + '/summary';

  const state = await app.inject({ method: 'GET', url: path, headers });
  assert.deepEqual(state.json(), { enabled: true, mode: 'mock', simulated: true, canGenerate: false, reason: 'too_large', summary: null });
  const generated = await app.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(generated.statusCode, 413, generated.body);
  assert.equal(generated.json().error.code, 'S2_INPUT_TOO_LARGE');
});

test('reports disabled and unprepared S2 states without inventing results', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s2-disabled-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('fixture.txt', '', Buffer.from('fixture'), { kind: 'text' });
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173 });
  await app.ready();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const path = '/api/sources/' + source.id + '/concept-candidates';
  const state = await app.inject({ method: 'GET', url: path, headers });
  assert.deepEqual(state.json(), { enabled: false, mode: 'off', simulated: false, canGenerate: false, reason: 'disabled', analysis: null });
  const generate = await app.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(generate.statusCode, 503);
  assert.equal(generate.json().error.code, 'S2_DISABLED');
});

test('requires per-action transmission authorization in server-only LLM mode and isolates its cache from mock', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-s2-llm-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('fixture.txt', 'Contexte non transmis', Buffer.from(text), { kind: 'text' });
  await sources.save({ ...source, status: 'ready', prepared: {
    fullText: text,
    blocks: [{ blockId: 'b0001', text, kind: 'paragraph', sourceRef: { page: 1 } }],
  } });
  const modes: Array<string | null> = [];
  const s2Bodies: Array<Record<string, unknown>> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    modes.push(new Headers(init?.headers).get('x-execution-mode'));
    const request = JSON.parse(String(init?.body)) as Record<string, unknown> & { document: { documentId: string } };
    s2Bodies.push(request);
    return new Response(JSON.stringify({
      documentId: request.document.documentId,
      summary: { text: 'Résumé synthétique.', sourceBlockIds: ['b0001'] },
    }), { headers: { 'content-type': 'application/json' } });
  };
  const llm = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, s2Mode: 'llm', webPort: 5173 });
  await llm.ready();
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await llm.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const path = '/api/sources/' + source.id + '/summary';
  const initial = await llm.inject({ method: 'GET', url: path, headers });
  assert.deepEqual(initial.json(), { enabled: true, mode: 'llm', simulated: false, canGenerate: true, reason: null, summary: null });

  const silent = await llm.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' }, payload: '{}',
  });
  assert.equal(silent.statusCode, 400);
  assert.equal(silent.json().error.code, 'S2_TRANSMISSION_NOT_AUTHORIZED');
  assert.equal(modes.length, 0, 'missing consent must be rejected before S2');

  const lengthWithoutConsent = await llm.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ summaryLength: { unit: 'words', value: 20, tolerancePercent: 10 } }),
  });
  assert.equal(lengthWithoutConsent.statusCode, 400);
  assert.equal(lengthWithoutConsent.json().error.code, 'S2_TRANSMISSION_NOT_AUTHORIZED');
  assert.equal(modes.length, 0, 'a length preference never substitutes for per-request consent');

  const clientMode = await llm.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ authorizePreparedTextTransmission: true, mode: 'mock' }),
  });
  assert.equal(clientMode.statusCode, 400);
  assert.equal(modes.length, 0, 'the client cannot select or override S2 mode');

  const generatedAutomatically = await llm.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ authorizePreparedTextTransmission: true }),
  });
  assert.equal(generatedAutomatically.statusCode, 200, generatedAutomatically.body);
  assert.equal(generatedAutomatically.json().summary.executionMode, 'llm');
  assert.deepEqual(s2Bodies[0]!.options, { outputs: ['summary'] }, 'automatic length must be omitted from the S2 body');

  const generatedWithLength = await llm.inject({
    method: 'POST', url: path, headers: { ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify({ authorizePreparedTextTransmission: true, summaryLength: { unit: 'words', value: 20, tolerancePercent: 10 } }),
  });
  assert.equal(generatedWithLength.statusCode, 200, generatedWithLength.body);
  assert.equal(generatedWithLength.json().summary.executionMode, 'llm');
  assert.deepEqual(modes, ['llm', 'llm']);
  assert.deepEqual(Object.keys(s2Bodies[0]!).sort(), ['document', 'options']);
  assert.deepEqual(Object.keys(s2Bodies[1]!).sort(), ['document', 'options']);
  assert.deepEqual(s2Bodies[1]!.options, { outputs: ['summary'], summary: { length: { unit: 'words', value: 20, tolerancePercent: 10 } } });
  assert(s2Bodies.every(body => !('authorizePreparedTextTransmission' in body)), 'Knowledge-only consent must not alter the real S2 body contract');
  assert.equal((await lstat(join(dataDir, 'semantic-analysis', 'llm', source.id + '.json'))).mode & 0o777, 0o600);
  await assert.rejects(lstat(join(dataDir, 'semantic-analysis', 'mock', source.id + '.json')));
});
