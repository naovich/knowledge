import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeCourseStore } from '../src/courses.ts';
import { makeDomainStore } from '../src/domains.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-domain-course-budget-'));
  try { await fn(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test('course list/get use the same budget for prerequisites and own snapshot', async () => {
  await tempRoot(async root => {
    const domains = await makeDomainStore(root);
    const courses = await makeCourseStore(root, domains.get);
    const domain = await domains.create({ name: 'Sciences' });
    const course = await courses.create(domain.id, { name: 'Lumière', level: 'beginner' });
    const observed: string[] = [];
    const budget = {
      async readUtf8(file: FileHandle) {
        const json = await file.readFile('utf8'); // Probe only: record each open file reached through budget.
        observed.push('domains' in JSON.parse(json) ? 'domains' : 'courses');
        return json;
      },
    };
    assert.deepEqual(await domains.list(budget), [domain]);
    assert.deepEqual(await courses.list(domain.id, budget), [course]);
    assert.deepEqual(await courses.get(domain.id, course.id, budget), course);
    assert.deepEqual(observed, ['domains', 'domains', 'courses', 'domains', 'courses']);
    observed.length = 0;
    await assert.rejects(courses.list(randomUUID(), budget), { code: 'DOMAIN_NOT_FOUND' });
    assert.deepEqual(observed, ['domains']);
  });
});

test('budget failures never fall back to unbounded reads or missing snapshot, and handles close', async () => {
  await tempRoot(async root => {
    const domains = await makeDomainStore(root);
    const courses = await makeCourseStore(root, domains.get);
    const domain = await domains.create({ name: 'Sciences' });
    const course = await courses.create(domain.id, { name: 'Lumière', level: 'beginner' });
    const failure = Object.assign(new Error('read refused'), { code: 'ENOENT' });
    for (const failAt of [1, 2]) {
      const handles: FileHandle[] = [];
      const budget = {
        async readUtf8(file: FileHandle) {
          handles.push(file);
          if (handles.length === failAt) throw failure;
          return file.readFile('utf8');
        },
      };
      await assert.rejects(courses.get(domain.id, course.id, budget), (err) => err === failure);
      assert.equal(handles.length, failAt);
      for (const handle of handles) assert.equal(handle.fd, -1);
    }
    assert.deepEqual(await courses.get(domain.id, course.id), course);
  });
});
