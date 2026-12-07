import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';

function pdfFixture() {
  const commands = 'BT /F1 14 Tf 50 700 Td (Synthetic Knowledge source 17) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(commands) + ' >>\nstream\n' + commands + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + (offsets.length + 1) + '\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (offsets.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new Uint8Array(Buffer.from(pdf));
}
const bytes = pdfFixture();
const text = 'Synthetic Knowledge source 17';
async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function close(server: Server) {
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
}
const url = (port: number, pathname = '/api/sources') => 'http://127.0.0.1:' + port + pathname;
const upload = (context?: string, blob = new Blob([bytes], { type: 'application/pdf' })) => {
  const body = new FormData();
  body.set('file', blob, 'Support fictif.pdf');
  if (context !== undefined) body.set('context', context);
  return body;
};

test('saves original, sends only PDF/metadata to S1, and returns persisted extraction with page references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-api-test-'));
  let received = 0;
  let mockError: unknown;
  const s1 = createServer((req, res) => {
    void (async () => {
      received++;
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/document/prepare');
      assert.equal(req.headers['x-execution-mode'], 'native');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('latin1');
      assert(body.includes('name="source"\r\nContent-Type: application/json'));
      assert(body.includes('name="options"\r\nContent-Type: application/json'));
      assert(body.includes('name="file"; filename="source.pdf"'));
      assert(body.includes(Buffer.from(bytes).toString('latin1')));
      assert(!body.includes('Contexte local fictif'));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        sourceKind: 'file', fileFormat: 'pdf', fullText: text, processingLimits: [],
        blocks: [{ blockId: 'b0001', kind: 'section_title', fullTextRange: { start: 0, end: text.length, unit: 'character', format: 'plain' }, sourceRef: { page: 1 } }],
        tableOfContents: [{ kind: 'page', blockId: 'b0001', sourceRef: { page: 1 } }],
      }));
    })().catch(error => {mockError = error; res.statusCode = 500; res.end();});
  });
  const s1Port = await listen(s1);
  let api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
  try {
    let port = await listen(api);
    const response = await fetch(url(port), { method: 'POST', body: upload('  Contexte local fictif  '),
      headers: { origin: 'http://127.0.0.1:5173' } });
    assert.ifError(mockError);
    assert.equal(response.status, 201);
    const { source } = await response.json() as { source: Source };
    assert.equal(received, 1);
    assert.equal(source.status, 'ready');
    assert.equal(source.filename, 'Support fictif.pdf');
    assert.equal(source.context, 'Contexte local fictif');
    assert.deepEqual(source.prepared?.blocks, [{ blockId: 'b0001', text, kind: 'section_title', sourceRef: { page: 1 },
      fullTextRange: { start: 0, end: text.length, unit: 'character', format: 'plain' } }]);
    assert.deepEqual(source.prepared?.tableOfContents, [{ kind: 'page', blockId: 'b0001', sourceRef: { page: 1 } }]);
    assert.equal((await stat(join(root, source.id, 'original.pdf'))).mode & 0o777, 0o600);
    assert.equal((await stat(join(root, source.id))).mode & 0o777, 0o700);

    await close(api);
    api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
    port = await listen(api);
    assert.deepEqual(await (await fetch(url(port))).json(), { sources: [{ ...source, prepared: null }] });
    assert.deepEqual(await (await fetch(url(port) + '/' + source.id)).json(), { source });
    const original = await fetch(url(port) + '/' + source.id + '/original');
    assert.equal(original.status, 200);
    assert.equal(original.headers.get('content-type'), 'application/pdf');
    assert.match(original.headers.get('content-disposition') ?? '', /filename\*=UTF-8''Support%20fictif\.pdf/);
    assert.deepEqual(new Uint8Array(await original.arrayBuffer()), bytes);
  } finally {
    await close(api);
    await close(s1);
    await rm(root, { recursive: true, force: true });
  }
});

test('preserves the original through S1 timeout, partial output, empty output, and retry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-api-retry-'));
  let mode: 'timeout' | 'partial' | 'empty' = 'timeout';
  const s1 = createServer((req, res) => {
    req.resume();
    req.once('end', () => {
      if (mode === 'timeout') return;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        sourceKind: 'file', fileFormat: 'pdf', fullText: mode === 'empty' ? '' : text,
        blocks: [{ blockId: 'b0002', kind: 'image', sourceRef: { page: 1 } }],
        tableOfContents: [{ kind: 'page', blockId: 'b0002', sourceRef: { page: 1 } }],
        processingLimits: [{ code: 'UNREADABLE_ZONE', message: 'Avertissement de test', sourceRef: { page: 1 } }],
      }));
    });
  });
  const s1Port = await listen(s1);
  const api = await makeApi({ dataDir: root, s1Port, webPort: 5173, s1TimeoutMs: 200 });
  try {
    const port = await listen(api);
    const res = await fetch(url(port), { method: 'POST', body: upload() });
    assert.equal(res.status, 201);
    const { source } = await res.json() as { source: Source };
    assert.equal(source.status, 'error');
    assert.equal(source.prepared, null);
    assert.match(source.error ?? '', /original est conservé/);

    mode = 'partial';
    const detailUrl = url(port) + '/' + source.id;
    const retry = await (await fetch(detailUrl + '/prepare', { method: 'POST' })).json() as { source: Source };
    assert.equal(retry.source.status, 'partial');
    assert.equal(retry.source.id, source.id);
    assert.equal(retry.source.createdAt, source.createdAt);
    assert.equal(retry.source.error, undefined);
    assert.equal(retry.source.prepared?.processingLimits?.[0]?.sourceRef?.page, 1);

    mode = 'timeout';
    const failed = await (await fetch(detailUrl + '/prepare', { method: 'POST' })).json() as { source: Source };
    assert.equal(failed.source.status, 'error');
    assert.match(failed.source.error ?? '', /dernier résultat/);
    assert.deepEqual(failed.source.prepared, retry.source.prepared);
    assert.deepEqual(await (await fetch(detailUrl)).json(), failed);

    mode = 'empty';
    const empty = await (await fetch(detailUrl + '/prepare', { method: 'POST' })).json() as { source: Source };
    assert.equal(empty.source.status, 'empty');
    assert.equal(empty.source.prepared?.processingLimits?.length, 1);
    assert.deepEqual(empty.source.prepared?.blocks, [{ blockId: 'b0002', text: '', kind: 'image', sourceRef: { page: 1 } }]);
    assert.deepEqual(empty.source.prepared?.tableOfContents, [{ kind: 'page', blockId: 'b0002', sourceRef: { page: 1 } }]);
    assert.deepEqual(new Uint8Array(await (await fetch(detailUrl + '/original')).arrayBuffer()), bytes);
  } finally {
    await close(api);
    s1.closeAllConnections();
    await close(s1);
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects invalid PDFs, oversized multipart, cross-site imports and arbitrary paths before persistence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-api-invalid-'));
  const api = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173, maxPdfBytes: 1024 });
  try {
    const port = await listen(api);
    const reject = async (body: FormData, status: number, code: string, headers?: Record<string, string>) => {
      const result = await fetch(url(port), { method: 'POST', body, headers });
      assert.equal(result.status, status);
      assert.equal((await result.json() as { error: { code: string } }).error.code, code);
    };
    await reject(upload(undefined, new Blob(['<html>not a PDF</html>'], { type: 'application/pdf' })), 415, 'INVALID_PDF');
    await reject(upload(undefined, new Blob([new Uint8Array(2048)], { type: 'application/pdf' })), 413, 'PDF_TOO_LARGE');
    await reject(upload(undefined, new Blob([new Uint8Array(90_000)], { type: 'application/pdf' })), 413, 'PDF_TOO_LARGE');
    await reject(upload('x'.repeat(2001)), 400, 'INVALID_CONTEXT');
    const duplicate = upload();
    duplicate.append('file', new Blob([bytes], { type: 'application/pdf' }), 'duplicate.pdf');
    await reject(duplicate, 400, 'INVALID_MULTIPART');
    await reject(upload(), 403, 'ORIGIN_DENIED', { origin: 'https://other.invalid' });
    await reject(upload(), 403, 'ORIGIN_DENIED', { 'sec-fetch-site': 'cross-site' });
    await reject(upload(), 403, 'ORIGIN_DENIED', { forwarded: 'host=other.invalid' });
    const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const probe = request(url(port, '/api/health'), { headers: { host: 'different.invalid:' + port } },
        res => { res.resume(); resolve(res.statusCode); });
      probe.on('error', reject).end();
    });
    assert.equal(hostStatus, 403);
    const chunkedStatus = await new Promise<number | undefined>((resolve, reject) => {
      const oversized = request(url(port), { method: 'POST', headers: {
        'content-type': 'multipart/form-data; boundary=bounded-test', 'transfer-encoding': 'chunked',
      } }, res => { res.resume(); resolve(res.statusCode); });
      oversized.on('error', reject).end(Buffer.alloc(90_000));
    });
    assert.equal(chunkedStatus, 413);
    assert.equal((await fetch(url(port) + '/%2e%2e/%2e%2e/etc/passwd')).status, 404);
    assert.equal((await fetch(url(port, '/api/health'))).status, 200);
    assert.deepEqual(await (await fetch(url(port))).json(), { sources: [] });
  } finally {
    await close(api);
    await rm(root, { recursive: true, force: true });
  }
});

const nativePort = process.env.KNOWLEDGE_TEST_S1_PORT;
test('round trip on an actual S1 native HTTP server', { skip: !nativePort }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-api-native-'));
  const api = await makeApi({ dataDir: root, s1Port: Number(nativePort), webPort: 5173 });
  try {
    const port = await listen(api);
    const res = await fetch(url(port), { method: 'POST', body: upload() });
    assert.equal(res.status, 201);
    const { source } = await res.json() as { source: Source };
    assert.equal(source.status, 'ready', JSON.stringify(source));
    assert(source.prepared?.fullText?.includes(text));
    assert(source.prepared?.blocks?.some((block) => block.text.includes(text) && block.sourceRef?.page === 1));
    assert.deepEqual(new Uint8Array(await (await fetch(url(port) + '/' + source.id + '/original')).arrayBuffer()), bytes);
  } finally {
    await close(api);
    await rm(root, { recursive: true, force: true });
  }
});


test('isolates corrupt source metadata without hiding readable sources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-api-corruption-'));
  const api = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173, s1TimeoutMs: 200 });
  try {
    const port = await listen(api);
    const imported = await fetch(url(port), { method: 'POST', body: upload('Test isolé') });
    assert.equal(imported.status, 201);
    const { source } = await imported.json() as { source: Source };
    const badId = '00000000-0000-0000-0000-000000000001';
    await mkdir(join(root, badId), { mode: 0o700 });
    await writeFile(join(root, badId, 'metadata.json'), '{invalid', { mode: 0o600 });
    const missingId = '00000000-0000-0000-0000-000000000002';
    await mkdir(join(root, missingId), { mode: 0o700 });
    const listing = await fetch(url(port));
    assert.equal(listing.status, 200);
    assert.deepEqual(await listing.json(), { sources: [{ ...source, prepared: null }], unavailableCount: 2 });
    const detail = await fetch(url(port, '/api/sources/' + badId));
    assert.equal(detail.status, 422);
    assert.equal((await fetch(url(port, '/api/sources/' + missingId))).status, 422);
    assert.equal((await fetch(url(port, '/api/sources/00000000-0000-0000-0000-000000000003'))).status, 404);
  } finally { await close(api); await rm(root,{recursive:true,force:true}); }
});

test('upgrades old records and lists only metadata, without reopening heavy preparation payloads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-api-legacy-'));
  const id = 'a80605fd-2f07-4817-8281-5d86510fdc99';
  const dest = join(root, id);
  const old: Source = {
    id, filename: 'ancien.pdf', context: 'Ancien contexte', createdAt: new Date().toISOString(),
    status: 'ready', prepared: { fullText: 'Un résultat préparé. '.repeat(20_000) },
  };
  await mkdir(dest, { mode: 0o700 });
  await writeFile(join(dest, 'source.json'), JSON.stringify(old), { mode: 0o600 });
  await writeFile(join(dest, 'original.pdf'), bytes, { mode: 0o600 });
  const api = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173 });
  try {
    const port = await listen(api);
    const detailUrl = url(port) + '/' + id;
    const listed = { sources: [{ ...old, prepared: null }] };
    assert.deepEqual(await (await fetch(url(port))).json(), listed);
    assert.deepEqual(await (await fetch(detailUrl)).json(), { source: old });
    assert((await readdir(dest)).every(name => name !== 'source.json'));
    const { preparedVersion } = JSON.parse(await readFile(join(dest, 'metadata.json'), 'utf8')) as { preparedVersion: string };
    await writeFile(join(dest, 'prepared-' + preparedVersion + '.json'), '{invalid');
    // A corrupted result is detected by detail, but list must not need to touch it.
    assert.deepEqual(await (await fetch(url(port))).json(), listed);
    assert.equal((await fetch(detailUrl)).status, 422);
    await writeFile(join(dest, 'prepared-' + preparedVersion + '.json'), JSON.stringify({ tableOfContents: {} }));
    const wrongShape = await fetch(detailUrl);
    assert.equal(wrongShape.status, 422);
    assert.equal((await wrongShape.json() as { error: { code: string } }).error.code, 'SOURCE_UNREADABLE');
    assert.deepEqual(await (await fetch(url(port))).json(), listed);
    assert.deepEqual(new Uint8Array(await (await fetch(detailUrl + '/original')).arrayBuffer()), bytes);
  } finally {
    await close(api);
    await rm(root, { recursive: true, force: true });
  }
});

test('keeps an unreadable prior generation when a restart follows a failed S1 retry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-retry-preserve-'));
  let fail = false;
  const s1 = createServer((req, res) => {
    req.resume();
    req.once('end', () => {
      if (fail) { res.writeHead(503).end(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ sourceKind: 'file', fileFormat: 'pdf', fullText: text, processingLimits: [] }));
    });
  });
  const s1Port = await listen(s1);
  let api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
  try {
    let port = await listen(api);
    const created = await fetch(url(port), { method: 'POST', body: upload() });
    assert.equal(created.status, 201);
    const { source } = await created.json() as { source: Source };
    assert.equal(source.status, 'ready');
    const dir = join(root, source.id);
    const generation = (await readdir(dir)).find(name => /^prepared-[a-f0-9]{64}\.json$/.test(name));
    assert(generation);
    const prior = Buffer.from(JSON.stringify({ futureSchema: 2, fullText: { body: text } }));
    await writeFile(join(dir, generation), prior);
    assert.equal((await fetch(url(port, '/api/sources/' + source.id))).status, 422);
    fail = true;
    const retry = await fetch(url(port, '/api/sources/' + source.id + '/prepare'), { method: 'POST' });
    assert.equal(retry.status, 200);
    const { source: result } = await retry.json() as { source: Source };
    assert.equal(result.status, 'error');
    assert.match(result.error ?? '', /résultat antérieur illisible.*conservés/);
    await close(api);
    api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
    port = await listen(api);
    assert.deepEqual(await readFile(join(dir, generation)), prior);
    assert.deepEqual(new Uint8Array(await (await fetch(url(port, '/api/sources/' + source.id + '/original'))).arrayBuffer()), bytes);
    fail = false;
    const repaired = await fetch(url(port, '/api/sources/' + source.id + '/prepare'), { method: 'POST' });
    assert.equal(repaired.status, 200);
    const { source: recovered } = await repaired.json() as { source: Source };
    assert.equal(recovered.status, 'ready');
    assert.equal(recovered.prepared?.fullText, text);
  } finally { await close(api); await close(s1); await rm(root, { recursive: true, force: true }); }
});
