import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { BossInput } from '../../s3/src/chapter-boss.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';

/* E6-US10: a chapter boss covers the chapter's notions, keeps its answers on the server and is graded once. */

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };

async function setup(t: test.TestContext, enabled = true) {
  const seen: BossInput[] = [];
  const s3 = buildS3Service({ chapterBossModel: async input => {
    seen.push(input);
    return Array.from({ length: 5 }, (_, index) => ({ notionId: input.notions[index % input.notions.length]!.id, prompt: 'Question ' + index + ' ?',
      choices: ['A', 'B', 'C', 'D'], answerIndex: index % 4, explanation: 'Explication ' + index + '.' }));
  } });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-boss-'));
  const app = await buildApi({ dataDir, s1Port: 1, s3Port, webPort: 5173, s2Mode: 'off', ...(enabled ? { s3BossModelEnabled: true } : {}) });
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const send = async (method: 'POST' | 'PATCH' | 'GET', url: string, payload?: unknown, status?: number) => {
    const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
    if (status !== undefined) assert.equal(res.statusCode, status, res.body);
    else assert([200, 201].includes(res.statusCode), res.body);
    return res.json();
  };
  const { domain } = await send('POST', '/api/domains', { name: 'Biologie' });
  const root = '/api/domains/' + domain.id + '/courses';
  const { course } = await send('POST', root, { name: 'Photosynthèse', level: 'beginner' });
  const path = root + '/' + course.id + '/structure';
  const { node: module } = await send('POST', path, { kind: 'module', parentId: course.id, name: 'Module' });
  const { node: chapter } = await send('POST', path, { kind: 'chapter', parentId: module.id, name: 'Phase claire' });
  const { node: section } = await send('POST', path, { kind: 'section', parentId: chapter.id, name: 'Section' });
  const notions = root + '/' + course.id + '/sections/' + section.id + '/notions';
  const add = async (name: string, definition: string) => {
    const { notion } = await send('POST', notions, { name });
    if (definition) await send('PATCH', notions + '/' + notion.id, { definition, expectedRevision: notion.revision });
    return notion;
  };
  const first = await add('Chlorophylle', '');
  const boss = root + '/' + course.id + '/chapters/' + chapter.id + '/boss';
  return { send, add, boss, seen, root, course, first, notions };
}

test('the boss is prepared from the chapter notions, hides its answers and is graded once', async t => {
  const { send, add, boss, seen, first, notions } = await setup(t);
  assert.deepEqual(await send('GET', '/api/chapter-boss'), { enabled: true });
  await send('POST', boss, {}, 422);
  await send('PATCH', notions + '/' + first.id, { definition: 'Pigment qui capte la lumière.', expectedRevision: first.revision });
  await add('Photolyse', 'L’eau est coupée par la lumière.');
  await add('Vide', '');
  const created = await send('POST', boss, {});
  assert.equal(seen[0]!.notions.length, 2, 'notions without content are left out');
  assert.equal(seen[0]!.chapter, 'Phase claire');
  assert.equal(created.questions.length, 5);
  assert.ok(!('answerIndex' in created.questions[0]) && !('explanation' in created.questions[0]), 'answers stay on the server');
  const answers = [0, 1, 2, 3, null];
  await send('POST', '/api/chapter-boss/' + created.bossId + '/answers', { answers: [0] }, 400);
  const result = await send('POST', '/api/chapter-boss/' + created.bossId + '/answers', { answers });
  assert.equal(result.score, 4);
  assert.equal(result.passed, true, '4 of 5 is 80 %');
  assert.equal(result.corrections[4].correct, false, 'a blank answer counts as wrong');
  assert.deepEqual(result.toReview.map((item: { name: string }) => item.name), [seen[0]!.notions[0]!.name]);
  // E14-US04: the victory is rewarded once per chapter and stays findable in the progress view.
  assert.equal(result.reward.xp, 50);
  const xp = await send('GET', '/api/progress/xp');
  assert.deepEqual(xp.rules.find((rule: { id: string }) => rule.id === 'boss'), { id: 'boss', label: 'Boss de chapitre vaincu (une fois par chapitre)', points: 50, count: 1, xp: 50 });
  assert.deepEqual(xp.bosses.map((boss: { chapter: string; score: number }) => [boss.chapter, boss.score]), [['Phase claire', 4]]);
  const again = await send('POST', boss, {});
  // Two submissions at the same moment get the same, single grading.
  const [firstTry, secondTry] = await Promise.all([answers, [null, null, null, null, null]].map(given =>
    send('POST', '/api/chapter-boss/' + again.bossId + '/answers', { answers: given })));
  assert.deepEqual([firstTry.score, secondTry.score], [4, 4]);
  assert.equal(firstTry.reward, undefined, 'a chapter already beaten earns no second reward');
  assert.equal((await send('GET', '/api/progress/xp')).rules.find((rule: { id: string }) => rule.id === 'boss').count, 1, 'once per chapter');
  const lost = await send('POST', boss, {});
  const defeat = await send('POST', '/api/chapter-boss/' + lost.bossId + '/answers', { answers: [null, null, null, null, null] });
  assert.equal(defeat.passed, false);
  assert.equal(defeat.reward, undefined);
  // Graded once: another try returns the first result.
  assert.equal((await send('POST', '/api/chapter-boss/' + created.bossId + '/answers', { answers: [0, 0, 0, 0, 0] })).score, 4);
});

test('the boss needs its opt-in and a real chapter', async t => {
  const { send, root, course } = await setup(t, false);
  assert.deepEqual(await send('GET', '/api/chapter-boss'), { enabled: false });
  await send('POST', root + '/' + course.id + '/chapters/' + course.id + '/boss', {}, 503);
});

test('a large chapter is covered from every section, and a title alone is not content', async t => {
  const { send, add, boss, seen, root, course, first, notions } = await setup(t);
  await send('PATCH', notions + '/' + first.id, { title: 'La chlorophylle', expectedRevision: first.revision });
  for (let index = 0; index < 12; index++) await add('Notion ' + index, 'Contenu ' + index + '.');
  const chapterId = boss.split('/chapters/')[1]!.split('/')[0]!;
  const path = root + '/' + course.id + '/structure';
  const { node: other } = await send('POST', path, { kind: 'section', parentId: chapterId, name: 'Fin du chapitre' });
  const { notion: last } = await send('POST', root + '/' + course.id + '/sections/' + other.id + '/notions', { name: 'Dernière notion' });
  await send('PATCH', root + '/' + course.id + '/sections/' + other.id + '/notions/' + last.id, { definition: 'Fin.', expectedRevision: last.revision });
  await send('POST', boss, {});
  const names = seen[0]!.notions.map(item => item.name);
  assert.equal(names.length, 12);
  assert.ok(names.includes('Dernière notion'), 'the last section is covered');
  assert.ok(!names.includes('La chlorophylle'), 'a notion with only a title is left out');
});
