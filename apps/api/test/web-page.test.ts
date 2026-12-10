import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { isPublicIp, sourceDisplayName, webPageUrl, type Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function close(server: Server) {
  server.closeIdleConnections();
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
}
const page = 'https://exemple.test/cours/astres?niveau=1';
const fullText = 'Les astres\n\nUne étoile produit sa propre lumière.';

test('validates the address of a public web page', () => {
  assert.equal(webPageUrl(' https://exemple.test/a#section '), 'https://exemple.test/a');
  assert.equal(webPageUrl('http://exemple.test'), 'http://exemple.test/');
  for (const bad of ['ftp://exemple.test/', 'file:///etc/passwd', 'https://user:pw@exemple.test/', 'http://localhost:4320/',
    'http://127.0.0.1/', 'http://10.0.0.2/', 'http://192.168.1.1/', 'http://169.254.169.254/latest', 'http://[::1]/',
    'http://intranet/', 'http://localhost./', 'http://intranet./', 'http://metadata.google.internal./', 'http://[::7f00:1]/', 'http://[64:ff9b::7f00:1]/', 'http://198.18.0.1/', 'http://[2002:7f00:1::]/', 'https://exemple.test/' + 'a'.repeat(2100), 'exemple.test', 12, 'https://exemple.test/a b'])
    assert.equal(webPageUrl(bad), null, String(bad).slice(0, 60));
  assert.equal(webPageUrl('http://[2606:4700::1]/'), 'http://[2606:4700::1]/');
  assert.equal(isPublicIp('93.184.216.34'), true);
  for (const ip of ['127.0.0.1', '10.1.2.3', '::1', 'fd00::1', '::ffff:127.0.0.1', '2001:db8::1']) assert.equal(isPublicIp(ip), false, ip);
  assert.equal(sourceDisplayName({ kind: 'web', filename: page }), page);
  assert.equal(sourceDisplayName({ kind: 'web', filename: page, title: 'Les astres' }), 'Les astres');
});

test('imports a web page through S1, keeps its address, title, limits and block references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-web-'));
  let reply: 'error' | 'ready' | 'blocked' = 'error';
  let resolved = ['93.184.216.34'];
  let s1Calls = 0;
  let mockError: unknown;
  const s1 = createServer((req, res) => {
    void (async () => {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const input = JSON.parse(Buffer.concat(body).toString('utf8')) as Record<string, unknown>;
      s1Calls++;
      assert.equal(req.url, '/v1/document/prepare');
      assert.equal(req.headers['content-type'], 'application/json');
      assert.deepEqual(input.source, { kind: 'url', url: page });
      res.setHeader('content-type', 'application/json');
      if (reply === 'error') { res.statusCode = 503; res.end('{}'); return; }
      res.end(JSON.stringify(reply === 'blocked' ? {
        sourceKind: 'url', fullText: '', metadata: { title: 'Accès refusé' }, blocks: [], tableOfContents: [],
        processingLimits: [{ code: 'URL_ACCESS_DENIED', message: 'The URL returned an access-denied page.', sourceRef: { url: page } }],
      } : {
        sourceKind: 'url', fullText, metadata: { title: ' Les\u0007 astres \n', author: 'Inconnu' }, processingLimits: [],
        blocks: [{ blockId: 'b0001', kind: 'paragraph', fullTextRange: { start: 12, end: fullText.length, unit: 'character', format: 'plain' } }],
        tableOfContents: [{ kind: 'title', title: 'Les astres', level: 0 }],
      }));
    })().catch(error => { mockError = error; res.statusCode = 500; res.end(); });
  });
  const s1Port = await listen(s1);
  const api = await makeApi({ dataDir: root, s1Port, webPort: 5173, resolveWebHost: async host => { assert.equal(host, 'exemple.test'); return resolved; } });
  try {
    const port = await listen(api);
    const base = 'http://127.0.0.1:' + port + '/api/sources';
    const post = (body: unknown, type = 'application/json') =>
      fetch(base + '/web', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) });
    for (const [body, code] of [[{ url: 'http://127.0.0.1:4320/api/sources' }, 'INVALID_WEB_PAGE_URL'], [{ url: page, extra: 1 }, 'INVALID_WEB_PAGE_INPUT'],
      [{ url: page, context: 3 }, 'INVALID_CONTEXT']] as const) {
      const refused = await post(body);
      assert.equal(refused.status, 400);
      assert.equal((await refused.json() as { error: { code: string } }).error.code, code);
    }
    assert.equal((await post({ url: page }, 'text/plain')).status, 415);
    assert.equal((await (await fetch(base)).json() as { sources: Source[] }).sources.length, 0);

    const created = await post({ url: page + '#haut', context: ' Astronomie ' });
    assert.equal(created.status, 201);
    const { source } = await created.json() as { source: Source };
    assert.ifError(mockError);
    assert.equal(source.kind, 'web');
    assert.equal(source.filename, page);
    assert.equal(source.context, 'Astronomie');
    assert.equal(source.status, 'error');
    assert.match(source.error!, /adresse de la page est conservée/);
    const original = await fetch(base + '/' + source.id + '/original');
    assert.equal(original.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.doesNotMatch(original.headers.get('content-disposition')!, /filename\*/);
    assert.equal(await original.text(), page);

    reply = 'ready';
    const ready = (await (await fetch(base + '/' + source.id + '/prepare', { method: 'POST' })).json() as { source: Source }).source;
    assert.ifError(mockError);
    assert.equal(ready.status, 'ready');
    assert.equal(ready.title, 'Les astres');
    assert.equal(ready.filename, page);
    assert.equal(ready.prepared?.fullText, fullText);
    assert.deepEqual(ready.prepared?.blocks?.[0]?.fullTextRange, { start: 12, end: fullText.length, unit: 'character', format: 'plain' });
    assert.equal(ready.prepared?.metadata?.title, ' Les\u0007 astres \n');

    // Book features stay reserved to PDF and Word sources.
    const parts = await fetch(base + '/' + source.id + '/book-targets');
    assert.equal((await parts.json() as { error: { code: string } }).error.code, 'BOOK_DOCUMENT_REQUIRED');

    reply = 'blocked';
    const blocked = (await (await fetch(base + '/' + source.id + '/prepare', { method: 'POST' })).json() as { source: Source }).source;
    assert.equal(blocked.status, 'empty');
    assert.deepEqual(blocked.prepared?.processingLimits, [{ code: 'URL_ACCESS_DENIED', message: 'The URL returned an access-denied page.' }]);
    assert.equal(blocked.title, 'Les astres', 'an error page keeps the earlier title');

    // A public-looking name that resolves to a private address never reaches S1.
    resolved = ['127.0.0.1'];
    const calls = s1Calls;
    const refused = (await (await fetch(base + '/' + source.id + '/prepare', { method: 'POST' })).json() as { source: Source }).source;
    assert.equal(refused.status, 'error');
    assert.equal(s1Calls, calls);
    assert.equal(refused.title, 'Les astres');
  } finally {
    await close(api);
    await close(s1);
    await rm(root, { recursive: true, force: true });
  }
});
