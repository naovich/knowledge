import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildLearningEvidence } from '../src/learning-evidence.ts';
import { makeReadingMarkStore } from '../src/reading-marks.ts';
import { buildApi } from '../src/server.ts';

const localHeaders = { host: '127.0.0.1:undefined' };

async function fixture(t: test.TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-reading-marks-'));
  let app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await app.ready();
  t.after(async () => { try { await app.close(); } catch { /* Already closed. */ } await rm(dataDir, { recursive: true, force: true }); });
  const call = (method: string, url: string, payload?: unknown, type = 'application/json') => app.inject({
    method, url,
    headers: { ...localHeaders, ...(payload === undefined ? {} : { 'content-type': type }) },
    ...(payload === undefined ? {} : { payload: typeof payload === 'string' ? payload : JSON.stringify(payload) }),
  });
  const restart = async () => { await app.close(); app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' }); await app.ready(); };
  const domain = (await call('POST', '/api/domains', { name: 'Domaine synthétique' })).json().domain;
  const course = (await call('POST', `/api/domains/${domain.id}/courses`, { name: 'Cours synthétique', level: 'intermediate' })).json().course;
  const other = (await call('POST', `/api/domains/${domain.id}/courses`, { name: 'Autre cours', level: 'beginner' })).json().course;
  const structure = `/api/domains/${domain.id}/courses/${course.id}/structure`;
  const module = (await call('POST', structure, { kind: 'module', parentId: course.id, name: 'Module' })).json().node;
  const chapterA = (await call('POST', structure, { kind: 'chapter', parentId: module.id, name: 'Chapitre A' })).json().node;
  const chapterB = (await call('POST', structure, { kind: 'chapter', parentId: module.id, name: 'Chapitre B' })).json().node;
  const section = (await call('POST', structure, { kind: 'section', parentId: chapterA.id, name: 'Section' })).json().node;
  const sibling = (await call('POST', structure, { kind: 'section', parentId: chapterA.id, name: 'Voisine' })).json().node;
  const notions = `/api/domains/${domain.id}/courses/${course.id}/sections/${section.id}/notions`;
  const bare = (await call('POST', notions, { name: 'Notion synthétique' })).json().notion;
  const notion = (await call('PATCH', `${notions}/${bare.id}`, { expectedRevision: bare.revision, definition: 'Définition fictive.' })).json().notion;
  const twin = (await call('POST', notions, { name: 'Notion voisine' })).json().notion;
  const at = (id: string, sectionId = section.id, courseId = course.id) =>
    `/api/domains/${domain.id}/courses/${courseId}/sections/${sectionId}/notions/${id}`;
  return { dataDir, call, restart, domain, course, other, structure, chapterB, section, sibling, notion, twin, at };
}

test('a notion is explicitly marked read, survives a restart, is undone, and never yields a score or other status', async t => {
  const { dataDir, call, restart, notion, twin, at } = await fixture(t);
  const evidence = async (id = notion.id) => { const r = await call('GET', at(id) + '/learning-evidence'); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const initial = await evidence();
  assert.equal(initial.reading.status, 'not-marked');
  assert.equal(initial.reading.revision, 0);
  assert.deepEqual(await readdir(join(dataDir, 'reading-marks')), [], 'viewing evidence never writes a mark');

  const marked = await call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 0 });
  assert.equal(marked.statusCode, 200, marked.body);
  assert.equal(marked.json().reading.status, 'read');
  assert.equal(marked.json().reading.revision, 1);
  assert.ok(marked.json().reading.since);

  await restart();
  const reloaded = await evidence();
  assert.equal(reloaded.reading.status, 'read');
  assert.equal(reloaded.targetLevel, 'intermediate', 'target level semantics are unchanged');
  assert.equal(reloaded.mastery.score, null, 'reading is not mastery evidence');
  assert.equal(reloaded.mastery.state, 'discovery');
  assert.deepEqual(reloaded.mastery.markers, { read: true, understood: false, applied: false });
  assert.equal(reloaded.recall.total, 0, 'reading is not a recall');
  assert.deepEqual(reloaded.comprehension, { status: 'no-verified-signal' });
  assert.deepEqual(reloaded.application, { status: 'no-verified-signal' });
  assert.equal((await evidence(twin.id)).reading.status, 'not-marked', 'marks are per notion');

  const repeated = await call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 1 });
  assert.equal(repeated.json().reading.revision, 1, 'repeating the same command is idempotent');

  const undone = await call('PATCH', at(notion.id) + '/reading-mark', { read: false, expectedRevision: 1 });
  assert.equal(undone.statusCode, 200, undone.body);
  const after = await evidence();
  assert.equal(after.reading.status, 'not-marked');
  assert.equal(after.reading.since, null);
  assert.deepEqual(after.reading.history.recent.map((e: { kind: string }) => e.kind), ['unmarked-read', 'marked-read'], 'undo keeps history');
  assert.equal(JSON.stringify(after).match(/"score":(?!null)/), null, 'no score anywhere in the payload');
});

test('identity is course+notion: a section move keeps the mark; stale or foreign membership is refused without writing', async t => {
  const { dataDir, call, domain, course, other, structure, chapterB, section, sibling, notion, at } = await fixture(t);
  assert.equal((await call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 0 })).statusCode, 200);
  const before = (await call('GET', structure)).json();
  const moved = await call('POST', structure + '/move', {
    nodeId: section.id, destinationId: chapterB.id, expectedStructureRevision: before.structureRevision, confirm: true,
  });
  assert.equal(moved.statusCode, 200, moved.body);
  const afterMove = (await call('GET', at(notion.id) + '/learning-evidence')).json();
  assert.equal(afterMove.reading.status, 'read', 'the mark follows the notion when its section moves');

  const files = await readdir(join(dataDir, 'reading-marks'));
  for (const url of [at(notion.id, sibling.id), at(notion.id, section.id, other.id), at(randomUUID()),
    `/api/domains/${randomUUID()}/courses/${course.id}/sections/${section.id}/notions/${notion.id}`]) {
    const r = await call('PATCH', url + '/reading-mark', { read: false, expectedRevision: 1 });
    assert.equal(r.statusCode, 404, url + ' ' + r.body);
    assert.equal((await call('GET', url + '/learning-evidence')).statusCode, 404);
  }
  assert.deepEqual(await readdir(join(dataDir, 'reading-marks')), files, 'refused commands never write');
  assert.equal((await call('GET', at(notion.id) + '/learning-evidence')).json().reading.status, 'read');
  assert.ok(domain.id);
});

test('concurrent commands with the same revision persist exactly one event', async t => {
  const { call, notion, at } = await fixture(t);
  const results = await Promise.all([
    call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 0 }),
    call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 0 }),
    call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 0 }),
  ]);
  // The first wins; later ones see revision 1 and are rejected as stale.
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409, 409]);
  assert.ok(results.filter(r => r.statusCode === 409).every(r => r.json().error.code === 'READING_MARK_CHANGED'));
  const opposite = await Promise.all([
    call('PATCH', at(notion.id) + '/reading-mark', { read: false, expectedRevision: 1 }),
    call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 1 }),
  ]);
  const evidence = (await call('GET', at(notion.id) + '/learning-evidence')).json();
  assert.equal(evidence.reading.history.total, evidence.reading.revision);
  assert.ok(evidence.reading.revision <= 2);
  assert.ok(opposite.some(r => r.statusCode === 200));
});

test('flashcard recall neither changes the read mark nor is changed by it; invalid commands are rejected', async t => {
  const { call, course, notion, at } = await fixture(t);
  const sessionId = randomUUID();
  const prepared = (await call('POST', '/api/revision/sessions', { sessionId, courseId: course.id, notionIds: [notion.id] })).json().session;
  const started = (await call('POST', `/api/revision/sessions/${sessionId}/start`, { expectedRevision: prepared.revision })).json();
  const attempt = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, {
    submissionId: randomUUID(), exerciseId: notion.id, selfAssessment: 'remembered', expectedRevision: started.session.revision,
  });
  assert.equal(attempt.statusCode, 200, attempt.body);
  const recalled = (await call('GET', at(notion.id) + '/learning-evidence')).json();
  assert.equal(recalled.reading.status, 'not-marked', 'a remembered flashcard does not mark the notion read');
  assert.equal(recalled.mastery.score, 100);
  assert.deepEqual(recalled.mastery.markers, { read: false, understood: true, applied: false });
  assert.equal((await call('PATCH', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 0 })).statusCode, 200);
  const both = (await call('GET', at(notion.id) + '/learning-evidence')).json();
  assert.deepEqual(both.recall, recalled.recall, 'existing flashcard evidence is untouched');
  assert.deepEqual({ ...both.mastery, markers: { ...both.mastery.markers, read: false } }, recalled.mastery, 'reading only sets the read marker');

  for (const body of [{ read: 'yes', expectedRevision: 1 }, { read: true }, { read: true, expectedRevision: -1 },
    { read: true, expectedRevision: 1, score: 3 }, [], 'not json']) {
    const r = await call('PATCH', at(notion.id) + '/reading-mark', typeof body === 'string' ? body : body);
    assert.equal(r.statusCode, 400, JSON.stringify(body) + ' ' + r.body);
  }
  assert.equal((await call('PATCH', at(notion.id) + '/reading-mark', 'read=true', 'text/plain')).statusCode, 415);
  assert.equal((await call('PUT', at(notion.id) + '/reading-mark', { read: true, expectedRevision: 1 })).statusCode, 404);
});

test('an unreadable or tampered mark file is reported and never overwritten', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-reading-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = await makeReadingMarkStore(dataDir);
  const id = { courseId: randomUUID(), notionId: randomUUID() };
  const file = join(dataDir, 'reading-marks', createHash('sha256').update(id.courseId + ':' + id.notionId).digest('hex') + '.json');
  for (const content of ['{', JSON.stringify({ schemaVersion: 1, ...id, revision: 1, events: [{ kind: 'unmarked-read', at: '2026-12-01T00:00:00Z' }] }),
    JSON.stringify({ schemaVersion: 1, ...id, courseId: randomUUID(), revision: 1, events: [{ kind: 'marked-read', at: '2026-12-01T00:00:00Z' }] })]) {
    await writeFile(file, content, { mode: 0o600 });
    await assert.rejects(store.read(id), { code: 'READING_MARK_UNREADABLE' });
    await assert.rejects(store.set(id, { read: true, expectedRevision: 1 }, async () => {}), { code: 'READING_MARK_UNREADABLE' });
  }
  await writeFile(file, JSON.stringify({ schemaVersion: 1, ...id, revision: 1, events: [{ kind: 'marked-read', at: '2026-12-01T00:00:00Z' }] }), { mode: 0o600 });
  assert.equal((await store.read(id)).status, 'read');
  await chmod(file, 0o644);
  await assert.rejects(store.read(id), { code: 'READING_MARK_UNREADABLE' });
  await chmod(file, 0o600);
  await assert.rejects(store.set(id, { read: false, expectedRevision: 1 }, async () => { throw new Error('gone'); }), /gone/);
  assert.equal((await store.read(id)).status, 'read', 'a failed membership check leaves the mark unchanged');
});

test('a cross-course move carries the mark once and never overwrites a different one (E1-US07)', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-reading-rebind-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = await makeReadingMarkStore(dataDir);
  const from = { courseId: randomUUID(), notionId: randomUUID() }, to = { ...from, courseId: randomUUID() };
  assert.equal(await store.rebindCourse(from, to.courseId), 0, 'nothing to carry');
  const mark = await store.set(from, { read: true, expectedRevision: 0 }, async () => {});
  assert.equal(await store.rebindCourse(from, to.courseId), 1);
  assert.equal(await store.rebindCourse(from, to.courseId), 0, 'idempotent');
  assert.deepEqual(await store.read(to), mark);
  assert.equal((await store.read(from)).revision, 0);
  // A different mark already at the destination is never overwritten.
  await store.set(from, { read: true, expectedRevision: 0 }, async () => {});
  await store.set(from, { read: false, expectedRevision: 1 }, async () => {});
  await assert.rejects(store.rebindCourse(from, to.courseId), { code: 'READING_MARK_UNREADABLE' });
  assert.equal((await store.read(from)).revision, 2);
});

test('the evidence builder keeps reading separate from recall and mastery', () => {
  const scope = { courseId: 'c', notionId: 'n', targetLevel: 'advanced' } as const;
  const reading = { nature: 'learner-declared', status: 'read', revision: 1, since: '2026-12-01T00:00:00Z',
    history: { total: 1, recent: [{ kind: 'marked-read', at: '2026-12-01T00:00:00Z' }] } } as const;
  const result = buildLearningEvidence(scope, [], { ...reading, history: { ...reading.history, recent: [...reading.history.recent] } });
  assert.equal(result.mastery.score, null);
  assert.equal(result.mastery.state, 'discovery');
  assert.equal(result.recall.total, 0);
  assert.equal(result.reading.status, 'read');
  assert.equal(buildLearningEvidence(scope, []).reading.status, 'not-marked');
});
