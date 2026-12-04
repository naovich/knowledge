import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryStructuralClock } from '../src/library-structural-clock.ts';

test('observes unchanged idle reads and invalidates when a writer begins', () => {
  const clock = createLibraryStructuralClock();
  const idle = clock.observeIdle();
  assert.equal(idle, 0);
  assert.equal(clock.observeIdle(), 0);
  assert.equal(clock.isUnchanged(idle), true);

  const end = clock.beginWrite();
  assert.equal(clock.observeIdle(), null);
  assert.equal(clock.isUnchanged(idle), false);
  end();
  assert.equal(clock.observeIdle(), 1);
  assert.equal(clock.isUnchanged(idle), false);

  const before = clock.observeIdle();
  assert.equal(before, 1);
  clock.beginWrite()();
  assert.equal(clock.isUnchanged(before), false, 'a whole write inside a read still invalidates it');
  assert.equal(clock.observeIdle(), 2);
});

test('overlapping writers must all end and release is idempotent', () => {
  const clock = createLibraryStructuralClock();
  const first = clock.beginWrite();
  const second = clock.beginWrite();
  second();
  second();
  assert.equal(clock.observeIdle(), null);
  assert.equal(clock.isUnchanged(2), false);
  first();
  assert.equal(clock.observeIdle(), 2);
  assert.equal(clock.isUnchanged(2), true);
});

test('tracked writes cover awaited completion and release after synchronous or asynchronous failure', async () => {
  const clock = createLibraryStructuralClock();
  const hold = Promise.withResolvers<string>();
  const delayed = clock.withWrite(() => hold.promise);
  assert.equal(clock.observeIdle(), null);
  hold.resolve('saved');
  assert.equal(await delayed, 'saved');
  assert.equal(clock.observeIdle(), 1);

  const failure = new Error('write failed');
  await assert.rejects(clock.withWrite(() => { throw failure; }), (error) => error === failure);
  assert.equal(clock.observeIdle(), 2);
  assert.equal(clock.isUnchanged(1), false, 'failed writes conservatively invalidate reads');
  await assert.rejects(clock.withWrite(async () => { throw failure; }), (error) => error === failure);
  assert.equal(clock.observeIdle(), 3);
  assert.equal(await clock.withWrite(() => 'retry'), 'retry');
  assert.equal(clock.observeIdle(), 4);
});
