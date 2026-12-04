import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32 } from 'node:zlib';

import { imageUploadLimit, sniffImage } from '../src/image.ts';
import type { Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';

const png = await readFile(new URL('../../../tests/fixtures/diagram.png', import.meta.url));
const jpg = await readFile(new URL('../../../tests/fixtures/diagram.jpg', import.meta.url));
const text = 'SYNTHETIC TRIANGLE\nALTITUDE EXERCISE';
const listing = (origin: string) => fetch(origin + '/api/sources');
const upload = (origin: string, filename = 'Schéma fictif.png', bytes: Uint8Array = png, type = 'image/png') => {
  const data = new FormData();
  data.set('file', new Blob([new Uint8Array(bytes)], { type }), filename);
  data.set('context', 'Contexte synthétique local');
  return fetch(origin + '/api/sources/image', { method: 'POST', body: data });
};

async function port(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

test('images use bounded trusted signatures, pixel counts and validated framing', async () => {
  assert.equal(await sniffImage(png), 'image/png');
  assert.equal(await sniffImage(jpg), 'image/jpeg');
  assert.equal(await sniffImage(png.subarray(0, -12)), undefined);
  assert.equal(await sniffImage(jpg.subarray(0, -2)), undefined);
  assert.equal(await sniffImage(Buffer.concat([jpg, Buffer.from('<script>')])), undefined);
  const large = Buffer.from(png);
  large.writeUInt32BE(8193, 16);
  large.writeUInt32BE(crc32(large.subarray(12, 29)), 29);
  assert.equal(await sniffImage(large), undefined);
  const badData = Buffer.from(png);
  const idat = badData.indexOf('IDAT');
  const end = idat + 4 + badData.readUInt32BE(idat - 4);
  badData[idat + 4] = 0;
  badData.writeUInt32BE(crc32(badData.subarray(idat, end)), end);
  assert.equal(await sniffImage(badData), undefined);
});

const actual = Number(process.env.KNOWLEDGE_TEST_S1_PORT ?? 0);
for (const mode of ['fixture', 'native'] as const) test('PNG and JPEG local OCR import via ' + mode, { skip: mode === 'native' && !actual }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-image-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  let observed = '';
  let execution: unknown;
  let outcome: 'partial' | 'empty' | 'error' = 'partial';
  const stub = createServer((req, res) => {
    execution = req.headers['x-execution-mode'];
    const chunks: Buffer[] = [];
    req.on('data', (data: Buffer) => chunks.push(data));
    req.on('end', () => {
      observed = Buffer.concat(chunks).toString('latin1');
      res.setHeader('content-type', 'application/json');
      if (outcome === 'error') { res.writeHead(500).end(); return; }
      res.end(JSON.stringify({ sourceKind: 'image', fullText: outcome === 'partial' ? text : '[asset:image:a001]',
        blocks: outcome === 'partial' ? [{blockId: 'b0001', kind: 'paragraph', sourceRef: {elementType: 'image'},
          fullTextRange: {start: 0, end: text.length, unit: 'character', format: 'plain'}}] : [{blockId:'b0001',kind:'image', sourceRef:{elementType:'image'},
            fullTextRange:{start:0,end:18,unit:'character',format:'plain'}}],
        processingLimits: [{code: outcome === 'partial' ? 'UNREADABLE_ZONE' : 'OCR_UNAVAILABLE', message: 'Avertissement de contrôle.'}]}));
    });
  });
  const s1Port = mode === 'native' ? actual : await port(stub);
  if (stub.listening) t.after(() => new Promise<void>(resolve => stub.close(() => resolve())));
  const api = await makeApi({ dataDir, s1Port, webPort: 5173 });
  const origin = 'http://127.0.0.1:' + await port(api);
  t.after(() => new Promise<void>(resolve => api.close(() => resolve())));
  assert.equal((await upload(origin, 'foreign.png', Buffer.from('<svg></svg>'))).status, 415);
  assert.equal((await upload(origin, 'incoherent.png', jpg)).status, 415);
  assert.equal((await upload(origin, 'wrong.jpg', jpg, 'image/png')).status, 415);
  assert.equal((await upload(origin, 'large.png', Buffer.alloc(imageUploadLimit + 1))).status, 413);
  assert.deepEqual(await (await listing(origin)).json(), {sources: []});
  for (const [bytes, filename, mimeType] of [[png, 'Schéma.png', 'image/png'], [jpg, 'Photo.jpeg', 'image/jpeg']] as const) {
    const response = await upload(origin, filename, bytes, mimeType);
    assert.equal(response.status, 201);
    const { source } = await response.json() as { source: Source };
    assert.equal(source.kind, 'image');
    assert.equal(source.mimeType, mimeType);
    assert.equal(source.context, 'Contexte synthétique local');
    assert.equal(source.status, mode === 'fixture' ? 'partial' : 'ready', JSON.stringify(source));
    assert.match(source.prepared?.fullText ?? '', /ALTITUDE EXERCISE/);
    if (mode === 'fixture') {
      assert.equal(execution, 'native');
      assert.match(observed, /"kind":"image"/);
      assert.match(observed, /"scannedDocumentMode":"ocr"/);
      assert.match(observed, /"assetDelivery":"metadata_only"/);
      assert(!observed.includes(source.context));
      assert.equal(source.prepared?.processingLimits?.[0]?.code, 'UNREADABLE_ZONE');
      assert.deepEqual(source.prepared?.blocks?.[0]?.sourceRef, {elementType: 'image'});
    }
    const original = await fetch(origin + '/api/sources/' + source.id + '/original');
    assert.equal(original.headers.get('content-type'), mimeType);
    assert.equal(original.headers.get('x-content-type-options'), 'nosniff');
    assert.match(original.headers.get('content-disposition') ?? '', /^inline;/);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
    const saved = await fetch(origin + '/api/sources/' + source.id);
    assert.deepEqual(await saved.json(), {source});
    if (mode === 'fixture') {
      outcome = 'error';
      const { source: errored } = await (await fetch(origin + '/api/sources/' + source.id + '/prepare', {method:'POST'})).json() as {source:Source};
      assert.equal(errored.status, 'error');
      assert.deepEqual(errored.prepared, source.prepared);
      outcome = 'partial';
    }
  }
  if (mode === 'fixture') {
    outcome = 'empty';
    const { source } = await (await upload(origin)).json() as { source: Source };
    assert.equal(source.status, 'empty');
    assert.equal(source.prepared?.fullText?.trim(), '');
    assert.deepEqual(source.prepared?.blocks, [{blockId:'b0001',kind:'image',text:'', sourceRef:{elementType:'image'}}]);
    assert.equal(source.prepared?.processingLimits?.[0]?.code, 'OCR_UNAVAILABLE');
  }
});
