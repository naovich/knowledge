import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';

const previewPath = '/api/library-move-preview';

async function withLibrary(run: (fixture: Awaited<ReturnType<typeof seed>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-move-preview-http-'));
  const api = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173 });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  try {
    await run(await seed(root, 'http://127.0.0.1:' + (api.address() as AddressInfo).port));
  } finally {
    await new Promise<void>(resolve => api.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}

async function seed(root: string, origin: string) {
  async function create(path: string, data: unknown, key: string) {
    const response = await fetch(origin + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    const body = await response.json() as Record<string, { id: string }>;
    assert.equal(response.status, 201, JSON.stringify(body));
    return body[key]!.id;
  }
  const domain = await create('/api/domains', { name: 'Physique' }, 'domain');
  const course = await create('/api/domains/' + domain + '/courses', { name: 'Optique', level: 'beginner' }, 'course');
  const path = '/api/domains/' + domain + '/courses/' + course;
  const module = await create(path + '/structure', { kind: 'module', parentId: course, name: 'Mesures' }, 'node');
  const chapter = await create(path + '/structure', { kind: 'chapter', parentId: module, name: 'Lentilles' }, 'node');
  const section = await create(path + '/structure', { kind: 'section', parentId: chapter, name: 'Départ' }, 'node');
  const destination = await create(path + '/structure', { kind: 'section', parentId: chapter, name: 'Arrivée' }, 'node');
  const notion = await create(path + '/sections/' + section + '/notions', { name: 'Focale' }, 'notion');
  const choice = { source: { kind: 'notion', id: notion }, destination: { kind: 'section', id: destination } };
  const snapshots = [
    join(root, 'domains', 'index.json'),
    join(root, 'courses', domain + '.json'),
    join(root, 'course-structure', domain + '-' + course + '.json'),
    join(root, 'notions', domain + '-' + course + '-' + section + '.json'),
  ];
  async function preview(additionalHeaders?: Record<string, string>) {
    return await fetch(origin + previewPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...additionalHeaders },
      body: JSON.stringify(choice),
    });
  }
  return { root, origin, notion, destination, snapshots, preview };
}

test('loopback preview uses real hierarchy and observes all four stores without altering persistent state', async () => {
  await withLibrary(async ({ root, notion, destination, snapshots, preview }) => {
    const before = await Promise.all(snapshots.map(path => readFile(path)));
    const filesBefore = (await readdir(root, { recursive: true })).sort();
    const response = await preview();
    const body = await response.json() as {
      status: string; generation: number; structuralFingerprint: string;
      plan: { status: string; moved: { identity: { id: string }; after: { path: { id: string }[] } }[] };
    };
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.status, 'advisory');
    assert.equal(body.generation, 7, 'domain, course, four nodes and notion each register a write');
    assert.match(body.structuralFingerprint, /^[0-9a-f]{64}$/);
    assert.equal(body.plan.status, 'planned');
    assert.deepEqual(body.plan.moved[0]!.after.path.slice(-2).map(item => item.id), [destination, notion]);
    assert.deepEqual(await Promise.all(snapshots.map(path => readFile(path))), before);
    assert.deepEqual((await readdir(root, { recursive: true })).sort(), filesBefore);

    const blocked = await preview({ origin: 'https://other.invalid' });
    assert.equal(blocked.status, 403);
    assert.deepEqual((await blocked.json() as { error: { code: string } }).error.code, 'ORIGIN_DENIED');
  });
});

test('oversized and invalid nested snapshots fail closed; an oversized valid file does not use a legacy fallback', async () => {
  await withLibrary(async ({ origin, snapshots, preview }) => {
    const path = snapshots.at(-1)!;
    const valid = await readFile(path, 'utf8');
    await writeFile(path, valid + ' '.repeat(4 * 1024 * 1024));
    const legacy = await fetch(origin + '/api/library-tree');
    assert.equal(legacy.status, 200, 'the padded file remains parseable without the preview budget');
    await legacy.json();
    let result = await preview();
    assert.equal(result.status, 413);
    assert.equal((await result.json() as { error: { code: string } }).error.code, 'MOVE_PREVIEW_TREE_LIMIT');

    await writeFile(path, '{"notions":');
    result = await preview();
    assert.equal(result.status, 503);
    assert.equal((await result.json() as { error: { code: string } }).error.code, 'MOVE_PREVIEW_UNAVAILABLE');
  });
});

test('a tree with more than 500 nodes is not used as a partial move plan', async () => {
  await withLibrary(async ({ origin, snapshots, preview }) => {
    const path = snapshots.at(-1)!;
    const snapshot = JSON.parse(await readFile(path, 'utf8')) as {
      notions: ({ id: string; name: string } & Record<string, unknown>)[];
    };
    const prototype = snapshot.notions[0]!;
    for (let i = 0; i < 500; i++) {
      snapshot.notions.push({
        ...prototype, id: '00000000-0000-0000-0000-' + String(i).padStart(12, '0'), name: 'Notion ' + i,
      });
    }
    await writeFile(path, JSON.stringify(snapshot));
    const tree = await fetch(origin + '/api/library-tree');
    assert.equal(tree.status, 200);
    assert.equal((await tree.json() as { truncated: boolean }).truncated, true);
    const result = await preview();
    assert.equal(result.status, 413);
    assert.equal((await result.json() as { error: { code: string } }).error.code, 'MOVE_PREVIEW_TREE_LIMIT');
  });
});
