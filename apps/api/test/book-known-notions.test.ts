import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { categorize, classifyBookNotions, type LibraryNotion } from '../src/book-known-notions.ts';
import type { ConceptAnalysis } from '../src/semantic-analysis.ts';
import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const notion = (title: string, state: LibraryNotion['state'], courseName = 'Astronomie'): LibraryNotion => ({ domainId: 'd', courseId: 'c', sectionId: 's',
  notionId: title + '-' + state, title, state, score: state === 'not-started' ? null : 50, courseName });
const analysis = (...titles: string[]): ConceptAnalysis => ({ status: 'ready', warnings: [], generatedAt: '2026-12-10T00:00:00.000Z', executionMode: 'mock',
  candidates: titles.map((title, index) => ({ title, citations: [{ blockId: 'b000' + index } as never] })) });

test('E11-US12/13: categories follow observed mastery only', () => {
  assert.equal(categorize([]), 'absent');
  assert.equal(categorize(['not-started']), 'not-started');
  assert.equal(categorize(['discovery', 'not-started']), 'learning');
  assert.equal(categorize(['fragile', 'in-progress']), 'fragile');
  assert.equal(categorize(['fragile', 'advanced']), 'mastered');
  const result = classifyBookNotions(analysis('Planète', 'planete TELLURIQUE', 'Étoile', 'Comète', 'Satellite'), [
    notion('Planète', 'mastered'), notion('Planète tellurique', 'fragile'), notion('Etoile', 'discovery'), notion('Satellite', 'not-started'),
    notion('Planète géante', 'mastered')]);
  assert.deepEqual(result.notions.map(item => [item.title, item.category, item.matches.length]),
    [['Planète', 'mastered', 1], ['planete TELLURIQUE', 'fragile', 1], ['Étoile', 'learning', 1], ['Comète', 'absent', 0], ['Satellite', 'not-started', 1]]);
  assert.deepEqual(result.summary, { mastered: 1, fragile: 1, learning: 1, notStarted: 1, absent: 1 });
  assert.equal(result.notions[0]!.matches[0]!.courseName, 'Astronomie');
  // The category reads every match, even past the five that are listed.
  const many = classifyBookNotions(analysis('Lune'), [...Array.from({ length: 5 }, () => notion('Lune', 'not-started')), notion('Lune', 'advanced')]);
  assert.deepEqual([many.notions[0]!.category, many.notions[0]!.matches.length, many.notions[0]!.matchCount], ['mastered', 5, 6]);
  assert.deepEqual(result.notions[3]!.blockIds, ['b0003']);
});

test('E11-US12/13: the route needs the chapter notions, then compares them with the library without calling S2', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-book-known-'));
  const sources = await makeSourceStore(dataDir);
  const prepared = { blocks: [
    { blockId: 'b0001', text: 'Les planètes', kind: 'chapter_title' as const, sourceRef: { page: 1 } },
    { blockId: 'b0002', text: 'Une planète tourne autour d’une étoile.', kind: 'paragraph' as const, sourceRef: { page: 1 } }],
    tableOfContents: [{ kind: 'chapter', title: 'Les planètes', blockId: 'b0001' }] };
  const source = await sources.create('livre.pdf', '', Buffer.from('%PDF-1.4 fictif'), { kind: 'pdf', title: 'Livre' });
  await sources.save({ ...source, status: 'ready', error: undefined, prepared });
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    calls++;
    const body = JSON.parse(String(init?.body)) as { document: { documentId: string } };
    return Response.json({ documentId: body.document.documentId, conceptCandidates: [{ label: 'Planète', definition: 'Astre.', sourceBlockIds: ['b0002'] }] });
  };
  const app = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, webPort: 5173 });
  await app.ready();
  t.after(async () => { globalThis.fetch = originalFetch; await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = '/api/sources/' + source.id + '/book-parts/outline-0/known-notions';
  const headers = { host: '127.0.0.1:undefined' };
  assert.deepEqual((({ status, canGenerate }) => [status, canGenerate])((await app.inject({ method: 'GET', url, headers })).json()), ['concepts_required', true]);
  const generated = await app.inject({ method: 'POST', url: '/api/sources/' + source.id + '/book-parts/outline-0/concept-candidates',
    headers: { ...headers, 'content-type': 'application/json' }, payload: '{}' });
  assert.equal(generated.statusCode, 200, generated.body);
  const known = await app.inject({ method: 'GET', url, headers });
  assert.equal(known.statusCode, 200, known.body);
  assert.deepEqual([known.json().status, known.json().notions.map((item: { category: string }) => item.category)], ['ready', ['absent']]);
  assert.equal(calls, 1, 'only the detection called S2');
});

test('E11-US11: chapters to work on come only from chapters whose notions were detected', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-book-targets-'));
  const sources = await makeSourceStore(dataDir);
  const prepared = { blocks: [
    { blockId: 'b0001', text: 'Les étoiles', kind: 'chapter_title' as const }, { blockId: 'b0002', text: 'Une étoile brille.', kind: 'paragraph' as const },
    { blockId: 'b0003', text: 'Les planètes', kind: 'chapter_title' as const }, { blockId: 'b0004', text: 'Une planète tourne.', kind: 'paragraph' as const }],
    tableOfContents: [{ kind: 'chapter', title: 'Les étoiles', blockId: 'b0001' }, { kind: 'chapter', title: 'Les planètes', blockId: 'b0003' }] };
  const source = await sources.create('livre.docx', '', Buffer.from('PK fictif'), { kind: 'docx', title: 'Livre' });
  await sources.save({ ...source, status: 'ready', error: undefined, prepared });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { document: { documentId: string } };
    return Response.json({ documentId: body.document.documentId, conceptCandidates: [{ label: 'Planète', definition: 'Astre.', sourceBlockIds: ['b0004'] }] });
  };
  const app = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, webPort: 5173 });
  await app.ready();
  t.after(async () => { globalThis.fetch = originalFetch; await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const headers = { host: '127.0.0.1:undefined' };
  await app.inject({ method: 'POST', url: '/api/sources/' + source.id + '/book-parts/outline-1/concept-candidates', headers: { ...headers, 'content-type': 'application/json' }, payload: '{}' });
  const targets = await app.inject({ method: 'GET', url: '/api/sources/' + source.id + '/book-targets', headers });
  assert.equal(targets.statusCode, 200, targets.body);
  assert.deepEqual(targets.json().parts.map((part: { partId: string; analysed: boolean; recommended?: boolean }) => [part.partId, part.analysed, part.recommended]),
    [['outline-0', false, undefined], ['outline-1', true, true]]);
  const text = await sources.create('note.txt', '', Buffer.from('x'), { kind: 'text', title: 'Note' });
  assert.equal((await app.inject({ method: 'GET', url: '/api/sources/' + text.id + '/book-targets', headers })).json().error.code, 'BOOK_DOCUMENT_REQUIRED');
});
