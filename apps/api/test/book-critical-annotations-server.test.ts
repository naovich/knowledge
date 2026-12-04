import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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
  const saved = await created.json() as { annotation: { id: string; justification: string; status: string; revision: number } };
  assert.equal(saved.annotation.justification, '字'.repeat(4000));
  assert.deepEqual(await list(), { annotations: [saved.annotation], olderVersionCount: 0 });
  assert.equal(preparations, 0, 'annotation never requests preparation');
  assert.deepEqual(await readdir(join(dataDir, 'book-reading')), []);
  assert.deepEqual(await readdir(join(dataDir, 'book-manual-study')), []);

  const noteFile = join(dataDir, 'book-critical-annotations', source.id + '.json');
  const patchUrl=url.replace('?version=', '/'+saved.annotation.id+'?version=');
  const patch=(status:string,expectedRevision:number,target=patchUrl)=>fetch(target,{
    method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({status,expectedRevision}),
  });
  assert.equal(saved.annotation.status,'proposed');
  assert.equal(saved.annotation.revision,1);
  // A pre-status snapshot can be used without rewriting it on GET or unchanged PATCH.
  const legacy=JSON.parse(await readFile(noteFile,'utf8'));
  delete legacy.annotations[0].status;
  delete legacy.annotations[0].revision;
  const legacyBytes=JSON.stringify(legacy);
  await writeFile(noteFile,legacyBytes);
  assert.deepEqual(await list(), { annotations: [saved.annotation], olderVersionCount: 0 });
  assert.equal((await patch('proposed',1)).status,200);
  assert.equal(await readFile(noteFile,'utf8'),legacyBytes);
  await error(await patch('finished',1),400,'INVALID_BOOK_ANNOTATION_STATUS');
  await error(await patch('validated',0),400,'INVALID_BOOK_ANNOTATION_STATUS');
  const confirmed=await patch('validated',1);
  assert.equal(confirmed.status,200);
  assert.deepEqual(await confirmed.json(),{annotation:{...saved.annotation,status:'validated',revision:2}});
  await error(await patch('ignored',1),409,'STALE_BOOK_ANNOTATION_REVISION');
  const ignored=await patch('ignored',2);
  assert.equal(ignored.status,200);
  assert.deepEqual(await ignored.json(),{annotation:{...saved.annotation,status:'ignored',revision:3}});
  const archived=await patch('archived',3);
  assert.equal(archived.status,200);
  assert.deepEqual(await archived.json(),{annotation:{...saved.annotation,status:'archived',revision:4}});

  const other=await store.create('Autre livre fictif.pdf','',fixture.makePdf(),{kind:'pdf'});
  await store.save({...other,status:'ready',prepared:{fullText:'Autre passage',blocks:[
    {blockId:'b0001',text:'Autre passage',sourceRef:{page:1}},
  ]}});
  const otherUrl=origin+'/api/sources/'+other.id;
  const otherReading=await (await fetch(otherUrl+'/book')).json() as {book:{version:string}};
  await error(await patch('validated',4,otherUrl+'/book/segments/p1/critical-annotations/'+saved.annotation.id+
    '?version='+otherReading.book.version),404,'BOOK_ANNOTATION_NOT_FOUND');
  const before = await readFile(noteFile);
  const pending = fetch(bookUrl + '/prepare', { method: 'POST' });
  try {
    await ready.promise;
    await error(await post(body), 409, 'STALE_BOOK_VERSION');
    await error(await patch('validated',4),409,'STALE_BOOK_VERSION');
    assert.deepEqual(await readFile(noteFile), before);
  } finally { finish.resolve(); }
  const reprepare = await pending;
  assert.equal(reprepare.status, 200);
  await reprepare.json();
  await error(await fetch(url), 409, 'STALE_BOOK_VERSION');
  await error(await patch('validated',4),409,'STALE_BOOK_VERSION');
  const refreshed=await (await fetch(bookUrl+'/book')).json() as {book:{version:string}};
  await error(await patch('validated',4,patchUrl.replace(reading.book.version,refreshed.book.version)),404,'BOOK_ANNOTATION_NOT_FOUND');
  const history=await fetch(bookUrl+'/book/critical-annotation-history?version='+refreshed.book.version);
  assert.equal(history.status,200);
  assert.deepEqual(await history.json(),{annotations:[{...saved.annotation,status:'archived',revision:4,origin:{
    version:reading.book.version,segmentId:'p1',label:'Livre fictif.pdf · Page 1',page:1,
  }}]});
  assert.deepEqual(await readFile(noteFile),before);
});
