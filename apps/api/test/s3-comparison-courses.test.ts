import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareSelectedCourses, readComparisonCourses } from '../src/s3-comparison-courses.ts';

const id = (n: number) => '00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const first = { domainId: id(1), courseId: id(2) };
const second = { domainId: id(3), courseId: id(4) };
const third = { domainId: id(1), courseId: id(5) };

test('multiple comparison is explicit, bounded and keeps independent course scopes in order', () => {
  const input = { courses: [first, second, third] };
  assert.deepEqual(readComparisonCourses(input), input.courses);
  assert.notStrictEqual(readComparisonCourses(input)[0], first);
});

test('rejects duplicate course IDs, implicit courses, unknown settings and invalid IDs', () => {
  for (const input of [
    null, {}, { courses: [first] }, { courses: [first, second, third, { ...third, courseId:id(6) }] },
    { courses: [first, { ...first, domainId: id(3) }] },
    { courses: [{ ...first, courseId: 'not-an-id' }, second] },
    { courses: [{ ...first, name:'Nom facultatif' }, second] },
    { courses: [first, second], mode: 'model' },
  ]) assert.throws(() => readComparisonCourses(input), { code: 'INVALID_QUALIFICATION_SCOPE' });
});

const revision = { analysisRevision: 'same-analysis', preparedVersion: 'same-preparation' };
const source = id(7);
const qualify = async (sourceId:string, scope:typeof first) => ({ ...revision, ...scope, sourceId, mode:'mock' as const });
test('compares isolated scopes in selection order against a single source revision', async () => {
  const input = { courses: [first, second] };
  const result = await compareSelectedCourses(source, input, qualify, async () => revision);
  assert.deepEqual(result.results.map(row => [row.domainId, row.courseId]), [
    [first.domainId,first.courseId], [second.domainId,second.courseId],
  ]);
  assert.equal(result.mode, 'mock');
  const semantic = await compareSelectedCourses(source, input, async (sourceId, scope) => ({ ...await qualify(sourceId, scope), mode: 'model' as const }), async () => revision);
  assert.equal(semantic.mode, 'model');
  // Mixed methods are not comparable: everything is redone with the title match and the fallback is reported.
  const calls: unknown[] = [];
  const mixed = await compareSelectedCourses(source, input, async (sourceId, scope, options) => {
    calls.push(options);
    return { ...await qualify(sourceId, scope), mode: options?.semantic === false || scope.courseId === second.courseId ? 'mock' as const : 'model' as const };
  }, async () => revision);
  assert.deepEqual([mixed.mode, mixed.modelFallback, mixed.results.map(row => row.mode), calls], ['mock', true, ['mock', 'mock'],
    [undefined, undefined, { semantic: false }, { semantic: false }]]);
});
test('refuses cross-course results or a source changed during or after comparison', async () => {
  const input = { courses: [first, second] };
  const changed = { code:'S3_QUALIFICATION_STALE' };
  await assert.rejects(() => compareSelectedCourses(source, input, async (sourceId,scope) => ({
    ...await qualify(sourceId,scope), courseId:first.courseId,
  }), async () => revision), changed);
  await assert.rejects(() => compareSelectedCourses(source, input, async (sourceId,scope) => ({
    ...await qualify(sourceId,scope), analysisRevision:'new-analysis',
  }), async () => revision), changed);
  let reads = 0;
  await assert.rejects(() => compareSelectedCourses(source, input, qualify, async () =>
    ++reads === 1 ? revision : {...revision,preparedVersion:'new-preparation'}), changed);
});
