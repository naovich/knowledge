import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { BossInput } from '../../s3/src/chapter-boss.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { bookPartPassages } from '../src/book-study.ts';
import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };
const paragraph = (index: number, page: number) => ({ blockId: 'b' + String(index).padStart(4, '0'), text: 'Phrase numéro ' + index + ' du livre fictif.', kind: 'paragraph' as const, sourceRef: { page } });
const prepared = {
  blocks: [
    { blockId: 'b0001', text: 'Les étoiles', kind: 'chapter_title' as const, sourceRef: { page: 1 } },
    ...Array.from({ length: 30 }, (_, index) => paragraph(index + 2, 1 + Math.floor(index / 10))),
    { blockId: 'b0032', text: 'Les planètes\f', kind: 'chapter_title' as const, sourceRef: { page: 5 } },
    paragraph(33, 5),
  ],
  tableOfContents: [{ kind: 'chapter', title: 'Les étoiles', blockId: 'b0001' }, { kind: 'chapter', title: 'Les planètes', blockId: 'b0032' }],
};

test('E11-US05: a book part is cut into at most 12 passages of its own text', () => {
  const part = bookPartPassages(prepared, 'outline-0')!;
  assert.equal(part.chapter, 'Les étoiles');
  assert.ok(part.passages.length <= 12 && part.passages.length >= 10);
  assert.equal(part.passages[0]!.name, 'Passage 1 (page 1)');
  const all = part.passages.map(passage => passage.text).join('\n\n');
  assert.ok(all.includes('Phrase numéro 31') && !all.includes('Phrase numéro 33'), 'only this chapter, all of it');
  assert.deepEqual(bookPartPassages(prepared, 'outline-1')!.passages.map(passage => passage.name), ['Passage 1 (page 5)']);
  assert.equal(bookPartPassages(prepared, 'outline-5'), null);
  const trailing = { blocks: [...prepared.blocks.slice(0, 31), { blockId: 'b0099', text: 'Annexe', kind: 'section_title' as const, sourceRef: { page: 4 } }, ...prepared.blocks.slice(31)],
    tableOfContents: prepared.tableOfContents };
  const last = bookPartPassages(trailing, 'outline-0')!.passages.at(-1)!;
  assert.ok(last.text.endsWith('Annexe') && last.text.includes('Phrase numéro 31'), 'a trailing heading joins the last passage');
});

test('E11-US05: questions on a book chapter are graded once and never count as a library boss victory', async t => {
  const seen: BossInput[] = [];
  const s3 = buildS3Service({ chapterBossModel: async input => {
    seen.push(input);
    return Array.from({ length: 5 }, (_, index) => ({ notionId: input.notions[index % input.notions.length]!.id, prompt: 'Question ' + index + ' ?',
      choices: ['A', 'B', 'C', 'D'], answerIndex: 0, explanation: 'Explication ' + index + '.' }));
  } });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-book-questions-'));
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('livre.docx', '', Buffer.from('PK fictif'), { kind: 'docx', title: 'Livre des astres' });
  await sources.save({ ...source, status: 'ready', error: undefined, prepared });
  const app = await buildApi({ dataDir, s1Port: 1, s3Port, webPort: 5173, s2Mode: 'off', s3BossModelEnabled: true });
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers, payload: JSON.stringify(payload) });
  const base = '/api/sources/' + source.id + '/book-parts/';

  const created = await post(base + 'outline-1/questions', {});
  assert.equal(created.statusCode, 200, created.body);
  assert.deepEqual([seen[0]!.course, seen[0]!.chapter, seen[0]!.notions.length], ['Livre des astres', 'Les planètes', 1]);
  assert.ok(seen[0]!.notions[0]!.text.includes('Phrase numéro 33') && !seen[0]!.notions[0]!.text.includes('Phrase numéro 2 '));
  assert.equal('answerIndex' in created.json().questions[0], false, 'answers stay on the server');
  const graded = await post('/api/chapter-boss/' + created.json().bossId + '/answers', { answers: [0, 0, 0, 0, 0] });
  assert.equal(graded.statusCode, 200, graded.body);
  assert.deepEqual([graded.json().passed, 'reward' in graded.json(), 'rewardNotSaved' in graded.json()], [true, false, false]);
  assert.deepEqual(await readdir(join(dataDir, 'boss-victories')), [], 'no library victory is recorded');

  const missing = await post(base + 'outline-9/questions', {});
  assert.deepEqual([missing.statusCode, missing.json().error.code], [404, 'BOOK_PART_NOT_FOUND']);
  assert.equal((await post(base + 'outline-0/questions', { extra: 1 })).json().error.code, 'INVALID_BOSS_REQUEST');
  const text = await sources.create('note.txt', '', Buffer.from('x'), { kind: 'text', title: 'Note' });
  await sources.save({ ...text, status: 'ready', error: undefined, prepared });
  assert.equal((await post('/api/sources/' + text.id + '/book-parts/outline-0/questions', {})).json().error.code, 'BOOK_DOCUMENT_REQUIRED');
});
