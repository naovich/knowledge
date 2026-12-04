import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ManualStudy } from '../src/book-manual-study.ts';
import { makeApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function stop(server: Server) {
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
}

test('manual study stays explicit, versioned and blocked while the same book is preparing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-book-manual-http-'));
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let preparations = 0;
  const s1 = createServer(async (req, res) => {
    for await (const _chunk of req) { /* Synthetic fixture only. */ }
    preparations++;
    started.resolve();
    await gate.promise;
    const fullText = 'Revised synthetic text';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ sourceKind: 'file', fileFormat: 'pdf', fullText, processingLimits: [], blocks: [
      { blockId: 'b0001', kind: 'chapter_title', sourceRef: { page: 1 }, fullTextRange: { start: 0, end: fullText.length, unit: 'character', format: 'plain' } },
    ], tableOfContents: [{ kind: 'chapter', blockId: 'b0001', title: 'Revised title', sourceRef: { page: 1 } }] }));
  });
  const api = await makeApi({ dataDir: root, s1Port: await listen(s1), webPort: 5173 });
  const origin = 'http://127.0.0.1:' + await listen(api);
  t.after(async () => {
    gate.resolve();
    await stop(api);
    await stop(s1);
    await rm(root, { recursive: true, force: true });
  });
  const sources = await makeSourceStore(root);
  const fixture = await import(new URL('../../../tests/fixtures/pdf.mjs', import.meta.url).href) as { makePdf(): Buffer };
  const source = await sources.create('Livre fictif.pdf', 'données locales fictives', fixture.makePdf(), { kind: 'pdf' });
  await sources.save({ ...source, status: 'ready', prepared: {
    fullText: 'Chapter One',
    blocks: [{ blockId: 'b0001', kind: 'chapter_title', text: 'Chapter One', sourceRef: { page: 1 } }],
    tableOfContents: [{ kind: 'chapter', title: 'Chapter One', blockId: 'b0001', sourceRef: { page: 1 } }],
  } });
  const sourcePath = origin + '/api/sources/' + source.id;
  const url = sourcePath + '/book/manual-study';
  const empty = await fetch(url);
  assert.equal(empty.status, 200);
  const initial = await empty.json() as ManualStudy;
  assert.equal(initial.state, 'empty');
  assert.equal(initial.revision, 0);
  assert.deepEqual(await readdir(join(root, 'book-manual-study')), []);
  const book = await (await fetch(sourcePath + '/book')).json() as { book: { segments: { id: string }[] } };
  const id = book.book.segments[0]!.id;
  const body = { version: initial.version, revision: 0, selected: [id], completed: [id] };
  const put = async (value: unknown = body, headers: Record<string, string> = {}) => await fetch(url, {
    method: 'PUT', headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(value),
  });
  async function expectError(response: Response, status: number, code: string) {
    assert.equal(response.status, status);
    assert.equal((await response.json() as { error: { code: string } }).error.code, code);
  }
  await expectError(await put(body, { origin: 'https://other.invalid' }), 403, 'ORIGIN_DENIED');
  await expectError(await put(body, { 'content-type': 'text/plain' }), 415, 'JSON_REQUIRED');
  await expectError(await put({ ...body, selected: ['p' + '1'.repeat(8192)] }), 413, 'MANUAL_STUDY_BODY_TOO_LARGE');
  await expectError(await put({ ...body, fabricated: true }), 400, 'INVALID_MANUAL_STUDY');
  const save = await put();
  assert.equal(save.status, 200);
  const saved = await save.json() as ManualStudy;
  assert.deepEqual(saved, { ...body, revision: 1, state: 'active' });
  assert.deepEqual(await (await fetch(url)).json(), saved);
  assert.equal(preparations, 0, 'manual GET/PUT never invokes preparation');

  const pending = fetch(sourcePath + '/prepare', { method: 'POST' });
  try {
    await started.promise;
    await expectError(await put({ ...body, revision: 1, completed: [] }), 409, 'STALE_BOOK_VERSION');
    assert.deepEqual(await (await fetch(url)).json(), saved);
  } finally { gate.resolve(); }
  const reprepare = await pending;
  assert.equal(reprepare.status, 200);
  await reprepare.json();
  const stale = await (await fetch(url)).json() as ManualStudy;
  assert.equal(stale.state, 'stale');
  assert.notEqual(stale.version, saved.version);
  assert.deepEqual(stale.selected, []);
  assert.deepEqual(stale.completed, []);
});
