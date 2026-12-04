import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { courseLevels, handleCourseRequest, makeCourseStore, type Course } from '../src/courses.ts';
import { makeDomainStore } from '../src/domains.ts';
import { ApiError } from '../src/model.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-course-test-'));
  try { await fn(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}
const expectedError = (status: number, code: string) =>
  (error: unknown) => error instanceof ApiError && error.status === status && error.code === code;

test('enforces an existing domain and persists course metadata without creating modules', async () => {
  await tempRoot(async root => {
    const domains = await makeDomainStore(root);
    const store = await makeCourseStore(root, domains.get);
    const science = await domains.create({ name: 'Sciences' });
    assert.deepEqual(await store.list(science.id), []);
    const missing = randomUUID();
    await assert.rejects(store.list(missing), expectedError(404, 'DOMAIN_NOT_FOUND'));
    await assert.rejects(store.create(missing, { name: 'Optique', level: 'beginner' }), expectedError(404, 'DOMAIN_NOT_FOUND'));
    await assert.rejects(store.create('../domains', { name: 'Optique', level: 'beginner' }), expectedError(404, 'DOMAIN_NOT_FOUND'));
    const a = await store.create(science.id, { name: ' Optique ', level: 'advanced', description: ' Réflexions ', goal: 'Calculer' });
    assert.deepEqual(a, {
      id: a.id, domainId: science.id, name: 'Optique', level: 'advanced', description: 'Réflexions',
      goal: 'Calculer', createdAt: a.createdAt, updatedAt: a.createdAt, revision: 1,
    });
    const simple = await store.create(science.id, { name: 'Chimie', level: 'beginner' });
    assert.equal(simple.description, '');
    assert.equal(simple.goal, '');
    const restored = await makeCourseStore(root, domains.get);
    assert.deepEqual(await restored.list(science.id), [simple, a]);
    assert.deepEqual(await readdir(join(root, 'courses')), [science.id + '.json']);
    assert.equal((await lstat(join(root, 'courses'))).mode & 0o777, 0o700);
    assert.equal((await lstat(join(root, 'courses', science.id + '.json'))).mode & 0o777, 0o600);
  });
});

test('allows the same course name in two domains but rejects normalized duplicates, including simultaneous writes', async () => {
  await tempRoot(async root => {
    const domains = await makeDomainStore(root);
    const store = await makeCourseStore(root, domains.get);
    const otherStore = await makeCourseStore(root, domains.get);
    const science = await domains.create({ name: 'Sciences' });
    const history = await domains.create({ name: 'Histoire des sciences' });

    const one = store.create(science.id, { name: 'Me\u0301canique', level: 'intermediate' });
    const two = otherStore.create(science.id, { name: '  MÉCANIQUE  ', level: 'expert' });
    const results = await Promise.allSettled([one, two]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const conflict = results.find(result => result.status === 'rejected');
    assert(conflict && expectedError(409, 'DUPLICATE_COURSE')(conflict.reason));
    const [existing] = await store.list(science.id);
    assert.equal(existing?.name.toLocaleLowerCase('fr'), 'mécanique');
    const independent = await store.create(history.id, { name: ' Mécanique ', level: 'expert' });
    assert.notEqual(independent.id, existing?.id);
    assert.deepEqual(await store.list(history.id), [independent]);
    assert.equal((await store.list(science.id)).length, 1);
  });
});

test('requires a valid nonblank name and one of the four target levels', async () => {
  await tempRoot(async root => {
    const domains = await makeDomainStore(root);
    const science = await domains.create({ name: 'Sciences' });
    const store = await makeCourseStore(root, domains.get);
    await assert.rejects(store.create(science.id, { name: '   ', level: 'expert' }), expectedError(400, 'COURSE_NAME_REQUIRED'));
    await assert.rejects(store.create(science.id, { name: 'Optique' }), expectedError(400, 'COURSE_LEVEL_REQUIRED'));
    await assert.rejects(store.create(science.id, { name: 'Optique', level: 'mastered' }), expectedError(400, 'COURSE_LEVEL_REQUIRED'));
    await assert.rejects(store.create(science.id, { name: 'x'.repeat(161), level: 'expert' }), expectedError(400, 'INVALID_COURSE_FIELDS'));
    await assert.rejects(store.create(science.id, { name: 'Optique', level: 'expert', goal: false }), expectedError(400, 'INVALID_COURSE_FIELDS'));
    await assert.rejects(store.create(science.id, { name: 'Optique', level: 'expert', domainId: randomUUID() }),
      expectedError(400, 'INVALID_COURSE_FIELDS'));
    assert.deepEqual(await store.list(science.id), []);
    for (const level of courseLevels) {
      const course = await store.create(science.id, { name: 'Optique ' + level, level });
      assert.equal(course.level, level);
    }
    assert.equal((await store.list(science.id)).length, 4);
  });
});

test('serves the local course collection contract and reports errors without creating a course', async () => {
  await tempRoot(async root => {
    const domains = await makeDomainStore(root);
    const store = await makeCourseStore(root, domains.get);
    const domain = await domains.create({ name: 'Sciences' });
    const server = createServer((req, res) => {
      req.on('error', () => {});
      void handleCourseRequest(req, res, store).then(handled => {
        if (!handled) res.writeHead(404).end();
      }).catch((error: unknown) => {
        if (!(error instanceof ApiError)) { res.writeHead(500).end(); return; }
        res.writeHead(error.status, { 'content-type': 'application/json', connection: 'close' });
        res.end(JSON.stringify({ error: { code: error.code, message: error.message } }));
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      const endpoint = '/api/domains/' + domain.id + '/courses';
      const domainMissing = await fetch(base + '/api/domains/' + randomUUID() + '/courses');
      assert.equal(domainMissing.status, 404);
      assert.equal((await domainMissing.json() as {error: {code: string}}).error.code, 'DOMAIN_NOT_FOUND');
      assert.deepEqual(await (await fetch(base + endpoint)).json(), { courses: [] });
      const post = (body: string) => fetch(base + endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      const invalid = await post('{invalid');
      assert.equal(invalid.status, 400);
      const oversized = await post(JSON.stringify({ name: 'x'.repeat(65536), level: 'expert' }));
      assert.equal(oversized.status, 413);
      assert.deepEqual(await (await fetch(base + endpoint)).json(), { courses: [] });
      const created = await post(JSON.stringify({ name: 'Optique', level: 'beginner' }));
      assert.equal(created.status, 201);
      assert.equal(created.headers.get('cache-control'), 'no-store');
      const { course } = await created.json() as { course: Course };
      assert.equal(course.domainId, domain.id);
      const duplicate = await post(JSON.stringify({ name: '  OPTIQUE', level: 'expert' }));
      assert.equal(duplicate.status, 409);
      assert.equal((await duplicate.json() as {error: {code: string}}).error.code, 'DUPLICATE_COURSE');
      assert.deepEqual(await (await fetch(base + endpoint)).json(), { courses: [course] });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
