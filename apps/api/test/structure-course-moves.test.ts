import assert from 'node:assert/strict';
import { access, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

const headers = { host: '127.0.0.1:undefined' };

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

/** Two synthetic courses: the first has a module › chapter › section with a rich notion; the second an empty module. */
async function seed(dataDir: string) {
  const sources = await makeSourceStore(dataDir);
  const source = await sources.create('synthetique.pdf', '', Buffer.from('source synthétique'));
  await sources.save({ ...source, status: 'ready', prepared: { blocks: [
    { blockId: 'b0001', text: 'Passage synthétique', kind: 'paragraph', sourceRef: { page: 2 } },
  ] } });
  const { app, call } = await open(dataDir);
  const domain = (await call('POST', '/api/domains', { name: 'Domaine synthétique' }, 201)).body.domain;
  const courses = '/api/domains/' + domain.id + '/courses';
  const course = (await call('POST', courses, { name: 'Cours de départ', level: 'beginner' }, 201)).body.course;
  const other = (await call('POST', courses, { name: 'Cours d’arrivée', level: 'beginner' }, 201)).body.course;
  const base = (c: any, d = domain) => '/api/domains/' + d.id + '/courses/' + c.id;
  const node = async (c: any, kind: string, parentId: string, name: string, d = domain) =>
    (await call('POST', base(c, d) + '/structure', { kind, parentId, name }, 201)).body.node;
  const module = await node(course, 'module', course.id, 'Messagerie');
  const keep = await node(course, 'module', course.id, 'Reste');
  const chapter = await node(course, 'chapter', module.id, 'Fiabilité');
  const section = await node(course, 'section', chapter.id, 'Rejeu');
  const stay = await node(course, 'section', (await node(course, 'chapter', keep.id, 'Fixe')).id, 'Voisine');
  const target = await node(other, 'module', other.id, 'Accueil');
  const targetChapter = await node(other, 'chapter', target.id, 'Accueil des chapitres');
  const notionsAt = (c: any, s: any, d = domain) => base(c, d) + '/sections/' + s.id + '/notions';
  const notion = (await call('POST', notionsAt(course, section), { name: 'Idempotence' }, 201)).body.notion;
  const neighbour = (await call('POST', notionsAt(course, stay), { name: 'Message' }, 201)).body.notion;
  const ref = (c: any, s: any, n: any, d = domain) => ({ domainId: d.id, courseId: c.id, sectionId: s.id, notionId: n.id });
  const link = (await call('POST', notionsAt(course, section) + '/' + notion.id + '/links',
    { target: ref(course, stay, neighbour), relation: 'prerequisite' }, 201)).body.link;
  const tag = (await call('POST', '/api/tags', { label: 'Fiabilité', scope: { kind: 'global' } }, 201)).body.tag;
  await call('PUT', '/api/tag-associations/notion/' + notion.id + '/' + tag.id + '?domainId=' + domain.id + '&courseId=' + course.id +
    '&sectionId=' + section.id, undefined, 200);
  const attachment = (await call('POST', '/api/source-attachments', { sourceId: source.id, role: 'support', blockIds: ['b0001'],
    target: { kind: 'chapter', id: chapter.id, domainId: domain.id, courseId: course.id } }, 201)).body.attachment;
  await call('PATCH', notionsAt(course, section) + '/' + notion.id + '/learning-note', { text: 'Note de notion', expectedRevision: 0 }, 200);
  await call('PATCH', base(course) + '/sections/' + section.id + '/learning-note', { text: 'Note de section', expectedRevision: 0 }, 200);
  await call('PATCH', notionsAt(course, section) + '/' + notion.id + '/reading-mark', { read: true, expectedRevision: 0 }, 200);
  return { app, call, domain, course, other, base, node, module, keep, chapter, section, stay, target, targetChapter, notionsAt, notion,
    neighbour, link, tag, attachment, ref, sourceId: source.id };
}

async function tempDir(t: test.TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'knowledge-structure-move-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('moves a module with its chapters, sections and notions to another course, keeping every identity and record', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  t.after(() => s.app.close());
  const { call } = s;
  const revision = (await call('GET', s.base(s.course) + '/structure', undefined, 200)).body.structureRevision;
  const moved = (await call('POST', s.base(s.course) + '/structure/move-to-course', { nodeId: s.module.id, destinationCourseId: s.other.id,
    destinationId: s.other.id, expectedStructureRevision: revision, confirm: true }, 200)).body;
  assert.deepEqual([moved.node.id, moved.node.parentId, moved.node.position], [s.module.id, s.other.id, 1]);
  assert.deepEqual(moved.rebound, { notions: 1, links: 1, attachments: 1, notes: 2, reading: 1 });

  const origin = (await call('GET', s.base(s.course) + '/structure', undefined, 200)).body.nodes.map((n: any) => n.id);
  assert.ok(!origin.includes(s.module.id) && !origin.includes(s.chapter.id) && !origin.includes(s.section.id));
  assert.ok(origin.includes(s.keep.id) && origin.includes(s.stay.id));
  const destination = (await call('GET', s.base(s.other) + '/structure', undefined, 200)).body.nodes;
  assert.deepEqual(destination.filter((n: any) => [s.module.id, s.chapter.id, s.section.id].includes(n.id)).map((n: any) => [n.id, n.parentId]),
    [[s.module.id, s.other.id], [s.chapter.id, s.module.id], [s.section.id, s.chapter.id]]);

  const at = s.notionsAt(s.other, s.section) + '/' + s.notion.id;
  assert.equal((await call('GET', at, undefined, 200)).body.notion.name, 'Idempotence');
  assert.equal((await call('GET', s.notionsAt(s.course, s.section))).status, 404);
  const reverse = (await call('GET', s.notionsAt(s.course, s.stay) + '/' + s.neighbour.id + '/links', undefined, 200)).body.links;
  assert.deepEqual(reverse.map((l: any) => [l.id, l.target.courseId]), [[s.link.id, s.other.id]]);
  const chapterTarget = { kind: 'chapter', id: s.chapter.id, domainId: s.domain.id, courseId: s.other.id };
  assert.deepEqual((await call('GET', '/api/source-attachments?' + new URLSearchParams(chapterTarget), undefined, 200)).body.items.map((a: any) => a.id),
    [s.attachment.id]);
  assert.equal((await call('GET', at + '/learning-note', undefined, 200)).body.note.text, 'Note de notion');
  assert.equal((await call('GET', s.base(s.other) + '/sections/' + s.section.id + '/learning-note', undefined, 200)).body.note.text, 'Note de section');
  assert.equal((await call('GET', at + '/learning-evidence', undefined, 200)).body.reading.status, 'read');
  const tags = (await call('GET', '/api/tag-associations/notion/' + s.notion.id + '?domainId=' + s.domain.id + '&courseId=' + s.other.id +
    '&sectionId=' + s.section.id, undefined, 200)).body.tags;
  assert.deepEqual(tags.map((tag: any) => tag.id), [s.tag.id]);
  // Writes keep working at the new place, and nothing stays journaled.
  await call('POST', s.notionsAt(s.other, s.section), { name: 'Nouvelle notion' }, 201);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  assert.ok(!(await readdir(join(dir, 'notions'))).some(name => name.includes(s.course.id + '-' + s.section.id)));
});

test('moves a section to a chapter of a course in another domain', async t => {
  const s = await seed(await tempDir(t));
  t.after(() => s.app.close());
  const { call } = s;
  const domain = (await call('POST', '/api/domains', { name: 'Autre domaine' }, 201)).body.domain;
  const far = (await call('POST', '/api/domains/' + domain.id + '/courses', { name: 'Cours lointain', level: 'beginner' }, 201)).body.course;
  const chapter = await s.node(far, 'chapter', (await s.node(far, 'module', far.id, 'M', domain)).id, 'C', domain);
  const revision = (await call('GET', s.base(s.course) + '/structure', undefined, 200)).body.structureRevision;
  await call('POST', s.base(s.course) + '/structure/move-to-course', { nodeId: s.section.id, destinationCourseId: far.id, destinationDomainId: domain.id,
    destinationId: chapter.id, expectedStructureRevision: revision, name: 'Rejeu des messages', confirm: true }, 200);
  const at = s.notionsAt(far, s.section, domain) + '/' + s.notion.id;
  assert.equal((await call('GET', at, undefined, 200)).body.notion.id, s.notion.id);
  const node = (await call('GET', s.base(far, domain) + '/structure', undefined, 200)).body.nodes.find((n: any) => n.id === s.section.id);
  assert.deepEqual([node.name, node.parentId], ['Rejeu des messages', chapter.id]);
  // The chapter stayed in its course; its attachment is untouched.
  const chapterTarget = { kind: 'chapter', id: s.chapter.id, domainId: s.domain.id, courseId: s.course.id };
  assert.equal((await call('GET', '/api/source-attachments?' + new URLSearchParams(chapterTarget), undefined, 200)).body.items.length, 1);
});

test('refuses invalid destinations, stale revisions, homonyms and tags that cannot follow, changing nothing', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  t.after(() => s.app.close());
  const { call } = s;
  const url = s.base(s.course) + '/structure/move-to-course';
  const revision = (await call('GET', s.base(s.course) + '/structure', undefined, 200)).body.structureRevision;
  const command = { nodeId: s.chapter.id, destinationCourseId: s.other.id, destinationId: s.target.id, expectedStructureRevision: revision, confirm: true };
  await s.node(s.other, 'chapter', s.target.id, 'FIABILITÉ');
  const rejected: [unknown, number, string][] = [
    [{ ...command, confirm: false }, 400, 'INVALID_STRUCTURE_MOVE'],
    [{ ...command, destinationCourseId: undefined }, 400, 'INVALID_STRUCTURE_MOVE'],
    [{ ...command, destinationCourseId: s.course.id }, 400, 'INVALID_STRUCTURE_DESTINATION'],
    [{ ...command, destinationId: s.other.id }, 400, 'INVALID_STRUCTURE_DESTINATION'],
    [{ ...command, destinationId: s.targetChapter.id }, 400, 'INVALID_STRUCTURE_DESTINATION'],
    [{ ...command, destinationCourseId: s.chapter.id }, 400, 'INVALID_STRUCTURE_DESTINATION'],
    [{ ...command, nodeId: s.target.id }, 404, 'STRUCTURE_NODE_NOT_FOUND'],
    [{ ...command, expectedStructureRevision: revision - 1 }, 409, 'STRUCTURE_MOVE_CHANGED'],
    [command, 409, 'STRUCTURE_MOVE_DUPLICATE'],
  ];
  const before = await Promise.all([s.course, s.other].map(c => call('GET', s.base(c) + '/structure', undefined, 200)));
  for (const [body, status, code] of rejected) {
    const result = await call('POST', url, body);
    assert.deepEqual([result.status, result.body.error?.code], [status, code], JSON.stringify(body));
  }
  const scoped = (await call('POST', '/api/tags', { label: 'Propre au cours', scope: { kind: 'course', domainId: s.domain.id, courseId: s.course.id } }, 201)).body.tag;
  await call('PUT', '/api/tag-associations/section/' + s.section.id + '/' + scoped.id + '?domainId=' + s.domain.id + '&courseId=' + s.course.id, undefined, 200);
  const refused = await call('POST', url, { ...command, name: 'Fiabilité des messages' });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'STRUCTURE_MOVE_TAG_SCOPE']);
  assert.match(refused.body.error.message, /Propre au cours/);
  const after = await Promise.all([s.course, s.other].map(c => call('GET', s.base(c) + '/structure', undefined, 200)));
  assert.deepEqual(after.map(r => r.body.nodes), before.map(r => r.body.nodes));
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
});

test('finishes an interrupted structure move from its journal on startup', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  const revision = (await s.call('GET', s.base(s.course) + '/structure', undefined, 200)).body.structureRevision;
  await s.app.close();
  const journal = { schemaVersion: 2, kind: 'structure', nodeId: s.chapter.id, expectedRevision: revision,
    from: { domainId: s.domain.id, courseId: s.course.id }, to: { domainId: s.domain.id, courseId: s.other.id, parentId: s.target.id },
    nodes: [s.chapter.id, s.section.id], sections: [s.section.id], notions: [{ sectionId: s.section.id, notionId: s.notion.id }] };
  await writeFile(join(dir, 'notion-moves', 'pending.json'), JSON.stringify(journal), { mode: 0o600 });
  const reopened = await open(dir);
  t.after(() => reopened.app.close());
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  const at = s.notionsAt(s.other, s.section) + '/' + s.notion.id;
  assert.equal((await reopened.call('GET', at, undefined, 200)).body.notion.id, s.notion.id);
  assert.equal((await reopened.call('GET', at + '/links', undefined, 200)).body.links[0].id, s.link.id);
  assert.equal((await reopened.call('GET', at + '/learning-evidence', undefined, 200)).body.reading.status, 'read');
  const nodes = (await reopened.call('GET', s.base(s.other) + '/structure', undefined, 200)).body.nodes;
  assert.equal(nodes.find((n: any) => n.id === s.chapter.id).parentId, s.target.id);
  assert.ok(!(await reopened.call('GET', s.base(s.course) + '/structure', undefined, 200)).body.nodes.some((n: any) => n.id === s.chapter.id));
});

test('moves a course to another domain with its structure, notions, records and course-scoped tags', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  t.after(() => s.app.close());
  const { call } = s;
  const domain = (await call('POST', '/api/domains', { name: 'Domaine d’accueil' }, 201)).body.domain;
  const own = (await call('POST', '/api/tags', { label: 'Propre au cours', scope: { kind: 'course', domainId: s.domain.id, courseId: s.course.id } }, 201)).body.tag;
  await call('PUT', '/api/tag-associations/notion/' + s.notion.id + '/' + own.id + '?domainId=' + s.domain.id + '&courseId=' + s.course.id +
    '&sectionId=' + s.section.id, undefined, 200);
  await call('PATCH', s.base(s.course) + '/learning-note', { text: 'Note de cours', expectedRevision: 0 }, 200);
  const courseAttachment = (await call('POST', '/api/source-attachments', { sourceId: s.sourceId, role: 'reference', blockIds: ['b0001'],
    target: { kind: 'course', id: s.course.id, domainId: s.domain.id } }, 201)).body.attachment;
  const moved = (await call('POST', s.base(s.course) + '/move-to-domain', { destinationDomainId: domain.id,
    expectedRevision: s.course.revision, confirm: true }, 200)).body;
  assert.deepEqual([moved.course.id, moved.course.domainId, moved.course.name], [s.course.id, domain.id, s.course.name]);
  assert.deepEqual((await call('GET', '/api/domains/' + s.domain.id + '/courses', undefined, 200)).body.courses.map((c: any) => c.id), [s.other.id]);
  const nodes = (await call('GET', s.base(s.course, domain) + '/structure', undefined, 200)).body.nodes.map((n: any) => n.id);
  assert.ok([s.module.id, s.chapter.id, s.section.id, s.keep.id, s.stay.id].every(id => nodes.includes(id)));
  const at = s.notionsAt(s.course, s.section, domain) + '/' + s.notion.id;
  assert.equal((await call('GET', at, undefined, 200)).body.notion.id, s.notion.id);
  assert.equal((await call('GET', at + '/links', undefined, 200)).body.links[0].target.notionId, s.neighbour.id);
  assert.equal((await call('GET', at + '/learning-note', undefined, 200)).body.note.text, 'Note de notion');
  assert.equal((await call('GET', s.base(s.course, domain) + '/learning-note', undefined, 200)).body.note.text, 'Note de cours');
  assert.equal((await call('GET', at + '/learning-evidence', undefined, 200)).body.reading.status, 'read');
  const courseTarget = { kind: 'course', id: s.course.id, domainId: domain.id };
  assert.deepEqual((await call('GET', '/api/source-attachments?' + new URLSearchParams(courseTarget), undefined, 200)).body.items.map((a: any) => a.id),
    [courseAttachment.id]);
  const tags = (await call('GET', '/api/tag-associations/notion/' + s.notion.id + '?domainId=' + domain.id + '&courseId=' + s.course.id +
    '&sectionId=' + s.section.id, undefined, 200)).body.tags;
  assert.deepEqual(tags.map((tag: any) => [tag.id, tag.scope.domainId ?? null]).sort(), [[own.id, domain.id], [s.tag.id, null]].sort());
  await call('POST', s.notionsAt(s.course, s.section, domain), { name: 'Après le déplacement' }, 201);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
});

test('refuses a course move while a domain tag cannot follow, or to the same, unknown or crowded domain', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  t.after(() => s.app.close());
  const { call } = s;
  const domain = (await call('POST', '/api/domains', { name: 'Domaine d’accueil' }, 201)).body.domain;
  await call('POST', '/api/domains/' + domain.id + '/courses', { name: 'COURS DE DÉPART', level: 'beginner' }, 201);
  const url = s.base(s.course) + '/move-to-domain';
  const command = { destinationDomainId: domain.id, expectedRevision: s.course.revision, confirm: true };
  const rejected: [unknown, number, string][] = [
    [{ ...command, confirm: false }, 400, 'INVALID_COURSE_MOVE'],
    [{ ...command, destinationDomainId: s.domain.id }, 400, 'INVALID_COURSE_DESTINATION'],
    [{ ...command, destinationDomainId: s.other.id }, 404, 'DOMAIN_NOT_FOUND'],
    [{ ...command, expectedRevision: 9 }, 409, 'COURSE_MOVE_CHANGED'],
    [command, 409, 'DUPLICATE_COURSE'],
  ];
  for (const [body, status, code] of rejected) {
    const result = await call('POST', url, body);
    assert.deepEqual([result.status, result.body.error?.code], [status, code], JSON.stringify(body));
  }
  const local = (await call('POST', '/api/tags', { label: 'Propre au domaine', scope: { kind: 'domain', domainId: s.domain.id } }, 201)).body.tag;
  await call('PUT', '/api/tag-associations/chapter/' + s.chapter.id + '/' + local.id + '?domainId=' + s.domain.id + '&courseId=' + s.course.id, undefined, 200);
  const refused = await call('POST', url, { ...command, name: 'Cours renommé' });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'COURSE_MOVE_TAG_SCOPE']);
  assert.match(refused.body.error.message, /Propre au domaine/);
  assert.equal((await call('GET', s.base(s.course), undefined, 200)).body.course.domainId, s.domain.id);
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
});

test('finishes an interrupted course move from its journal on startup', async t => {
  const dir = await tempDir(t);
  const s = await seed(dir);
  const domain = (await s.call('POST', '/api/domains', { name: 'Domaine d’accueil' }, 201)).body.domain;
  const structure = (await s.call('GET', s.base(s.course) + '/structure', undefined, 200)).body.nodes;
  await s.app.close();
  const journal = { schemaVersion: 2, kind: 'course', courseId: s.course.id, expectedRevision: s.course.revision,
    from: { domainId: s.domain.id, courseId: s.course.id }, to: { domainId: domain.id, courseId: s.course.id },
    nodes: structure.map((n: any) => n.id), sections: structure.filter((n: any) => n.kind === 'section').map((n: any) => n.id),
    notions: [{ sectionId: s.section.id, notionId: s.notion.id }, { sectionId: s.stay.id, notionId: s.neighbour.id }] };
  await writeFile(join(dir, 'notion-moves', 'pending.json'), JSON.stringify(journal), { mode: 0o600 });
  const reopened = await open(dir);
  t.after(() => reopened.app.close());
  await assert.rejects(access(join(dir, 'notion-moves', 'pending.json')));
  assert.equal((await reopened.call('GET', s.base(s.course, domain), undefined, 200)).body.course.domainId, domain.id);
  const at = s.notionsAt(s.course, s.section, domain) + '/' + s.notion.id;
  assert.equal((await reopened.call('GET', at + '/links', undefined, 200)).body.links[0].id, s.link.id);
  assert.equal((await reopened.call('GET', s.base(s.course)).then(r => r.status)), 404);
});
