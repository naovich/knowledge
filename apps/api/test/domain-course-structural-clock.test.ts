import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeCourseStore } from '../src/courses.ts';
import { makeDomainStore } from '../src/domains.ts';
import { createLibraryStructuralClock } from '../src/library-structural-clock.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-domain-course-clock-'));
  try { await fn(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test('reads do not invalidate; an overlapping real course write keeps domain updates from reporting idle', async () => {
  await tempRoot(async root => {
    const clock = createLibraryStructuralClock();
    const domains = await makeDomainStore(root, clock);
    const domain = await domains.create({ name: 'Sciences' });
    const check = Promise.withResolvers<void>();
    let hold = true;
    const courses = await makeCourseStore(root, async id => {
      if (hold) await check.promise;
      return domains.get(id);
    }, clock);
    const before = clock.observeIdle();
    assert.equal(before, 1);
    const courseWrite = courses.create(domain.id, { name: 'Lumière', level: 'beginner' });
    assert.equal(clock.observeIdle(), null);
    let renamed;
    try {
      renamed = await domains.update(domain.id, { name: 'Physique', expectedRevision: 1 });
      assert.equal(clock.observeIdle(), null, 'the course write is still waiting for its scope check');
      assert.equal(clock.isUnchanged(before), false);
    } finally {
      hold = false;
      check.resolve();
      await courseWrite;
    }
    const course = await courseWrite;
    const after = clock.observeIdle();
    assert.equal(after, 3);
    assert.deepEqual(await domains.get(domain.id), renamed);
    assert.deepEqual(await domains.list(), [renamed]);
    assert.deepEqual(await courses.get(domain.id, course.id), course);
    assert.deepEqual(await courses.list(domain.id), [course]);
    assert.equal(clock.isUnchanged(after), true);
  });
});

test('queued writes across instances retain the stale check, release failures and allow a fresh write', async () => {
  await tempRoot(async root => {
    const clock = createLibraryStructuralClock();
    const domains = await makeDomainStore(root, clock);
    const domain = await domains.create({ name: 'Sciences' });
    const first = await makeCourseStore(root, domains.get, clock);
    const second = await makeCourseStore(root, domains.get, clock);
    const course = await first.create(domain.id, { name: 'Lumière', level: 'beginner' });
    const change = { expectedRevision: course.revision, description: 'Optique' };
    const results = Promise.allSettled([
      first.update(domain.id, course.id, change),
      second.update(domain.id, course.id, { ...change, description: 'Rayons' }),
    ]);
    assert.equal(clock.observeIdle(), null);
    const pair = await results;
    assert.equal(pair.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(pair.filter(result => result.status === 'rejected' && result.reason.code === 'STALE_REVISION').length, 1);
    assert.equal(clock.observeIdle(), 4);
    const current = await first.get(domain.id, course.id);
    assert.equal(current.revision, 2);
    const retry = await second.update(domain.id, course.id, { expectedRevision: current.revision, goal: 'Apprendre' });
    assert.equal(retry.revision, 3);
    assert.equal((await first.get(domain.id, course.id)).goal, 'Apprendre');
    assert.equal(clock.observeIdle(), 5);
  });
});
