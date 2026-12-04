import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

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

test('real local annotation route bounds UTF-8 input and shares the book preparation reservation', { timeout: 15_000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-book-annotations-server-'));
  const ready = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  let preparations = 0;
  const s1 = createServer(async (req, res) => {
    for await (const _chunk of req) { /* Synthetic fixture only. */ }
    preparations++;
    ready.resolve();
    await finish.promise;
    const fullText = 'Revised synthetic text';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ sourceKind: 'file', fileFormat: 'pdf', fullText, processingLimits: [], blocks: [
      { blockId: 'b0001', kind: 'paragraph', sourceRef: { page: 1 }, fullTextRange: { start: 0, end: fullText.length, unit: 'character', format: 'plain' } },
    ] }));
  });
  const api = await makeApi({ dataDir, s1Port: await listen(s1), webPort: 5173 });
  const origin = 'http://127.0.0.1:' + await listen(api);
  t.after(async () => { finish.resolve(); await stop(api); await stop(s1); await rm(dataDir, { recursive: true, force: true }); });
  const store = await makeSourceStore(dataDir);
  const fixture = await import(new URL('../../../tests/fixtures/pdf.mjs', import.meta.url).href) as { makePdf(): Buffer };
  const source = await store.create('Livre fictif.pdf', '', fixture.makePdf(), { kind: 'pdf' });
  await store.save({ ...source, status: 'ready', prepared: { fullText: 'Premier passage', blocks: [
    { blockId: 'b0001', text: 'Premier passage', sourceRef: { page: 1 } },
  ] } });
  const bookUrl = origin + '/api/sources/' + source.id;
  const reading = await (await fetch(bookUrl + '/book')).json() as { book: { version: string } };
  const url = bookUrl + '/book/segments/p1/critical-annotations?version=' + reading.book.version;
  const list = async () => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    return await response.json();
  };
  const post = (body: string | Buffer, headers: Record<string, string> = {}) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body,
  });
  async function error(response: Response, status: number, code: string) {
    assert.equal(response.status, status);
    assert.equal((await response.json() as { error: { code: string } }).error.code, code);
  }
  assert.deepEqual(await list(), { annotations: [], olderVersionCount: 0 });
  assert.deepEqual(await readdir(join(dataDir, 'book-critical-annotations')), []);
  const body = JSON.stringify({ type: 'nuance', justification: 'À vérifier' });
  await error(await post(body, { origin: 'https://other.invalid' }), 403, 'ORIGIN_DENIED');
  await error(await post(body, { 'content-type': 'text/plain' }), 415, 'JSON_REQUIRED');
  await error(await post(Buffer.from([0xc3, 0x28])), 400, 'INVALID_BOOK_CRITICAL_ANNOTATION');
  await error(await post(' '.repeat(32769)), 413, 'BOOK_ANNOTATION_BODY_TOO_LARGE');

  const escaped = '{"type":"nuance","justification":"' + '\\u5b57'.repeat(4000) + '"}';
  assert(Buffer.byteLength(escaped) > 24_000);
  const created = await post(escaped);
  assert.equal(created.status, 201);
  const saved = await created.json() as { annotation: { justification: string } };
  assert.equal(saved.annotation.justification, '字'.repeat(4000));
  assert.deepEqual(await list(), { annotations: [saved.annotation], olderVersionCount: 0 });
  assert.equal(preparations, 0, 'annotation never requests preparation');
  assert.deepEqual(await readdir(join(dataDir, 'book-reading')), []);
  assert.deepEqual(await readdir(join(dataDir, 'book-manual-study')), []);

  const noteFile = join(dataDir, 'book-critical-annotations', source.id + '.json');
  const before = await readFile(noteFile);
  const pending = fetch(bookUrl + '/prepare', { method: 'POST' });
  try {
    await ready.promise;
    await error(await post(body), 409, 'STALE_BOOK_VERSION');
    assert.deepEqual(await readFile(noteFile), before);
  } finally { finish.resolve(); }
  const reprepare = await pending;
  assert.equal(reprepare.status, 200);
  await reprepare.json();
  await error(await fetch(url), 409, 'STALE_BOOK_VERSION');
});
