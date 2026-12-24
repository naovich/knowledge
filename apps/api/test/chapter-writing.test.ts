import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ChapterWritingInput, WrittenSection } from '../../s3/src/chapter-writing.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';

/* A chapter is never left empty: the AI writes its missing sections and notions, and completes bare definitions. */

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };
const lesson = (name: string) => ({ name, definition: 'Définition de ' + name + '.', explanation: 'Explication de ' + name + '.',
  example: 'Exemple de ' + name + '.', caution: '' });
const answer = (input: ChapterWritingInput): WrittenSection[] => input.sections.length
  ? input.sections.map(section => ({ name: section.name, notions: section.notions.length ? section.notions.map(notion => lesson(notion.name))
    : [lesson(section.name + ' A'), lesson(section.name + ' B')] }))
  : [{ name: 'Les bases', notions: [lesson('Idée 1'), lesson('Idée 2')] }];

async function setup(t: test.TestContext, model = async (input: ChapterWritingInput) => answer(input), enabled = true) {
  const seen: ChapterWritingInput[] = [];
  const s3 = buildS3Service({ chapterWritingModel: async input => { seen.push(input); return await model(input); } });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-writing-'));
  const app = await buildApi({ dataDir, s1Port: 1, s3Port, webPort: 5173, s2Mode: 'off', ...(enabled ? { s3ChapterWritingModelEnabled: true } : {}) });
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const send = async (method: 'POST' | 'PATCH' | 'GET', url: string, payload?: unknown, status?: number) => {
    const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
    if (status !== undefined) assert.equal(res.statusCode, status, res.body);
    else assert([200, 201].includes(res.statusCode), res.body);
    return res.json();
  };
  const { domain } = await send('POST', '/api/domains', { name: 'Musique' });
  const { course } = await send('POST', '/api/domains/' + domain.id + '/courses', { name: 'Solfège', level: 'beginner' });
  const root = '/api/domains/' + domain.id + '/courses/' + course.id;
  const { node: module } = await send('POST', root + '/structure', { kind: 'module', parentId: course.id, name: 'Module' });
  const add = async (kind: string, parentId: string, name: string) => (await send('POST', root + '/structure', { kind, parentId, name })).node;
  const chapter = await add('chapter', module.id, 'Lire les notes');
  await add('chapter', module.id, 'Le rythme');
  return { send, root, chapter, add, seen, write: root + '/chapters/' + chapter.id + '/write' };
}

test('an empty chapter gets its sections and notions, marked as written by the AI', async t => {
  const { send, root, chapter, seen, write } = await setup(t);
  assert.equal((await send('GET', root + '/writing')).chapters[0].missing, 1);
  assert.deepEqual(await send('POST', write, {}), { sections: 1, notions: 2, completed: 0, remaining: 0 });
  assert.equal(seen[0]!.chapter, 'Lire les notes');
  assert.deepEqual(seen[0]!.otherChapters, ['Le rythme']);
  const { nodes } = await send('GET', root + '/structure');
  const section = nodes.find((node: { kind: string; parentId: string }) => node.kind === 'section' && node.parentId === chapter.id);
  assert.equal(section.name, 'Les bases');
  const { notions } = await send('GET', root + '/sections/' + section.id + '/notions');
  assert.deepEqual(notions.map((notion: { name: string }) => notion.name), ['Idée 1', 'Idée 2']);
  assert.equal(notions[0].explanation, 'Explication de Idée 1.');
  assert.equal(notions[0].sources[0].kind, 'ai');
  assert.deepEqual(await send('POST', write, {}), { sections: 0, notions: 0, completed: 0, remaining: 0 });
  assert.equal(seen.length, 1, 'a complete chapter asks the model for nothing');
});

test('existing text is kept, only empty fields are filled, and a large chapter is written in several calls', async t => {
  const { send, root, chapter, add, seen, write } = await setup(t);
  const section = await add('section', chapter.id, 'Clés'), notions = root + '/sections/' + section.id + '/notions';
  for (let index = 0; index < 9; index++) await send('POST', notions, { name: 'Notion ' + index, definition: 'Texte du document ' + index });
  const { notion: full } = await send('POST', notions, { name: 'Complète', explanation: 'Déjà expliquée.' });
  await add('section', chapter.id, 'Vide');
  assert.deepEqual(await send('POST', write, {}), { sections: 0, notions: 0, completed: 8, remaining: 2 });
  assert.deepEqual(seen[0]!.sections.map(item => item.notions.length), [8]);
  assert.deepEqual(await send('POST', write, {}), { sections: 0, notions: 2, completed: 1, remaining: 0 });
  const saved = (await send('GET', notions)).notions;
  assert.equal(saved[0].definition, 'Texte du document 0');
  assert.equal(saved[0].example, 'Exemple de Notion 0.');
  assert.equal(saved.find((item: { id: string }) => item.id === full.id).revision, 1);
});

test('an edit made during the writing wins over the AI', async t => {
  let edit = async () => {};
  const { send, root, chapter, add, write } = await setup(t, async input => { await edit(); return answer(input); });
  const section = await add('section', chapter.id, 'Clés'), notions = root + '/sections/' + section.id + '/notions';
  const { notion } = await send('POST', notions, { name: 'Clé de sol' });
  edit = async () => { await send('PATCH', notions + '/' + notion.id, { explanation: 'Ma version.', expectedRevision: 1 }); };
  assert.deepEqual(await send('POST', write, {}), { sections: 0, notions: 0, completed: 0, remaining: 0 });
  assert.equal((await send('GET', notions)).notions[0].explanation, 'Ma version.');
});

test('notions added to an empty section during the writing are left alone', async t => {
  let edit = async () => {};
  const { send, root, chapter, add, write } = await setup(t, async input => { await edit(); return answer(input); });
  const section = await add('section', chapter.id, 'Clés'), notions = root + '/sections/' + section.id + '/notions';
  edit = async () => { await send('POST', notions, { name: 'La mienne' }); };
  assert.deepEqual(await send('POST', write, {}), { sections: 0, notions: 0, completed: 0, remaining: 1 });
  assert.deepEqual((await send('GET', notions)).notions.map((item: { name: string }) => item.name), ['La mienne']);
});

test('nothing is written when the model fails, the request is wrong or the feature is off', async t => {
  const { send, root, chapter, write } = await setup(t, async () => { throw new Error('model down'); });
  assert.equal((await send('POST', write, {}, 502)).error.code, 'CHAPTER_WRITING_FAILED');
  await send('POST', write, { force: true }, 400);
  await send('POST', write.replace(chapter.id, '00000000-0000-4000-8000-000000000000'), {}, 404);
  assert.equal((await send('GET', root + '/structure')).nodes.length, 3);
  const off = await setup(t, undefined, false);
  assert.deepEqual(await off.send('GET', '/api/chapter-writing'), { enabled: false });
  await off.send('POST', off.write, {}, 503);
});
