import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { bookPartPrepared, bookParts } from '../src/book-study.ts';
import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const headers = { host: '127.0.0.1:undefined' };
const prepared = {
  blocks: [
    { blockId: 'b0001', text: 'Chapitre 1 : Les étoiles', kind: 'chapter_title' as const, sourceRef: { page: 1 } },
    { blockId: 'b0002', text: 'Les étoiles produisent de la lumière.', kind: 'paragraph' as const, sourceRef: { page: 1 } },
    { blockId: 'b0003', text: 'Chapitre 2 : Les planètes', kind: 'chapter_title' as const, sourceRef: { page: 2 } },
    { blockId: 'b0004', text: 'Les planètes orbitent autour des étoiles.', kind: 'paragraph' as const, sourceRef: { page: 2 } },
    { blockId: 'b0005', text: 'Elles ne produisent pas de lumière.', kind: 'paragraph' as const, sourceRef: { page: 3 } },
  ],
  tableOfContents: [
    { kind: 'chapter', title: 'Les étoiles', blockId: 'b0001', sourceRef: { page: 1 } },
    { kind: 'chapter', title: 'Les planètes', blockId: 'b0003', sourceRef: { page: 2 } },
  ],
};

test('E11: a book part keeps only its own blocks, up to the next part', () => {
  assert.deepEqual(bookPartPrepared(prepared, 'outline-0')!.prepared.blocks!.map(block => block.blockId), ['b0001', 'b0002']);
  const second = bookPartPrepared(prepared, 'outline-1')!;
  assert.equal(second.title, 'Les planètes');
  assert.deepEqual(second.prepared.blocks!.map(block => block.blockId), ['b0003', 'b0004', 'b0005']);
  assert.deepEqual(second.prepared.tableOfContents!.map(entry => entry.title), ['Les planètes']);
  assert.equal(bookPartPrepared(prepared, 'outline-9'), null);
  // S1 names outline entries `chapter`; older preparations used `chapter_title`: both give chapters.
  assert.equal(bookParts(prepared).mode, 'chapters');
  assert.equal(bookParts({ ...prepared, tableOfContents: prepared.tableOfContents.map(entry => ({ ...entry, kind: 'chapter_title' })) }).mode, 'chapters');
  assert.equal(bookParts({ ...prepared, tableOfContents: prepared.tableOfContents.map(entry => ({ ...entry, kind: 'section' })) }).mode, 'sections');
  // Two parts on the same block: the first one is empty, never a copy of the second.
  const samePage = { ...prepared, tableOfContents: [{ kind: 'chapter', title: 'A', sourceRef: { page: 2 } }, { kind: 'chapter', title: 'B', sourceRef: { page: 2 } }, { kind: 'chapter', title: 'C', sourceRef: { page: 3 } }] };
  assert.equal(bookPartPrepared(samePage, 'outline-0'), null);
  assert.deepEqual(bookPartPrepared(samePage, 'outline-1')!.prepared.blocks!.map(block => block.blockId), ['b0003', 'b0004']);
  // Only this part's processing limits (and the document-wide ones) follow it.
  const limited = { ...prepared, processingLimits: [{ code: 'OCR', message: 'page 3', sourceRef: { page: 3 } }, { code: 'ALL', message: 'tout' }] };
  assert.deepEqual(bookPartPrepared(limited, 'outline-0')!.prepared.processingLimits!.map(limit => limit.code), ['ALL']);
  assert.deepEqual(bookPartPrepared(limited, 'outline-1')!.prepared.processingLimits!.map(limit => limit.code), ['OCR', 'ALL']);
  // The last listed part of a long outline ends where the next (unlisted) part begins.
  const long = {
    blocks: Array.from({ length: 130 }, (_, index) => ({ blockId: 'b' + String(index + 1).padStart(4, '0'), text: 'Texte ' + index, kind: 'paragraph' as const })),
    tableOfContents: Array.from({ length: 130 }, (_, index) => ({ kind: 'chapter', title: 'Ch ' + index, blockId: 'b' + String(index + 1).padStart(4, '0') })),
  };
  assert.equal(bookParts(long).truncated, true);
  assert.deepEqual(bookPartPrepared(long, 'outline-119')!.prepared.blocks!.map(block => block.blockId), ['b0120']);
  assert.equal(bookPartPrepared(long, 'outline-125'), null, 'a part not offered cannot be analysed');
  assert.equal(bookPartPrepared(null, 'outline-0'), null);
});

test('E11-US04 and E11-US06: S2 gets only the chosen chapter, and each chapter keeps its own result', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-book-part-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('livre.pdf', '', Buffer.from('%PDF-1.4 fictif'), { kind: 'pdf', title: 'Livre fictif' });
  await sources.save({ ...source, status: 'ready', error: undefined, prepared });
  const text = await sources.create('note.txt', '', Buffer.from('x'), { kind: 'text', title: 'Note' });
  await sources.save({ ...text, status: 'ready', error: undefined, prepared });
  const sent: Array<{ fullText: string; blocks: string[] }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { document: { documentId: string; fullText: string; blocks: Array<{ blockId: string }> }; options: { outputs: string[] } };
    sent.push({ fullText: body.document.fullText, blocks: body.document.blocks.map(block => block.blockId) });
    const ids = body.document.blocks.map(block => block.blockId);
    if (body.options.outputs[0] === 'summary')
      return Response.json({ documentId: body.document.documentId, summary: { text: 'Résumé du chapitre ' + ids[0], sourceBlockIds: [ids[1], 'b0002'] } });
    return Response.json({ documentId: body.document.documentId, conceptCandidates: [{ label: 'Planète', definition: 'Astre en orbite.', sourceBlockIds: [ids.at(-1)] }] });
  };
  const app = await buildApi({ dataDir, s1Port: 1, s2Port: 4319, webPort: 5173 });
  await app.ready();
  t.after(async () => { globalThis.fetch = originalFetch; await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const base = '/api/sources/' + source.id + '/book-parts/';
  const post = (url: string) => app.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: '{}' });

  const empty = await app.inject({ method: 'GET', url: base + 'outline-1/summary', headers });
  assert.equal(empty.statusCode, 200, empty.body);
  assert.equal(empty.json().summary, null);
  assert.equal(sent.length, 0, 'reading never calls S2');

  const summary = await post(base + 'outline-1/summary');
  assert.equal(summary.statusCode, 200, summary.body);
  assert.deepEqual(sent[0]!.blocks, ['b0003', 'b0004', 'b0005']);
  assert.ok(!sent[0]!.fullText.includes('étoiles produisent'), 'the other chapter is never sent');
  assert.equal(summary.json().summary.text, 'Résumé du chapitre b0003');
  assert.deepEqual(summary.json().summary.citations, [{ blockId: 'b0004', page: 2 }], 'a block outside the chapter is not cited');

  // Another chapter has its own result; the first one stays.
  assert.equal((await app.inject({ method: 'GET', url: base + 'outline-0/summary', headers })).json().summary, null);
  assert.equal((await app.inject({ method: 'GET', url: base + 'outline-1/summary', headers })).json().summary.text, 'Résumé du chapitre b0003');
  assert.equal((await app.inject({ method: 'GET', url: '/api/sources/' + source.id + '/summary', headers })).json().summary, null, 'the whole-book summary is separate');

  const concepts = await post(base + 'outline-0/concept-candidates');
  assert.equal(concepts.statusCode, 200, concepts.body);
  assert.deepEqual(sent[1]!.blocks, ['b0001', 'b0002']);
  assert.deepEqual(concepts.json().analysis.candidates.map((item: { title: string }) => item.title), ['Planète']);

  assert.equal((await post(base + 'outline-7/summary')).json().error.code, 'BOOK_PART_NOT_FOUND');
  const missing = await app.inject({ method: 'GET', url: base + 'outline-7/summary', headers });
  assert.equal(missing.statusCode, 200, 'reading a missing part is a state, not an error');
  assert.deepEqual([missing.json().canGenerate, missing.json().reason, missing.json().summary], [false, 'part_empty', null]);
  assert.equal((await app.inject({ method: 'GET', url: '/api/sources/' + text.id + '/book-parts/outline-0/summary', headers })).json().error.code, 'BOOK_DOCUMENT_REQUIRED');
  assert.equal(sent.length, 2);
});
