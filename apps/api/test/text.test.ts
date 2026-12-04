import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';

const raw = '  Été et idées 🧪\r\n\r\nDeuxième bloc.  ';
const extracted = raw.trim().replaceAll('\r\n', '\n');
const firstLine = extracted.split('\n')[0];
async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function close(server: Server) {
  server.closeIdleConnections();
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
}
const url = (port: number, pathname = '/api/sources') => 'http://127.0.0.1:' + port + pathname;
const importText = (port: number, body: unknown) => fetch(url(port) + '/text', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

test('stores the pasted bytes independently of S1, retries and preserves the exact original on restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-text-'));
  let returnError = true;
  let mockError: unknown;
  const s1 = createServer((req, res) => {
    void (async () => {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const input = JSON.parse(Buffer.concat(body).toString('utf8')) as Record<string, unknown>;
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/document/prepare');
      assert.equal(req.headers['x-execution-mode'], 'native');
      assert.equal(req.headers['content-type'], 'application/json');
      assert.deepEqual(input.source, { kind: 'text', text: raw, title: 'Leçon fictive' });
      assert(!('context' in input));
      assert.equal((input.options as { segmentation: string }).segmentation, 'syntactic');
      res.setHeader('content-type', 'application/json');
      if (returnError) {
        res.statusCode = 503;
        res.end('{}');
        return;
      }
      res.end(JSON.stringify({
        sourceKind: 'text', fullText: extracted, metadata: { title: 'Leçon fictive', wordCount: 6 },
        processingLimits: [],
        blocks: [{ blockId: 'b0001', fullTextRange: { start: 0, end: firstLine.length, unit: 'character', format: 'plain' } }],
      }));
    })().catch(error => { mockError = error; res.statusCode = 500; res.end(); });
  });
  const s1Port = await listen(s1);
  let api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
  try {
    let port = await listen(api);
    const response = await importText(port, { text: raw, context: ' Domaine fictif ', title: 'Leçon fictive' });
    assert.equal(response.status, 201);
    const { source } = await response.json() as { source: Source };
    assert.ifError(mockError);
    assert.equal(source.kind, 'text');
    assert.equal(source.context, 'Domaine fictif');
    assert.equal(source.title, 'Leçon fictive');
    assert.equal(source.status, 'error');
    assert.equal(source.prepared, null);
    const original = await fetch(url(port) + '/' + source.id + '/original');
    assert.equal(original.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(original.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), Buffer.from(raw));

    returnError = false;
    const retry = await (await fetch(url(port) + '/' + source.id + '/prepare', { method: 'POST' })).json() as { source: Source };
    assert.ifError(mockError);
    assert.equal(retry.source.id, source.id);
    assert.equal(retry.source.status, 'ready');
    assert.equal(retry.source.prepared?.fullText, extracted);
    assert.equal(retry.source.prepared?.metadata?.title, 'Leçon fictive');
    assert.deepEqual(retry.source.prepared?.blocks, [{
      blockId: 'b0001', text: firstLine, fullTextRange: { start: 0, end: firstLine.length, unit: 'character', format: 'plain' },
    }]);

    await close(api);
    api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
    port = await listen(api);
    const {attachmentPreparationVersion,...metadata}=retry.source as Source&{attachmentPreparationVersion?:string};
    assert.match(attachmentPreparationVersion??'',/^[a-f0-9]{64}$/);
    assert.deepEqual(await (await fetch(url(port))).json(), { sources: [{ ...metadata, prepared: null }] });
    assert.equal(await (await fetch(url(port) + '/' + source.id + '/original')).text(), raw);
  } finally {
    await close(api);
    await close(s1);
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects malformed, blank and oversized Unicode text without creating a source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-text-invalid-'));
  const api = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173 });
  try {
    const port = await listen(api);
    for (const [payload, status, code] of [
      [{ text: ' \r\n\t' }, 400, 'EMPTY_TEXT'],
      [{ text: '\ud800' }, 400, 'INVALID_TEXT'],
      [{ text: 'é'.repeat(262145) }, 413, 'TEXT_TOO_LARGE'],
      [{ text: 'Valide', context: [] }, 400, 'INVALID_CONTEXT'],
      [{ text: 'Valide', title: 'x'.repeat(161) }, 400, 'INVALID_TITLE'],
      [{ text: 'Valide', s1Origin: 'https://other.invalid' }, 400, 'INVALID_TEXT_INPUT'],
    ] as const) {
      const response = await importText(port, payload);
      assert.equal(response.status, status);
      const error = await response.json() as { error: { code: string } };
      assert.equal(error.error.code, code);
    }
    const invalidUtf8 = await fetch(url(port) + '/text', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: new Uint8Array([0x7b, 0xff, 0x7d]),
    });
    assert.equal(invalidUtf8.status, 400);
    assert.deepEqual(await (await fetch(url(port))).json(), { sources: [] });
  } finally {
    await close(api);
    await rm(root, { recursive: true, force: true });
  }
});

test('legacy PDF and text migrate without losing kind, title, preparation or original', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-pdf-legacy-'));
  const id = 'a80605fd-2f07-4817-8281-5d86510fdc99';
  const legacy: Source = {
    id, filename: 'ancien.pdf', context: '', createdAt: new Date().toISOString(), status: 'empty', prepared: null,
  };
  await mkdir(join(root, id), { mode: 0o700 });
  await writeFile(join(root, id, 'source.json'), JSON.stringify(legacy), { mode: 0o600 });
  const pdf = '%PDF-1.4\n%%EOF\n';
  await writeFile(join(root, id, 'original.pdf'), pdf, { mode: 0o600 });
  const textId = 'c5aca454-b70f-4dcf-845b-fd3eba06022e';
  const legacyText: Source = {
    ...legacy, id: textId, filename: 'source.txt', kind: 'text', title: 'Titre hérité',
    status: 'ready', prepared: { fullText: extracted },
  };
  await mkdir(join(root, textId), { mode: 0o700 });
  await writeFile(join(root, textId, 'source.json'), JSON.stringify(legacyText), { mode: 0o600 });
  await writeFile(join(root, textId, 'original.txt'), raw, { mode: 0o600 });
  const api = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173 });
  try {
    const port = await listen(api);
    assert.deepEqual(await (await fetch(url(port) + '/' + id)).json(), { source: legacy });
    const res = await fetch(url(port) + '/' + id + '/original');
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.equal(await res.text(), pdf);
    const {source:{attachmentPreparationVersion,...metadata}}=await (await fetch(url(port)+'/'+textId)).json() as
      {source:Source&{attachmentPreparationVersion?:string}};
    assert.match(attachmentPreparationVersion??'',/^[a-f0-9]{64}$/);
    assert.deepEqual(metadata,legacyText);
    const textRes = await fetch(url(port) + '/' + textId + '/original');
    assert.equal(textRes.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await textRes.text(), raw);
    const list = await (await fetch(url(port))).json() as { sources: Source[] };
    assert.deepEqual(list.sources.find(source => source.id === textId), { ...legacyText, prepared: null });
    assert.deepEqual(list.sources.find(source => source.id === id), legacy);
  } finally {
    await close(api);
    await rm(root, { recursive: true, force: true });
  }
});

const nativePort = process.env.KNOWLEDGE_TEST_S1_PORT;
test('pasted text round trips on actual S1 native HTTP', { skip: !nativePort }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-text-native-'));
  const api = await makeApi({ dataDir: root, s1Port: Number(nativePort), webPort: 5173 });
  try {
    const port = await listen(api);
    const response = await importText(port, { text: raw, context: 'Domaine fictif' });
    assert.equal(response.status, 201);
    const { source } = await response.json() as { source: Source };
    assert.equal(source.status, 'ready', JSON.stringify(source));
    assert.equal(source.title, 'Texte sans titre');
    assert(source.prepared?.fullText?.includes('Deuxième bloc.'));
    assert(source.prepared?.blocks?.some(block => block.text.includes('Deuxième bloc.') && block.fullTextRange));
    const original = await fetch(url(port) + '/' + source.id + '/original');
    assert.equal(await original.text(), raw);
  } finally {
    await close(api);
    await rm(root, { recursive: true, force: true });
  }
});
