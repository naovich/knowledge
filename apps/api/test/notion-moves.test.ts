import assert from 'node:assert/strict';
import { access, chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeCourseStructureStore } from '../src/course-structure.ts';
import { ApiError } from '../src/model.ts';
import { makeNotionLinkStore } from '../src/notion-links.ts';
import { makeNotionStore } from '../src/notions.ts';
import { isAffectedByPendingMove, makeWriteGate } from '../src/notion-moves.ts';
import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const headers = { host: '127.0.0.1:undefined' };
type App = Awaited<ReturnType<typeof buildApi>>;

async function open(dataDir: string) {
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173 });
  const call = async (method: string, url: string, body?: unknown, status?: number) => {
    const response = await app.inject({ method: method as 'GET', url,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
    if (status !== undefined) assert.equal(response.statusCode, status, method + ' ' + url + ' → ' + response.body);
    return { status: response.statusCode, body: response.json() as any };
  };
  return { app, call };
}

/** Synthetic course: two chapters, three sections; a rich notion plus a linked neighbour. */
async function seed(dataDir: string) {
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('synthetique.pdf', '', Buffer.from('source synthétique'));
  await sources.save({ ...source, status: 'ready', prepared: { blocks: [
    { blockId: 'b0001', text: 'Passage synthétique', kind: 'paragraph', sourceRef: { page: 3 } },
  ] } });
  const { app, call } = await open(dataDir);
  const domain = (await call('POST', '/api/domains', { name: 'Domaine synthétique' }, 201)).body.domain;
  const courses = '/api/domains/' + domain.id + '/courses';
  const course = (await call('POST', courses, { name: 'Cours synthétique', level: 'beginner' }, 201)).body.course;
  const other = (await call('POST', courses, { name: 'Autre cours', level: 'beginner' }, 201)).body.course;
  const base = courses + '/' + course.id;
  const node = async (kind: string, parentId: string, name: string, root = base) =>
    (await call('POST', root + '/structure', { kind, parentId, name }, 201)).body.node;
  const module = await node('module', course.id, 'Module');
  const chapterA = await node('chapter', module.id, 'Chapitre A');
  const chapterB = await node('chapter', module.id, 'Chapitre B');
  const from = await node('section', chapterA.id, 'Départ');
  const to = await node('section', chapterB.id, 'Arrivée');
  const sibling = await node('section', chapterA.id, 'Voisine');
  const foreignModule = await node('module', other.id, 'M', courses + '/' + other.id);
  const foreignChapter = await node('chapter', foreignModule.id, 'C', courses + '/' + other.id);
  const foreignSection = await node('section', foreignChapter.id, 'S', courses + '/' + other.id);
  const notions = (section: string) => base + '/sections/' + section + '/notions';
  const created = (await call('POST', notions(from.id), { name: 'Idempotence' }, 201)).body.notion;
  const notion = (await call('PATCH', notions(from.id) + '/' + created.id, { expectedRevision: 1, definition: 'Même effet répété.',
    blocks: [{ kind: 'example', text: 'Rejouer un message.' }], sources: [{ kind: 'book', label: 'Livre fictif', locator: 'p. 12' }] }, 200)).body.notion;
  const neighbour = (await call('POST', notions(sibling.id), { name: 'Message' }, 201)).body.notion;
  const ref = (sectionId: string, notionId = notion.id) => ({ domainId: domain.id, courseId: course.id, sectionId, notionId });
  const scoped = (r: ReturnType<typeof ref>) => base + '/sections/' + r.sectionId + '/notions/' + r.notionId;
  const outgoing = (await call('POST', scoped(ref(from.id)) + '/links', { target: ref(sibling.id, neighbour.id), relation: 'prerequisite' }, 201)).body.link;
  const tag = (await call('POST', '/api/tags', { label: 'Fiabilité', scope: { kind: 'global' } }, 201)).body.tag;
  const tagQuery = (sectionId: string) => '?domainId=' + domain.id + '&courseId=' + course.id + '&sectionId=' + sectionId;
  await call('PUT', '/api/tag-associations/notion/' + notion.id + '/' + tag.id + tagQuery(from.id), undefined, 200);
  const target = (sectionId: string) => ({ kind: 'notion', id: notion.id, domainId: domain.id, courseId: course.id, sectionId });
  const attachment = (await call('POST', '/api/source-attachments', { sourceId: source.id, target: target(from.id), role: 'support', blockIds: ['b0001'] }, 201)).body.attachment;
  const note = (await call('PATCH', scoped(ref(from.id)) + '/learning-note', { text: 'Ma note privée', expectedRevision: 0 }, 200)).body.note;
  return { app, call, domain, course, other, base, module, chapterA, from, to, sibling, foreignSection, notions, notion, neighbour,
    ref, scoped, outgoing, tag, tagQuery, target, attachment, note, sourceId: source.id };
}

async function tempDir(t: test.TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'knowledge-notion-move-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const closing = (t: test.TestContext, app: App) => t.after(() => app.close());

test('moves a notion to another section of the course and keeps ID, content, tags, links, attachments and notes', async t => {
  const s = await seed(await tempDir(t));
  closing(t, s.app);
  const { call } = s;
  const moved = (await call('POST', s.scoped(s.ref(s.from.id)) + '/move',
    { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true }, 200)).body;
  assert.equal(moved.notion.id, s.notion.id);
  assert.equal(moved.notion.sectionId, s.to.id);
  assert.equal(moved.notion.revision, s.notion.revision + 1);
  assert.equal(moved.notion.createdAt, s.notion.createdAt);
  for (const key of ['name', 'title', 'definition', 'explanation', 'example', 'caution', 'blocks', 'sources'])
    assert.deepEqual(moved.notion[key], s.notion[key], key);
  assert.deepEqual(moved.rebound, { links: 1, attachments: 1, notes: 1 });
  assert.equal(moved.fromSectionId, s.from.id);

  // Old location is gone; new one answers everywhere with the same identities.
  assert.equal((await call('GET', s.scoped(s.ref(s.from.id)))).body.error.code, 'NOTION_NOT_FOUND');
  assert.deepEqual((await call('GET', s.notions(s.from.id), undefined, 200)).body.notions, []);
  assert.deepEqual((await call('GET', s.scoped(s.ref(s.to.id)), undefined, 200)).body.notion, moved.notion);
  const links = (await call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links;
  assert.deepEqual(links.map((l: any) => [l.id, l.relation, l.target.notionId, l.revision]),
    [[s.outgoing.id, 'prerequisite', s.neighbour.id, 1]]);
  const reverse = (await call('GET', s.scoped(s.ref(s.sibling.id, s.neighbour.id)) + '/links', undefined, 200)).body.links;
  assert.deepEqual(reverse.map((l: any) => [l.id, l.relation, l.target.sectionId, l.target.sectionName]),
    [[s.outgoing.id, 'prerequisite_for', s.to.id, 'Arrivée']]);
  const attached = (await call('GET', '/api/source-attachments?' + new URLSearchParams(s.target(s.to.id)), undefined, 200)).body;
  assert.deepEqual(attached.items, [{ ...s.attachment, target: s.target(s.to.id) }]);
  assert.equal((await call('GET', '/api/source-attachments?' + new URLSearchParams(s.target(s.from.id)))).status, 404);
  const note = (await call('GET', s.scoped(s.ref(s.to.id)) + '/learning-note', undefined, 200)).body.note;
  assert.deepEqual([note.text, note.revision, note.updatedAt], [s.note.text, s.note.revision, s.note.updatedAt]);
  assert.equal((await call('GET', s.scoped(s.ref(s.from.id)) + '/learning-note')).status, 404);
  const tags = (await call('GET', '/api/tag-associations/notion/' + s.notion.id + s.tagQuery(s.to.id), undefined, 200)).body.tags;
  assert.deepEqual(tags.map((tag: any) => tag.id), [s.tag.id]);
  // Notion-scoped writes keep working at the new location.
  await call('PATCH', s.scoped(s.ref(s.to.id)), { expectedRevision: moved.notion.revision, caution: 'Attention aux doublons.' }, 200);
  await call('GET', s.scoped(s.ref(s.to.id)) + '/learning-evidence', undefined, 200);
});

test('rejects unsafe or invalid moves without changing anything', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const url = s.scoped(s.ref(s.from.id)) + '/move';
  const command = { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true };
  await call('POST', s.notions(s.to.id), { name: 'IDEMPOTENCE' }, 201);
  const before = await Promise.all([s.from.id, s.to.id].map(id => call('GET', s.notions(id), undefined, 200)));
  const rejected: [unknown, number, string][] = [
    [{ ...command, confirm: false }, 400, 'INVALID_NOTION_MOVE'],
    [{ ...command, confirm: undefined }, 400, 'INVALID_NOTION_MOVE'],
    [{ ...command, extra: 1 }, 400, 'INVALID_NOTION_MOVE'],
    [{ ...command, name: ' ' }, 400, 'NOTION_NAME_REQUIRED'],
    [{ ...command, destinationId: s.from.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, destinationId: s.chapterA.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, destinationId: s.module.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, destinationId: s.course.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, destinationId: s.foreignSection.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, expectedRevision: s.notion.revision - 1 }, 409, 'NOTION_MOVE_CHANGED'],
    [command, 409, 'NOTION_MOVE_DUPLICATE'],
  ];
  for (const [body, status, code] of rejected) {
    const result = await call('POST', url, body);
    assert.deepEqual([result.status, result.body.error?.code], [status, code], JSON.stringify(body));
  }
  // Cross-course: a section of another course is not addressable from this course scope.
  const foreignUrl = '/api/domains/' + s.domain.id + '/courses/' + s.other.id + '/sections/' + s.from.id + '/notions/' + s.notion.id + '/move';
  assert.equal((await call('POST', foreignUrl, command)).status, 404);
  const after = await Promise.all([s.from.id, s.to.id].map(id => call('GET', s.notions(id), undefined, 200)));
  assert.deepEqual(after, before);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  // An explicit distinct name resolves the homonym; nothing else about the notion changes.
  const moved = (await call('POST', url, { ...command, name: 'Idempotence (messagerie)' }, 200)).body.notion;
  assert.deepEqual([moved.id, moved.name, moved.definition], [s.notion.id, 'Idempotence (messagerie)', s.notion.definition]);
  // The confirmed command cannot be replayed onto the old location.
  assert.equal((await call('POST', url, command)).body.error.code, 'NOTION_NOT_FOUND');
});

test('finishes an interrupted move from its journal on startup', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  await s.app.close();
  // Crash after the notion snapshots were rewritten but before links, attachments and notes were rebound.
  const structure = await makeCourseStructureStore(dir, async () => ({}), async () => []);
  const notions = await makeNotionStore(dir, async (d, c, id) => {
    if (!(await structure.list(d, c)).some(node => node.id === id && node.kind === 'section')) throw new ApiError(404, 'SECTION_NOT_FOUND', '');
  });
  const journal = { schemaVersion: 1, domainId: s.domain.id, courseId: s.course.id, notionId: s.notion.id,
    fromSectionId: s.from.id, toSectionId: s.to.id, expectedRevision: s.notion.revision };
  await writeFile(join(dir, 'notion-moves', 'pending.json'), JSON.stringify(journal), { mode: 0o600 });
  const place = (sectionId: string) => ({ domainId: s.domain.id, courseId: s.course.id, sectionId });
  await notions.relocate(place(s.from.id), s.notion.id, place(s.to.id), { expectedRevision: s.notion.revision });
  const links = await readFile(join(dir, 'notion-links', 'links.json'), 'utf8');
  assert.match(links, new RegExp(s.from.id));

  const reopened = await open(dir);
  closing(t, reopened.app);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  const { call } = reopened;
  assert.equal((await call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links[0].id, s.outgoing.id);
  assert.equal((await call('GET', '/api/source-attachments?' + new URLSearchParams(s.target(s.to.id)), undefined, 200)).body.items[0].id, s.attachment.id);
  assert.equal((await call('GET', s.scoped(s.ref(s.to.id)) + '/learning-note', undefined, 200)).body.note.text, s.note.text);
  assert.doesNotMatch(await readFile(join(dir, 'notion-links', 'links.json'), 'utf8'), new RegExp(s.from.id));
});

test('completes a journaled move that crashed before any data was touched, and a duplicate left mid-relocation', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  await s.app.close();
  const journal = { schemaVersion: 1, domainId: s.domain.id, courseId: s.course.id, notionId: s.notion.id,
    fromSectionId: s.from.id, toSectionId: s.to.id, expectedRevision: s.notion.revision };
  // Simulate the window between the destination and source writes: the notion exists in both snapshots.
  const files = join(dir, 'notions');
  const fromFile = join(files, s.domain.id + '-' + s.course.id + '-' + s.from.id + '.json');
  const original = JSON.parse(await readFile(fromFile, 'utf8')).notions.find((n: any) => n.id === s.notion.id);
  await writeFile(join(files, s.domain.id + '-' + s.course.id + '-' + s.to.id + '.json'),
    JSON.stringify({ schemaVersion: 1, notions: [{ ...original, sectionId: s.to.id, revision: original.revision + 1 }] }), { mode: 0o600 });
  await writeFile(join(dir, 'notion-moves', 'pending.json'), JSON.stringify(journal), { mode: 0o600 });
  const reopened = await open(dir);
  closing(t, reopened.app);
  const { call } = reopened;
  assert.deepEqual((await call('GET', s.notions(s.from.id), undefined, 200)).body.notions.map((n: any) => n.id), []);
  assert.deepEqual((await call('GET', s.notions(s.to.id), undefined, 200)).body.notions.map((n: any) => n.id), [s.notion.id]);
  assert.equal((await call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links.length, 1);

  // A journal written just before a crash (nothing moved yet) is completed: the user had confirmed it.
  await reopened.app.close();
  await writeFile(join(dir, 'notion-moves', 'pending.json'), JSON.stringify({ ...journal, notionId: s.neighbour.id,
    fromSectionId: s.sibling.id, toSectionId: s.from.id, expectedRevision: s.neighbour.revision }), { mode: 0o600 });
  const third = await open(dir);
  closing(t, third.app);
  assert.deepEqual((await third.call('GET', s.notions(s.from.id), undefined, 200)).body.notions.map((n: any) => n.id), [s.neighbour.id]);
  const links = (await third.call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links;
  assert.deepEqual(links.map((l: any) => [l.target.sectionId, l.relation]), [[s.from.id, 'prerequisite']]);
});

test('a concurrent link write either lands before the move and is rebound, or is refused', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const third = (await call('POST', s.notions(s.sibling.id), { name: 'Rejeu' }, 201)).body.notion;
  const [link, move] = await Promise.all([
    call('POST', s.scoped(s.ref(s.from.id)) + '/links', { target: s.ref(s.sibling.id, third.id), relation: 'related' }),
    call('POST', s.scoped(s.ref(s.from.id)) + '/move', { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true }),
  ]);
  assert.equal(move.status, 200);
  assert.ok([201, 404].includes(link.status), JSON.stringify(link));
  assert.doesNotMatch(await readFile(join(dir, 'notion-links', 'links.json'), 'utf8'), new RegExp(s.from.id));
  const visible = (await call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links;
  assert.equal(visible.length, link.status === 201 ? 2 : 1);
});

test('rebinding a link whose stored pair order flips keeps the relation meaning for both notions', async t => {
  const dir = await tempDir(t);
  const id = (n: number) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
  const ref = (section: number, notion: number) => ({ domainId: id(1), courseId: id(2), sectionId: id(section), notionId: id(notion) });
  const moved = ref(10, 99), other = ref(20, 50);
  const now = new Date().toISOString();
  // Stored as a=moved (section 10 < 20) with "moved is prerequisite of other" from a's perspective.
  const stored = { id: id(7), a: moved, b: other, note: 'n', relation: 'prerequisite', revision: 3, createdAt: now, updatedAt: now };
  await mkdir(join(dir, 'notion-links'), { mode: 0o700 });
  await writeFile(join(dir, 'notion-links', 'links.json'), JSON.stringify({ schemaVersion: 1, links: [stored] }), { mode: 0o600 });
  const store = await makeNotionLinkStore(dir, {} as never);
  const place = { domainId: moved.domainId, courseId: moved.courseId, sectionId: id(30) };
  assert.equal(await store.rebindNotion(moved, place), 1);
  assert.equal(await store.rebindNotion(moved, place), 0, 'idempotent');
  const [link] = JSON.parse(await readFile(join(dir, 'notion-links', 'links.json'), 'utf8')).links;
  assert.deepEqual([link.a, link.b, link.relation, link.revision, link.id], [other, { ...moved, sectionId: id(30) }, 'prerequisite_for', 3, id(7)]);
});

const journalFile = (dir: string) => join(dir, 'notion-moves', 'pending.json');
const files = async (dir: string) => (await readdir(dir)).sort();

test('after a partial rebind failure, affected reads and writes are refused until the journal replays, across a restart', {
  skip: process.getuid?.() === 0 ? 'root ignores the permission used to inject the failure' : false,
}, async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  const notesDir = join(dir, 'learning-notes');
  t.after(() => chmod(notesDir, 0o700).catch(() => {}));
  // Failure injection: the personal-note store cannot write, so links and attachments get rebound but not the note.
  await chmod(notesDir, 0o500);
  const notesBefore = await files(notesDir);
  const failed = await s.call('POST', s.scoped(s.ref(s.from.id)) + '/move',
    { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true });
  assert.deepEqual([failed.status, failed.body.error.code], [503, 'NOTION_MOVE_UNFINISHED']);
  const journal = await readFile(journalFile(dir), 'utf8');
  const linksFile = join(dir, 'notion-links', 'links.json');
  assert.doesNotMatch(await readFile(linksFile, 'utf8'), new RegExp(s.from.id), 'links were rebound before the failure');

  const foreignNotions = '/api/domains/' + s.domain.id + '/courses/' + s.other.id + '/sections/' + s.foreignSection.id + '/notions';
  async function blockedThenUsable(call: typeof s.call, round: string) {
    const affected: [string, string, unknown?][] = [
      // Writes that would land on the new (or old) key while the note still sits under the old one.
      ['PATCH', s.scoped(s.ref(s.to.id)) + '/learning-note', { text: 'Écrasée', expectedRevision: 0 }],
      ['PATCH', s.scoped(s.ref(s.from.id)) + '/learning-note', { text: 'Écrasée', expectedRevision: s.note.revision }],
      ['PATCH', s.scoped(s.ref(s.to.id)), { expectedRevision: s.notion.revision + 1, caution: 'Modifiée' }],
      ['POST', s.notions(s.to.id), { name: 'Nouvelle' }],
      ['POST', s.scoped(s.ref(s.sibling.id, s.neighbour.id)) + '/links', { target: s.ref(s.to.id), relation: 'related' }],
      ['POST', '/api/source-attachments', { sourceId: s.sourceId, target: s.target(s.to.id), role: 'example', blockIds: ['b0001'] }],
      // Reads that would show a half-rebound move.
      ['GET', s.notions(s.from.id)],
      ['GET', s.scoped(s.ref(s.to.id)) + '/links'],
      ['GET', s.scoped(s.ref(s.to.id)) + '/learning-note'],
      ['GET', '/api/source-attachments?sourceId=' + s.sourceId],
    ];
    for (const [method, url, body] of affected) {
      const result = await call(method, url, body);
      assert.deepEqual([result.status, result.body.error?.code], [503, 'NOTION_MOVE_UNFINISHED'], round + ' ' + method + ' ' + url);
    }
    assert.deepEqual(await files(notesDir), notesBefore, round + ': no note was written or removed');
    assert.equal(await readFile(journalFile(dir), 'utf8'), journal, round + ': the journal is kept as is');
    // Unrelated operations stay usable.
    await call('GET', '/api/domains', undefined, 200);
    await call('GET', '/api/tag-associations/notion/' + s.notion.id + s.tagQuery(s.to.id), undefined, 200);
    await call('POST', foreignNotions, { name: 'Autre ' + round }, 201);
    await call('GET', s.base + '/sections/' + s.sibling.id + '/learning-note', undefined, 200);
  }
  await blockedThenUsable(s.call, 'same process');

  // Process restart: the startup replay fails too, and the same requests stay blocked.
  await s.app.close();
  const restarted = await open(dir);
  closing(t, restarted.app);
  await blockedThenUsable(restarted.call, 'after restart');

  // Once the store is writable again, the next affected request replays the journal and then proceeds.
  await chmod(notesDir, 0o700);
  const saved = (await restarted.call('PATCH', s.scoped(s.ref(s.to.id)) + '/learning-note',
    { text: 'Après reprise', expectedRevision: s.note.revision }, 200)).body.note;
  assert.equal(saved.revision, s.note.revision + 1, 'the note followed the notion before the write applied');
  await assert.rejects(access(journalFile(dir)));
  assert.equal((await restarted.call('GET', s.scoped(s.ref(s.from.id)) + '/learning-note')).status, 404);
  assert.equal((await restarted.call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links[0].id, s.outgoing.id);
  assert.equal((await restarted.call('GET', '/api/source-attachments?' + new URLSearchParams(s.target(s.to.id)), undefined, 200))
    .body.items[0].id, s.attachment.id);
});

test('an unreadable journal is kept untouched and blocks only section-keyed requests', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  await s.app.close();
  await writeFile(journalFile(dir), '{"schemaVersion":2,"unexpected":true}', { mode: 0o600 });
  const reopened = await open(dir);
  closing(t, reopened.app);
  for (const url of [s.notions(s.from.id), s.scoped(s.ref(s.from.id)) + '/learning-note', '/api/source-attachments?sourceId=' + s.sourceId,
    '/api/domains/' + s.domain.id + '/courses/' + s.other.id + '/sections/' + s.foreignSection.id + '/notions']) {
    const result = await reopened.call('GET', url);
    assert.deepEqual([result.status, result.body.error?.code], [503, 'NOTION_MOVE_UNFINISHED'], url);
  }
  const move = await reopened.call('POST', s.scoped(s.ref(s.from.id)) + '/move', { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true });
  assert.equal(move.status, 503);
  await reopened.call('GET', '/api/domains', undefined, 200);
  await reopened.call('GET', s.base + '/structure', undefined, 200);
  assert.equal(await readFile(journalFile(dir), 'utf8'), '{"schemaVersion":2,"unexpected":true}');
});

test('a refused replay keeps the journal unless the stores prove nothing moved', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  const journal = { schemaVersion: 1, domainId: s.domain.id, courseId: s.course.id, notionId: s.notion.id,
    fromSectionId: s.from.id, toSectionId: s.to.id, expectedRevision: s.notion.revision };
  // Provably untouched: the notion is still only at its origin and the destination now holds its name (409).
  await s.call('POST', s.notions(s.to.id), { name: 'idempotence' }, 201);
  await s.app.close();
  await writeFile(journalFile(dir), JSON.stringify(journal), { mode: 0o600 });
  const second = await open(dir);
  await assert.rejects(access(journalFile(dir)));
  assert.deepEqual((await second.call('GET', s.notions(s.from.id), undefined, 200)).body.notions.map((n: any) => n.id), [s.notion.id]);
  assert.equal((await second.call('GET', s.scoped(s.ref(s.from.id)) + '/learning-note', undefined, 200)).body.note.text, s.note.text);
  await second.app.close();

  // Not provable: the journaled notion is in neither section (404). The journal is kept and the course stays blocked.
  const ghost = { ...journal, notionId: '00000000-0000-4000-8000-000000000001' };
  await writeFile(journalFile(dir), JSON.stringify(ghost), { mode: 0o600 });
  const third = await open(dir);
  closing(t, third.app);
  const blocked = await third.call('GET', s.notions(s.from.id));
  assert.deepEqual([blocked.status, blocked.body.error?.code], [503, 'NOTION_MOVE_UNFINISHED']);
  assert.deepEqual(JSON.parse(await readFile(journalFile(dir), 'utf8')), ghost);
  // Notions of another course stay usable; links anywhere are held back since they may point into this course.
  await third.call('GET', '/api/domains/' + s.domain.id + '/courses/' + s.other.id + '/sections/' + s.foreignSection.id + '/notions', undefined, 200);
});

test('only requests keyed by the moved notion section are affected by a pending move', () => {
  const id = (n: number) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
  const pending = { schemaVersion: 2 as const, notionId: id(3), expectedRevision: 1,
    from: { domainId: id(1), courseId: id(2), sectionId: id(4) }, to: { domainId: id(1), courseId: id(2), sectionId: id(5) } };
  const inCourse = '/api/domains/' + id(1) + '/courses/' + id(2) + '/sections/' + id(9) + '/notions';
  const otherCourse = '/api/domains/' + id(1) + '/courses/' + id(6) + '/sections/' + id(9) + '/notions';
  const cases: [string, boolean][] = [
    [inCourse, true], [inCourse + '/' + id(8) + '/learning-evidence', true], [otherCourse, false], [otherCourse + '/' + id(8), false],
    [otherCourse + '/' + id(8) + '/links', true], [otherCourse + '/' + id(8) + '/link-candidates', true],
    ['/api/source-attachments?sourceId=' + id(7), true], ['/api/source-attachments', true],
    ['/api/domains', false], ['/api/domains/' + id(1) + '/courses/' + id(2) + '/structure', false],
    ['/api/domains/' + id(1) + '/courses/' + id(2) + '/sections/' + id(4) + '/learning-note', false],
    ['/api/tag-associations/notion/' + id(3), false], ['/api/sources', false],
    // E10: progress of the moving course or its domain waits; another course or domain does not.
    ['/api/domains/' + id(1) + '/courses/' + id(2) + '/progress', true], ['/api/domains/' + id(1) + '/progress', true],
    ['/api/domains/' + id(1) + '/courses/' + id(6) + '/progress', false], ['/api/domains/' + id(6) + '/progress', false],
    // E1-US21: fragile notions of the whole library, of the moving domain or course wait; another scope does not.
    ['/api/progress/fragile', true], ['/api/progress/fragile?domainId=' + id(1), true],
    ['/api/progress/fragile?domainId=' + id(1) + '&courseId=' + id(2), true],
    ['/api/progress/fragile?domainId=' + id(1) + '&courseId=' + id(6), false], ['/api/progress/fragile?domainId=' + id(6), false],
    // E14-US01 and E14-US10: the XP and the progress map read the whole library.
    ['/api/progress/xp', true], ['/api/progress/map', true],
  ];
  for (const [url, affected] of cases) assert.equal(isAffectedByPendingMove(pending, url), affected, url);
  assert.equal(isAffectedByPendingMove(null, inCourse), false);
  assert.equal(isAffectedByPendingMove('unknown', otherCourse), true);
  assert.equal(isAffectedByPendingMove('unknown', '/api/domains'), false);
});

test('the write gate lets a move wait for in-flight writes and holds new ones back', async () => {
  const gate = makeWriteGate();
  const order: string[] = [];
  const release = await gate.enterShared();
  const move = gate.exclusive(async () => { order.push('move'); });
  const late = (async () => { const done = await gate.enterShared(); order.push('late write'); done(); })();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(order.length, 0, 'neither the move nor a later write runs while a write is in flight');
  order.push('in-flight write'); release();
  await Promise.all([move, late]);
  assert.deepEqual(order, ['in-flight write', 'move', 'late write']);
});

test('deletions of a domain, course or structure node pass the move gate, and existing structure/course writes keep a pending move replayable', {
  skip: process.getuid?.() === 0 ? 'root ignores the permission used to inject the failure' : false,
}, async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const courseUrl = '/api/domains/' + s.domain.id + '/courses/' + s.course.id;
  // E1-US08: only the confirmed, journal-aware routes delete; the REST-like node URLs still delete nothing.
  const absent = [s.base + '/structure/' + s.from.id, s.base + '/structure/' + s.to.id, s.base + '/structure/' + s.chapterA.id,
    s.base + '/structure/' + s.module.id, s.base + '/structure'];
  for (const url of absent) {
    const result = await call('DELETE', url);
    assert.deepEqual([result.status, result.body.error?.code], [404, 'NOT_FOUND'], 'DELETE ' + url);
  }
  for (const url of [courseUrl, '/api/domains/' + s.domain.id])
    assert.deepEqual([(await call('DELETE', url)).status], [415], 'DELETE ' + url + ' requires a JSON confirmation');

  // Leave a confirmed move unfinished (notes cannot be rebound), so its journal stays pending.
  const notesDir = join(dir, 'learning-notes');
  t.after(() => chmod(notesDir, 0o700).catch(() => {}));
  await chmod(notesDir, 0o500);
  const failed = await call('POST', s.scoped(s.ref(s.from.id)) + '/move',
    { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true });
  assert.deepEqual([failed.status, failed.body.error.code], [503, 'NOTION_MOVE_UNFINISHED']);
  const journal = await readFile(journalFile(dir), 'utf8');

  for (const url of absent) assert.equal((await call('DELETE', url)).status, 404, 'DELETE ' + url + ' (pending)');
  // A confirmed deletion first replays the pending move; while it cannot, nothing is deleted and the journal stays.
  const before = (await call('GET', s.base + '/structure', undefined, 200)).body;
  const refused = await call('DELETE', courseUrl, { expectedRevision: s.course.revision,
    expectedStructureRevision: before.structureRevision, confirm: true });
  assert.deepEqual([refused.status, refused.body.error?.code], [503, 'NOTION_MOVE_UNFINISHED']);
  const domainRefused = await call('DELETE', '/api/domains/' + s.domain.id, { expectedRevision: s.domain.revision,
    expectedCourseIds: [s.course.id, s.other.id], confirm: true });
  assert.deepEqual([domainRefused.status, domainRefused.body.error?.code], [503, 'NOTION_MOVE_UNFINISHED']);
  await call('GET', courseUrl + '/structure', undefined, 200);
  // The structure and course writes that exist only rename or reparent nodes inside the same course: section IDs,
  // hence the journal keys, never change. They are not gated and do not invalidate the pending move.
  const structure = (await call('GET', s.base + '/structure', undefined, 200)).body;
  const toNode = (await call('GET', s.base + '/structure/' + s.to.id, undefined, 200)).body.node;
  const reparented = (await call('POST', s.base + '/structure/move', { nodeId: s.from.id, destinationId: toNode.parentId,
    expectedStructureRevision: structure.structureRevision, confirm: true }, 200)).body.node;
  assert.deepEqual([reparented.id, reparented.parentId], [s.from.id, toNode.parentId]);
  await call('PATCH', s.base + '/structure/' + s.to.id, { name: 'Arrivée renommée', expectedRevision: toNode.revision }, 200);
  await call('PATCH', courseUrl, { name: 'Cours renommé', expectedRevision: s.course.revision }, 200);
  await call('PATCH', '/api/domains/' + s.domain.id, { name: 'Domaine renommé', expectedRevision: s.domain.revision }, 200);
  assert.equal(await readFile(journalFile(dir), 'utf8'), journal, 'the journal is untouched by structure and course writes');
  const blocked = await call('GET', s.notions(s.to.id));
  assert.deepEqual([blocked.status, blocked.body.error?.code], [503, 'NOTION_MOVE_UNFINISHED']);

  // Once the store is writable, the next affected request replays the same journal against the reparented sections.
  await chmod(notesDir, 0o700);
  assert.deepEqual((await call('GET', s.notions(s.to.id), undefined, 200)).body.notions.map((n: any) => n.id), [s.notion.id]);
  await assert.rejects(access(journalFile(dir)));
  assert.equal((await call('GET', s.scoped(s.ref(s.to.id)) + '/learning-note', undefined, 200)).body.note.text, s.note.text);
  assert.equal((await call('GET', s.scoped(s.ref(s.to.id)) + '/links', undefined, 200)).body.links[0].id, s.outgoing.id);
});

test('moves a notion to a section of another course, then of another domain, keeping its tags, links, sources, note and reading mark', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  await call('PATCH', s.scoped(s.ref(s.from.id)) + '/reading-mark', { read: true, expectedRevision: 0 }, 200);
  const command = { destinationId: s.foreignSection.id, destinationCourseId: s.other.id, expectedRevision: s.notion.revision, confirm: true };
  const moved = (await call('POST', s.scoped(s.ref(s.from.id)) + '/move', command, 200)).body;
  assert.equal(moved.notion.id, s.notion.id);
  assert.equal(moved.notion.sectionId, s.foreignSection.id);
  assert.deepEqual(moved.to, { domainId: s.domain.id, courseId: s.other.id, sectionId: s.foreignSection.id });
  assert.deepEqual(moved.rebound, { links: 1, attachments: 1, notes: 1, reading: 1 });

  const otherBase = '/api/domains/' + s.domain.id + '/courses/' + s.other.id;
  const at = otherBase + '/sections/' + s.foreignSection.id + '/notions/' + s.notion.id;
  const place = { domainId: s.domain.id, courseId: s.other.id, sectionId: s.foreignSection.id };
  assert.equal((await call('GET', s.scoped(s.ref(s.from.id)))).body.error.code, 'NOTION_NOT_FOUND');
  assert.equal((await call('GET', at, undefined, 200)).body.notion.definition, s.notion.definition);
  // The link now joins two courses; seen from the neighbour it points to the new course.
  const reverse = (await call('GET', s.scoped(s.ref(s.sibling.id, s.neighbour.id)) + '/links', undefined, 200)).body.links;
  assert.deepEqual(reverse.map((l: any) => [l.id, l.relation, l.target.courseId, l.target.sectionId]),
    [[s.outgoing.id, 'prerequisite_for', s.other.id, s.foreignSection.id]]);
  const target = { kind: 'notion', id: s.notion.id, ...place };
  assert.deepEqual((await call('GET', '/api/source-attachments?' + new URLSearchParams(target), undefined, 200)).body.items,
    [{ ...s.attachment, target }]);
  assert.equal((await call('GET', at + '/learning-note', undefined, 200)).body.note.text, s.note.text);
  const evidence = (await call('GET', at + '/learning-evidence', undefined, 200)).body;
  assert.deepEqual([evidence.courseId, evidence.reading.status], [s.other.id, 'read']);
  const tagQuery = '?domainId=' + s.domain.id + '&courseId=' + s.other.id + '&sectionId=' + s.foreignSection.id;
  assert.deepEqual((await call('GET', '/api/tag-associations/notion/' + s.notion.id + tagQuery, undefined, 200)).body.tags.map((t: any) => t.id), [s.tag.id]);

  // Another domain: same flow, the destination domain is explicit.
  const domain = (await call('POST', '/api/domains', { name: 'Autre domaine' }, 201)).body.domain;
  const course = (await call('POST', '/api/domains/' + domain.id + '/courses', { name: 'Cours lointain', level: 'beginner' }, 201)).body.course;
  const root = '/api/domains/' + domain.id + '/courses/' + course.id;
  const node = async (kind: string, parentId: string) => (await call('POST', root + '/structure', { kind, parentId, name: kind }, 201)).body.node;
  const section = await node('section', (await node('chapter', (await node('module', course.id)).id)).id);
  const far = (await call('POST', at + '/move', { destinationId: section.id, destinationCourseId: course.id, destinationDomainId: domain.id,
    expectedRevision: moved.notion.revision, confirm: true }, 200)).body;
  assert.equal(far.notion.id, s.notion.id);
  assert.equal((await call('GET', root + '/sections/' + section.id + '/notions/' + s.notion.id + '/learning-evidence', undefined, 200)).body.reading.status, 'read');
  assert.equal((await call('GET', root + '/sections/' + section.id + '/notions/' + s.notion.id + '/learning-note', undefined, 200)).body.note.text, s.note.text);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
});

test('refuses a cross-course move to an unknown course or while a tag cannot follow the notion', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const url = s.scoped(s.ref(s.from.id)) + '/move';
  const command = { destinationId: s.foreignSection.id, destinationCourseId: s.other.id, expectedRevision: s.notion.revision, confirm: true };
  const rejected: [unknown, number, string][] = [
    [{ ...command, destinationCourseId: s.from.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, destinationDomainId: s.other.id }, 400, 'INVALID_NOTION_DESTINATION'],
    [{ ...command, destinationCourseId: undefined, destinationDomainId: s.domain.id }, 400, 'INVALID_NOTION_MOVE'],
    [{ ...command, destinationCourseId: 'cours' }, 400, 'INVALID_NOTION_MOVE'],
    [{ ...command, destinationId: s.to.id }, 400, 'INVALID_NOTION_DESTINATION'],
  ];
  for (const [body, status, code] of rejected) {
    const result = await call('POST', url, body);
    assert.deepEqual([result.status, result.body.error?.code], [status, code], JSON.stringify(body));
  }
  const local = (await call('POST', '/api/tags', { label: 'Propre au cours', scope: { kind: 'course', domainId: s.domain.id, courseId: s.course.id } }, 201)).body.tag;
  await call('PUT', '/api/tag-associations/notion/' + s.notion.id + '/' + local.id + s.tagQuery(s.from.id), undefined, 200);
  const refused = await call('POST', url, command);
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'NOTION_MOVE_TAG_SCOPE']);
  assert.match(refused.body.error.message, /Propre au cours/);
  assert.deepEqual((await call('GET', s.notions(s.from.id), undefined, 200)).body.notions.map((n: any) => n.id), [s.notion.id]);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  // The same tag does not block a move inside its course.
  await call('POST', url, { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true }, 200);
});

test('finishes an interrupted cross-course move from its journal on startup', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  await s.call('PATCH', s.scoped(s.ref(s.from.id)) + '/reading-mark', { read: true, expectedRevision: 0 }, 200);
  await s.app.close();
  const to = { domainId: s.domain.id, courseId: s.other.id, sectionId: s.foreignSection.id };
  const journal = { schemaVersion: 2, notionId: s.notion.id, expectedRevision: s.notion.revision,
    from: { domainId: s.domain.id, courseId: s.course.id, sectionId: s.from.id }, to };
  await writeFile(join(dir, 'notion-moves', 'pending.json'), JSON.stringify(journal), { mode: 0o600 });
  const reopened = await open(dir);
  closing(t, reopened.app);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  const at = '/api/domains/' + s.domain.id + '/courses/' + s.other.id + '/sections/' + s.foreignSection.id + '/notions/' + s.notion.id;
  assert.equal((await reopened.call('GET', at, undefined, 200)).body.notion.id, s.notion.id);
  assert.equal((await reopened.call('GET', at + '/links', undefined, 200)).body.links[0].id, s.outgoing.id);
  assert.equal((await reopened.call('GET', at + '/learning-evidence', undefined, 200)).body.reading.status, 'read');
  assert.equal((await reopened.call('GET', at + '/learning-note', undefined, 200)).body.note.text, s.note.text);
  assert.deepEqual((await reopened.call('GET', s.notions(s.from.id), undefined, 200)).body.notions, []);
});

test('E1-US08: deletes a notion after confirmation; its links, tag contents and attachments disappear from active views', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const url = s.scoped(s.ref(s.from.id));
  // Confirmation and the revision the user saw are required; nothing changes otherwise.
  assert.equal((await call('DELETE', url, { expectedRevision: s.notion.revision }, 400)).body.error.code, 'INVALID_NOTION_DELETE');
  assert.equal((await call('DELETE', url, { expectedRevision: s.notion.revision, confirm: true, extra: 1 }, 400)).body.error.code, 'INVALID_NOTION_DELETE');
  assert.equal((await call('DELETE', url, { expectedRevision: 1, confirm: true }, 409)).body.error.code, 'NOTION_DELETE_CHANGED');
  await call('GET', url, undefined, 200);

  const deleted = (await call('DELETE', url, { expectedRevision: s.notion.revision, confirm: true }, 200)).body.deleted;
  assert.deepEqual(deleted, { kind: 'notion', id: s.notion.id, name: s.notion.name, domainId: s.domain.id, courseId: s.course.id, sectionId: s.from.id });
  assert.equal((await call('GET', url, undefined, 404)).body.error.code, 'NOTION_NOT_FOUND');
  assert.deepEqual((await call('GET', s.notions(s.from.id), undefined, 200)).body.notions, []);
  // The section stays, even empty; the neighbour no longer shows the link to the deleted notion.
  assert((await call('GET', s.base + '/structure', undefined, 200)).body.nodes.some((node: any) => node.id === s.from.id));
  assert.deepEqual((await call('GET', s.scoped(s.ref(s.sibling.id, s.neighbour.id)) + '/links', undefined, 200)).body.links, []);
  // The tag stays available but no longer lists the notion.
  const contents = (await call('GET', '/api/tags/' + s.tag.id + '/contents', undefined, 200)).body;
  assert.equal(JSON.stringify(contents).includes(s.notion.id), false);
  await call('GET', '/api/tags/' + s.tag.id, undefined, 200);
  // The imported source is kept; its attachment to the deleted notion is no longer listed.
  await call('GET', '/api/sources/' + s.sourceId, undefined, 200);
  const bySource = (await call('GET', '/api/source-attachments?sourceId=' + s.sourceId, undefined, 200)).body;
  assert.deepEqual([bySource.items, bySource.total], [[], 0]);
  // Links and attachments of the deleted notion are purged from storage, so they no longer count toward limits.
  assert.equal((await readFile(join(dir, 'notion-links', 'links.json'), 'utf8')).includes(s.notion.id), false);
  assert.equal((await readdir(join(dir, 'source-attachments'))).length > 0, true);
  for (const file of await readdir(join(dir, 'source-attachments')))
    assert.equal((await readFile(join(dir, 'source-attachments', file), 'utf8')).includes(s.notion.id), false, file);
  // A second deletion is a clean 404.
  assert.equal((await call('DELETE', url, { expectedRevision: s.notion.revision, confirm: true }, 404)).body.error.code, 'NOTION_NOT_FOUND');
});

test('E1-US08: a notion deletion requires JSON and waits for the move gate', async t => {
  const s = await seed(await tempDir(t));
  closing(t, s.app);
  const url = s.scoped(s.ref(s.from.id));
  const response = await s.app.inject({ method: 'DELETE', url, headers: { ...headers, 'content-type': 'text/plain' }, payload: '{}' });
  assert.equal(response.statusCode, 415);
  // A deletion and a move of the same notion are serialised: exactly one of them wins.
  const [move, removal] = await Promise.all([
    s.call('POST', url + '/move', { destinationId: s.to.id, expectedRevision: s.notion.revision, confirm: true }),
    s.call('DELETE', url, { expectedRevision: s.notion.revision, confirm: true }),
  ]);
  // Whichever takes the gate first wins; the other then finds no notion at the origin and changes nothing.
  assert.deepEqual([move.status, removal.status].sort(), [200, 404]);
  const atDestination = (await s.call('GET', s.scoped(s.ref(s.to.id)))).status;
  assert.equal(atDestination, move.status === 200 ? 200 : 404);
  assert.equal((await s.call('GET', url)).status, 404);
});

test('E1-US08: deletes a chapter with its sections and notions; siblings close the gap and the chapter neighbour stays', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const structure = (await call('GET', s.base + '/structure', undefined, 200)).body;
  const revision = structure.structureRevision;
  assert.equal(typeof revision, 'number');
  const command = { nodeId: s.chapterA.id, expectedStructureRevision: revision, confirm: true };
  assert.equal((await call('POST', s.base + '/structure/delete', { ...command, confirm: false }, 400)).body.error.code, 'INVALID_DELETE');
  assert.equal((await call('POST', s.base + '/structure/delete', { ...command, expectedStructureRevision: revision - 1 }, 409)).body.error.code, 'STRUCTURE_DELETE_CHANGED');
  const result = (await call('POST', s.base + '/structure/delete', command, 200)).body;
  assert.deepEqual(result.deleted, { kind: 'chapter', id: s.chapterA.id, name: 'Chapitre A', domainId: s.domain.id, courseId: s.course.id });
  assert.deepEqual(result.removed, { modules: 0, chapters: 1, sections: 2, notions: 2 });
  const after = (await call('GET', s.base + '/structure', undefined, 200)).body.nodes;
  assert.deepEqual(after.map((node: any) => [node.name, node.position]).sort(), [['Arrivée', 0], ['Chapitre B', 0], ['Module', 0]]);
  assert.equal((await call('GET', s.notions(s.from.id))).status, 404);
  // Tag contents, links, attachments: nothing left pointing at the removed notions; the tag and the source stay.
  const contents = (await call('GET', '/api/tags/' + s.tag.id + '/contents', undefined, 200)).body;
  assert.equal(JSON.stringify(contents).includes(s.notion.id), false);
  assert.equal((await readFile(join(dir, 'notion-links', 'links.json'), 'utf8')).includes(s.notion.id), false);
  assert.equal((await call('GET', '/api/source-attachments?sourceId=' + s.sourceId, undefined, 200)).body.total, 0);
  await call('GET', '/api/sources/' + s.sourceId, undefined, 200);
  assert.equal((await call('POST', s.base + '/structure/delete', { ...command, expectedStructureRevision: revision + 1 }, 404)).body.error.code, 'STRUCTURE_NODE_NOT_FOUND');
});

test('E1-US08: deletes a course, then a domain, with confirmation; scoped tags go, global tags stay', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  closing(t, s.app);
  const { call } = s;
  const courseTag = (await call('POST', '/api/tags', { label: 'Propre au cours', scope: { kind: 'course', domainId: s.domain.id, courseId: s.course.id } }, 201)).body.tag;
  const domainTag = (await call('POST', '/api/tags', { label: 'Propre au domaine', scope: { kind: 'domain', domainId: s.domain.id } }, 201)).body.tag;
  const url = '/api/domains/' + s.domain.id + '/courses/' + s.course.id;
  const structureRevision = (await call('GET', url + '/structure', undefined, 200)).body.structureRevision;
  assert.equal((await call('DELETE', url, { expectedRevision: 1, expectedStructureRevision: structureRevision }, 400)).body.error.code, 'INVALID_DELETE');
  assert.equal((await call('DELETE', url, { expectedRevision: 1, confirm: true }, 400)).body.error.code, 'INVALID_DELETE');
  assert.equal((await call('DELETE', url, { expectedRevision: 9, expectedStructureRevision: structureRevision, confirm: true }, 409)).body.error.code, 'STALE_REVISION');
  // Structure added after the confirmation was shown is never removed unseen.
  assert.equal((await call('DELETE', url, { expectedRevision: s.course.revision, expectedStructureRevision: structureRevision - 1, confirm: true }, 409)).body.error.code, 'DELETE_SCOPE_CHANGED');
  const course = (await call('DELETE', url, { expectedRevision: s.course.revision, expectedStructureRevision: structureRevision, confirm: true }, 200)).body;
  assert.deepEqual(course.deleted, { kind: 'course', id: s.course.id, name: 'Cours synthétique', domainId: s.domain.id });
  assert.deepEqual(course.removed, { courses: 1, modules: 1, chapters: 2, sections: 3, notions: 2 });
  const remaining = (await call('GET', '/api/domains/' + s.domain.id + '/courses', undefined, 200)).body.courses;
  assert.deepEqual(remaining.map((item: any) => item.id), [s.other.id]);
  assert.equal((await call('GET', url + '/structure')).status, 404);
  let tags = (await call('GET', '/api/tags', undefined, 200)).body.tags.map((tag: any) => tag.id);
  assert.deepEqual([tags.includes(s.tag.id), tags.includes(courseTag.id), tags.includes(domainTag.id)], [true, false, true]);

  const domain = (await call('GET', '/api/domains/' + s.domain.id, undefined, 200)).body.domain;
  const domainUrl = '/api/domains/' + s.domain.id;
  assert.equal((await call('DELETE', domainUrl, { expectedRevision: domain.revision, confirm: true }, 400)).body.error.code, 'INVALID_DELETE');
  // A course created after the confirmation was shown makes the deletion stop.
  assert.equal((await call('DELETE', domainUrl, { expectedRevision: domain.revision, expectedCourseIds: [], confirm: true }, 409)).body.error.code, 'DELETE_SCOPE_CHANGED');
  const removed = (await call('DELETE', domainUrl, { expectedRevision: domain.revision, expectedCourseIds: [s.other.id], confirm: true }, 200)).body;
  assert.deepEqual(removed.deleted, { kind: 'domain', id: s.domain.id, name: 'Domaine synthétique' });
  assert.deepEqual(removed.removed, { courses: 1, modules: 1, chapters: 1, sections: 1, notions: 0 });
  assert.deepEqual((await call('GET', '/api/domains', undefined, 200)).body.domains, []);
  assert.equal((await call('GET', '/api/domains/' + s.domain.id + '/courses')).status, 404);
  // No orphan courses snapshot is left for the PostgreSQL migration preflight to refuse.
  assert.equal((await readdir(join(dir, 'courses'))).some(file => file.startsWith(s.domain.id)), false);
  tags = (await call('GET', '/api/tags', undefined, 200)).body.tags.map((tag: any) => tag.id);
  assert.deepEqual([tags.includes(s.tag.id), tags.includes(domainTag.id)], [true, false]);
  await call('GET', '/api/sources/' + s.sourceId, undefined, 200);
});
