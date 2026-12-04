import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmod, lstat, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { handleDomainRequest, makeDomainStore, type Domain } from '../src/domains.ts';
import { ApiError } from '../src/model.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-domain-test-'));
  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function expectedError(status: number, code: string) {
  return (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;
}

test('persists domains with optional fields and never merges a confirmed duplicate', async () => {
  await tempRoot(async root => {
    const store = await makeDomainStore(root);
    assert.deepEqual(await store.list(), []);
    await assert.rejects(store.create({ name: '   \n\t  ' }), expectedError(400, 'DOMAIN_NAME_REQUIRED'));
    await assert.rejects(store.create({ name: 'Histoire', description: 'x'.repeat(4001) }),
      expectedError(400, 'INVALID_DOMAIN_FIELDS'));
    await assert.rejects(store.create({ name: 'Histoire', id: 'foreign' }), expectedError(400, 'INVALID_DOMAIN_FIELDS'));

    const first = await store.create({ name: '  Mathématiques  ', description: ' Calcul ', goal: 'Apprendre' });
    assert.equal(first.name, 'Mathématiques');
    assert.equal(first.description, 'Calcul');
    assert.equal(first.goal, 'Apprendre');
    assert.equal(first.revision, 1);
    assert.equal(first.createdAt, first.updatedAt);
    const sameName = 'MATHE\u0301MATIQUES';
    await assert.rejects(store.create({ name: sameName }), expectedError(409, 'DUPLICATE_DOMAIN'));
    assert.equal((await store.list()).length, 1);
    const second = await store.create({ name: sameName, confirmDuplicate: true });
    assert.notEqual(first.id, second.id);
    assert.equal(second.name, 'MATHÉMATIQUES');
    assert.equal(second.description, '');
    assert.equal(second.goal, '');

    const reopened = await makeDomainStore(root);
    assert.deepEqual(await reopened.list(), [second, first]);
    assert.deepEqual(await reopened.get(first.id), first);
    assert.deepEqual(await reopened.get(second.id), second);
    assert.equal((await lstat(join(root, 'domains'))).mode & 0o777, 0o700);
    assert.equal((await lstat(join(root, 'domains', 'index.json'))).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(join(root, 'domains')), ['index.json']);
  });
});

test('serializes competing writes and preserves the last valid value on rejected edits', async () => {
  await tempRoot(async root => {
    const a = await makeDomainStore(root);
    const b = await makeDomainStore(root);
    const domain = await a.create({ name: 'Physics', description: 'Valid description', goal: 'Valid goal' });
    await a.create({ name: 'History' });
    await assert.rejects(a.update(domain.id, { name: '', description: 'Must not save', expectedRevision: 1 }),
      expectedError(400, 'DOMAIN_NAME_REQUIRED'));
    await assert.rejects(a.update(domain.id, { description: 'Must not save without a revision' }),
      expectedError(400, 'INVALID_DOMAIN_FIELDS'));
    await assert.rejects(a.update(domain.id, { name: 'History', expectedRevision: 1 }),
      expectedError(409, 'DUPLICATE_DOMAIN'));
    assert.deepEqual(await a.get(domain.id), domain);

    const edits = await Promise.allSettled([
      a.update(domain.id, { name: 'Physics and Maths', expectedRevision: 1 }),
      b.update(domain.id, { goal: 'A concurrent update', expectedRevision: 1 }),
    ]);
    assert.equal(edits.filter(result => result.status === 'fulfilled').length, 1);
    const conflict = edits.find(result => result.status === 'rejected');
    assert(conflict && expectedError(409, 'STALE_REVISION')(conflict.reason));
    const winner = await b.get(domain.id);
    assert.equal(winner.revision, 2);
    const clear = await b.update(domain.id, { name: 'History', description: '', goal: '',
      confirmDuplicate: true, expectedRevision: winner.revision });
    assert.equal(clear.id, domain.id);
    assert.equal(clear.createdAt, domain.createdAt);
    assert.equal(clear.revision, 3);
    assert.equal(clear.description, '');
    assert.equal(clear.goal, '');
    assert.deepEqual(await a.update(domain.id, { name: 'History', expectedRevision: 3 }), clear);

    const same = await Promise.allSettled([a.create({ name: 'English' }), b.create({ name: 'english' })]);
    assert.equal(same.filter(result => result.status === 'fulfilled').length, 1);
    const duplicate = same.find(result => result.status === 'rejected');
    assert(duplicate && expectedError(409, 'DUPLICATE_DOMAIN')(duplicate.reason));
    await assert.rejects(a.get('../other-protected-data'), expectedError(404, 'DOMAIN_NOT_FOUND'));
  });
});

test('rejects shared paths and a symbolic link instead of reading another file', async () => {
  await tempRoot(async root => {
    const shared = join(root, 'shared');
    await writeFile(shared, 'not a directory', { mode: 0o600 });
    const linkedRoot = join(root, 'linked-root');
    await symlink(root, linkedRoot);
    await assert.rejects(makeDomainStore(linkedRoot));
    const store = await makeDomainStore(root);
    await symlink(shared, join(root, 'domains', 'index.json'));
    await assert.rejects(store.list());
    await rm(join(root, 'domains', 'index.json'));
    await chmod(join(root, 'domains'), 0o755);
    await assert.rejects(makeDomainStore(root));
  });
});

test('serves the domain HTTP contract and rejects invalid media and oversized writes', async () => {
  await tempRoot(async root => {
    const store = await makeDomainStore(root);
    const server = createServer((req, res) => {
      req.on('error', () => {});
      void handleDomainRequest(req, res, store).then(handled => {
        if (!handled) res.writeHead(404).end();
      }).catch((error: unknown) => {
        if (!(error instanceof ApiError)) {
          res.writeHead(500).end();
          return;
        }
        res.writeHead(error.status, { 'content-type': 'application/json', connection: 'close' });
        res.end(JSON.stringify({ error: { code: error.code, message: error.message } }));
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      const call = (path: string, method = 'GET', data?: unknown) => fetch(base + path, { method,
        ...(data === undefined ? {} : { headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(data) }),
      });
      const endpoint = '/api/domains';
      assert.deepEqual(await (await call(endpoint)).json(), { domains: [] });
      const rejected = await call(endpoint, 'POST', {});
      assert.equal(rejected.status, 400);
      assert.equal((await rejected.json() as {error: {code: string}}).error.code, 'DOMAIN_NAME_REQUIRED');
      const created = await call(endpoint, 'POST', { name: 'Physique' });
      assert.equal(created.status, 201);
      assert.equal(created.headers.get('cache-control'), 'no-store');
      const { domain } = await created.json() as { domain: Domain };
      assert.deepEqual(await (await call(endpoint + '/' + domain.id)).json(), { domain });
      const duplicates = await call(endpoint, 'POST', { name: '  physique ' });
      assert.equal(duplicates.status, 409);
      assert.equal((await duplicates.json() as {error: {code: string}}).error.code, 'DUPLICATE_DOMAIN');
      const update = await call(endpoint + '/' + domain.id, 'PATCH', { name: 'Mathématiques', expectedRevision: domain.revision });
      assert.equal(update.status, 200);
      const stale = await call(endpoint + '/' + domain.id, 'PATCH', { name: 'Obsolète', expectedRevision: domain.revision });
      assert.equal(stale.status, 409);
      assert.equal((await stale.json() as {error: {code: string}}).error.code, 'STALE_REVISION');
      assert.equal((await (await call(endpoint + '/' + domain.id)).json() as {domain: Domain}).domain.name, 'Mathématiques');
      const wrongMedia = await fetch(base + endpoint, { method: 'POST', body: 'name=Maths' });
      assert.equal(wrongMedia.status, 415);
      const chunk = new Uint8Array(24 * 1024);
      const stream = new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(chunk); controller.enqueue(chunk); controller.enqueue(chunk); controller.close();
      } });
      const large = await fetch(base + endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half',
      } as RequestInit & { duplex: 'half' });
      assert.equal(large.status, 413);
      assert.equal((await large.json() as {error: {code: string}}).error.code, 'DOMAIN_BODY_TOO_LARGE');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
