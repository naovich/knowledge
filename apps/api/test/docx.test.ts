import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { isDocxContainer, isLegacyDocContainer } from '../src/docx.ts';
import { docMime, docxMime, type Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';

const fixture = await readFile(new URL('../../../tests/fixtures/office.docx', import.meta.url));
const legacy = await readFile(new URL('../../../tests/fixtures/office.doc', import.meta.url));
const caption = 'triangle ALTITUDE EXERCISE';
const listing = (origin:string) => fetch(origin + '/api/sources');
const upload = (origin: string, filename = 'Support fictif.docx', bytes = fixture) => {
  const data = new FormData();
  data.set('file', new Blob([new Uint8Array(bytes)], { type: /\.doc$/i.test(filename) ? docMime : docxMime }), filename);
  data.set('context', 'Contexte synthétique local');
  return fetch(origin + '/api/sources/docx', { method: 'POST', body: data });
};

async function port(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

test('rejects invalid and truncated Word containers', () => {
  assert(isDocxContainer(fixture));
  assert.equal(isDocxContainer(fixture.subarray(0, -1)), false);
  assert.equal(isDocxContainer(Buffer.from('%PDF-1.7')), false);
  const mismatch = Buffer.from(fixture);
  const name = Buffer.from('word/document.xml');
  const first = mismatch.indexOf(name);
  mismatch[first] = 0x58;
  assert.equal(isDocxContainer(mismatch), false);
  assert(isLegacyDocContainer(legacy));
  assert.equal(isLegacyDocContainer(fixture), false);
  assert.equal(isLegacyDocContainer(legacy.subarray(0, -1)), false);
});

const actual = Number(process.env.KNOWLEDGE_TEST_S1_PORT ?? 0);
for (const mode of ['fixture', 'native'] as const) test('DOCX round trip via ' + mode, { skip: mode === 'native' && !actual }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-word-'));
  t.after(() => rm(dataDir, { recursive:true, force:true }));
  let observed = '';
  const stub = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (data:Buffer) => chunks.push(data));
    req.on('end', () => {
      observed = Buffer.concat(chunks).toString('latin1');
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({ sourceKind:'file', fileFormat:'docx', fullText:caption,
        metadata:{wordCount:3}, blocks:[{blockId:'b0001',kind:'paragraph',fullTextRange:{start:0,end:caption.length,unit:'character',format:'plain'}}],
        processingLimits:[{code:'UNREADABLE_ZONE',message:'Une zone fictive ne peut pas être lue.'}]}));
    });
  });
  const s1Port = mode === 'native' ? actual : await port(stub);
  if (stub.listening) t.after(() => new Promise<void>(resolve => stub.close(() => resolve())));
  const api = await makeApi({ dataDir, s1Port, webPort:5173 });
  const origin = 'http://127.0.0.1:' + await port(api);
  t.after(() => new Promise<void>(resolve => api.close(() => resolve())));
  assert.equal((await upload(origin, 'invalid.docx', Buffer.from('broken'))).status, 415);
  assert.equal((await upload(origin, 'legacy.doc')).status, 415);
  assert.deepEqual(await (await listing(origin)).json(), {sources:[]});
  const result = await upload(origin);
  assert.equal(result.status, 201);
  const {source} = await result.json() as {source:Source};
  assert.equal(source.kind, 'docx');
  assert.equal(source.context, 'Contexte synthétique local');
  assert.equal(source.status, mode === 'fixture' ? 'partial' : 'ready', JSON.stringify(source));
  assert.match(source.prepared?.fullText ?? '', /ALTITUDE EXERCISE/);
  assert(source.prepared?.blocks?.some(block => block.blockId && block.text.includes(caption)));
  assert(source.prepared?.metadata?.wordCount);
  if (mode === 'fixture') {
    assert(observed.includes('filename="source.docx"'));
    assert(observed.includes(docxMime));
    assert(!observed.includes(source.context));
    assert.equal(source.prepared?.processingLimits?.[0]?.code, 'UNREADABLE_ZONE');
  }
  const saved = await fetch(origin + '/api/sources/' + source.id);
  assert.deepEqual(await saved.json(), {source});
  const original = await fetch(origin + '/api/sources/' + source.id + '/original');
  assert.equal(original.headers.get('content-type'), docxMime);
  assert.match(original.headers.get('content-disposition') ?? '', /^attachment;/);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), fixture);
});

for (const mode of ['fixture', 'native'] as const) test('legacy DOC round trip via ' + mode, { skip: mode === 'native' && !actual }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-doc-'));
  t.after(() => rm(dataDir, { recursive:true, force:true }));
  let observed = '';
  const stub = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (data:Buffer) => chunks.push(data));
    req.on('end', () => {
      observed = Buffer.concat(chunks).toString('latin1');
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({ sourceKind:'file', fileFormat:'doc', fullText:caption, metadata:{wordCount:3},
        blocks:[{blockId:'b0001',kind:'paragraph',fullTextRange:{start:0,end:caption.length,unit:'character',format:'plain'}}], processingLimits:[] }));
    });
  });
  const s1Port = mode === 'native' ? actual : await port(stub);
  if (stub.listening) t.after(() => new Promise<void>(resolve => stub.close(() => resolve())));
  const api = await makeApi({ dataDir, s1Port, webPort:5173 });
  const origin = 'http://127.0.0.1:' + await port(api);
  t.after(() => new Promise<void>(resolve => api.close(() => resolve())));
  assert.equal((await upload(origin, 'faux.doc', fixture)).status, 415);
  const result = await upload(origin, 'Ancien support.doc', legacy);
  assert.equal(result.status, 201);
  const {source} = await result.json() as {source:Source};
  assert.equal(source.kind, 'docx');
  assert.equal(source.status, 'ready', JSON.stringify(source));
  assert.match(source.prepared?.fullText ?? '', /ALTITUDE EXERCISE/);
  if (mode === 'fixture') {
    assert(observed.includes('filename="source.doc"'));
    assert(observed.includes(docMime));
  }
  const original = await fetch(origin + '/api/sources/' + source.id + '/original');
  assert.equal(original.headers.get('content-type'), docMime);
  assert.match(original.headers.get('content-disposition') ?? '', /^attachment; filename="source.doc"/);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), legacy);
});
