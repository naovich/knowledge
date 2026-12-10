import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { type AssessmentEntry, assessNotion } from '../src/mastery.ts';
import { makeProgress } from '../src/progress.ts';
import { buildApi } from '../src/server.ts';

const localHeaders = { host: '127.0.0.1:undefined' };
const id = (): string => randomUUID();

test('progress aggregates notions by chapter, course and domain and validates a chapter at the threshold', async () => {
  const domainId = id(), courseId = id(), emptyCourse = id(), module = id(), chapterA = id(), chapterB = id();
  const sectionA = id(), sectionB = id(), loose = id();
  const notionsBySection = new Map([[sectionA, [id(), id()]], [sectionB, [id()]], [loose, [id()]]]);
  const nodes = [
    { id: module, parentId: courseId, kind: 'module', name: 'Module', position: 0 },
    { id: chapterA, parentId: module, kind: 'chapter', name: 'Chapitre A', position: 0 },
    { id: chapterB, parentId: module, kind: 'chapter', name: 'Chapitre B', position: 1 },
    { id: sectionA, parentId: chapterA, kind: 'section', name: 'Section A', position: 0 },
    { id: sectionB, parentId: chapterB, kind: 'section', name: 'Section B', position: 1 },
    { id: loose, parentId: module, kind: 'section', name: 'Hors chapitre', position: 2 },
  ];
  const [a1, a2] = notionsBySection.get(sectionA)!, [b1] = notionsBySection.get(sectionB)!;
  let n = 0;
  const answer = (notionId: string, day: number, format: 'flashcard' | 'ordered_steps', outcome: string): AssessmentEntry => ({
    attemptId: 'x' + ++n, notionId, format, outcome, submittedAt: new Date(Date.UTC(2026, 11, day)).toISOString(),
    mode: format === 'flashcard' ? 'self-reported' : 'recorded-order',
  });
  const mastered = (notionId: string) => [answer(notionId, 1, 'flashcard', 'remembered'), answer(notionId, 2, 'flashcard', 'remembered'),
    answer(notionId, 3, 'ordered_steps', 'correct')];
  const entries = [...mastered(a1!), ...mastered(a2!), answer(b1!, 1, 'flashcard', 'missed'), answer(b1!, 2, 'ordered_steps', 'incorrect'),
    { ...answer(b1!, 3, 'ordered_steps', 'correct'), format: 'quiz_single_choice' as const, mode: 'simulated' as const },
    answer(id(), 4, 'flashcard', 'remembered')];
  const progress = makeProgress({
    domains: { list: async () => [{ id: domainId, name: 'Domaine' }] as never },
    courses: { list: async () => [{ id: courseId, name: 'Cours', level: 'advanced' }, { id: emptyCourse, name: 'Vide', level: 'beginner' }] as never },
    structure: { list: async (_d: string, c: string) => (c === courseId ? nodes : []) as never },
    notions: { list: async (_d: string, _c: string, s: string) => (notionsBySection.get(s) ?? []).map(notionId => ({ id: notionId, name: 'N ' + notionId.slice(0, 4), title: notionId === b1 ? 'Titre B' : '' })) as never },
    reading: { read: async ({ notionId }: { notionId: string }) => ({ status: notionId === b1 ? 'read' : 'not-marked', history: { total: 0, recent: [] } }) as never },
    assessments: async () => entries,
  });
  const course = await progress.course(domainId, courseId);
  assert.equal(course.targetLevel, 'advanced');
  assert.deepEqual(course.summary, { score: 50, coverage: 75, notions: 4, mastered: 2, fragile: 1 });
  assert.deepEqual(course.chapters.map(c => [c.name, c.summary.score, c.validated]), [['Chapitre A', 100, true], ['Chapitre B', 0, false]]);
  // E1-US20: modules and sections aggregate the same way; a section outside any chapter still counts in its module.
  assert.deepEqual(course.modules.map(m => [m.name, m.summary.notions, m.summary.score]), [['Module', 4, 50]]);
  assert.deepEqual(course.sections.map(x => [x.name, x.summary.notions, x.summary.score]),
    [['Section A', 2, 100], ['Section B', 1, 0], ['Hors chapitre', 1, 0]]);
  const b = course.notions.find(row => row.notionId === b1)!;
  assert.equal(b.mastery.state, 'fragile');
  assert.equal(b.mastery.evidenceCount, 2, 'the simulated answer is excluded');
  assert.equal(b.mastery.markers.read, true);
  assert.equal('history' in b.mastery, false);
  assert.equal(course.notions.find(row => row.sectionId === loose)!.chapterId, null);
  const domain = await progress.domain(domainId);
  assert.deepEqual(domain.summary, course.summary);
  assert.deepEqual(domain.courses.map(c => [c.name, c.summary.notions, c.summary.score]), [['Cours', 4, 50], ['Vide', 0, null]]);
  assert.equal('title' in course.notions[0]!, false);

  // E1-US21: E10 alone decides fragility; the library gets the fragile notions with their full context.
  const fragile = await progress.fragile({});
  assert.deepEqual(fragile.notions, [{ domainId, courseId, sectionId: sectionB, notionId: b1, title: 'Titre B',
    context: ['Domaine', 'Cours', 'Module', 'Chapitre B', 'Section B'], score: 0, reasons: ['low-score', 'recent-failures'] }]);
  assert.equal(fragile.total, 1);
  assert.deepEqual((await progress.fragile({ domainId, courseId: emptyCourse })).notions, []);
  assert.equal((await progress.fragile({ domainId, courseId })).total, 1);
  await assert.rejects(progress.fragile({ courseId }), { code: 'INVALID_PROGRESS_SCOPE' });
  await assert.rejects(progress.fragile({ domainId: id() }), { code: 'DOMAIN_NOT_FOUND' });
  await assert.rejects(progress.fragile({ domainId, courseId: id() }), { code: 'COURSE_NOT_FOUND' });
  await assert.rejects(progress.fragile({ domainId: 'x' }), { code: 'INVALID_PROGRESS_SCOPE' });
  await assert.rejects(progress.course(domainId, id()), { code: 'COURSE_NOT_FOUND' });
  await assert.rejects(progress.course('x', courseId), { code: 'INVALID_PROGRESS_SCOPE' });

  // E14-US01: XP from real activity on notions of the library; an answer to a deleted notion earns nothing.
  const xp = await progress.xp();
  assert.deepEqual(xp.rules.map(rule => [rule.id, rule.points, rule.count, rule.xp]),
    [['exercise', 10, 8, 80], ['success', 5, 6, 30], ['read', 5, 1, 5], ['mastered', 20, 2, 40], ['boss', 50, 0, 0]]);
  assert.deepEqual([xp.total, xp.level, xp.intoLevel, xp.perLevel], [155, 2, 55, 100]);
  assert.equal(xp.recent.length, 8, 'the simulated exercise earns nothing');
  const day3 = new Date(Date.UTC(2026, 11, 3)).toISOString();
  assert.deepEqual(xp.recent.filter(gain => gain.at === day3).map(gain => [gain.title, gain.xp]).sort(),
    [['N ' + a1!.slice(0, 4), 15], ['N ' + a2!.slice(0, 4), 15]].sort());

  // E14-US10: the progress map lists the library in reading order with each level's state.
  const map = await progress.map();
  assert.equal(map.model, 'progress-map-v1');
  assert.equal(map.truncated, false);
  assert.deepEqual(map.domains.map(d => [d.name, d.summary.notions]), [['Domaine', 4]]);
  const [mapCourse, emptyMapCourse] = map.domains[0]!.courses;
  assert.deepEqual(mapCourse!.chapters.map(c => [c.name, c.validated, c.bossBeaten, c.notions.map(row => row.state)]),
    [['Chapitre A', true, false, ['mastered', 'mastered']], ['Chapitre B', false, false, ['fragile']]]);
  assert.deepEqual(mapCourse!.chapters[1]!.notions[0], { notionId: b1, sectionId: sectionB, title: 'Titre B', state: 'fragile', score: 0 });
  assert.deepEqual(mapCourse!.looseNotions!.map(row => [row.sectionId, row.state]), [[loose, 'not-started']]);
  assert.deepEqual([emptyMapCourse!.name, emptyMapCourse!.chapters, 'looseNotions' in emptyMapCourse!], ['Vide', [], false]);
  const withBoss = makeProgress({
    domains: { list: async () => [{ id: domainId, name: 'Domaine' }] as never },
    courses: { list: async () => [{ id: courseId, name: 'Cours', level: 'advanced' }] as never },
    structure: { list: async () => [...nodes].reverse() as never },
    notions: { list: async (_d: string, _c: string, s: string) => (notionsBySection.get(s) ?? []).map(notionId => ({ id: notionId, name: 'N', title: '' })) as never },
    reading: { read: async () => ({ status: 'not-marked', history: { total: 0, recent: [] } }) as never },
    assessments: async () => entries,
    bossVictories: async () => [{ chapterId: chapterB, courseId, domainId, at: '2026-12-05T00:00:00.000Z', score: 8, total: 10 }] as never,
  });
  const reordered = (await withBoss.map()).domains[0]!.courses[0]!;
  assert.deepEqual(reordered.chapters.map(c => [c.name, c.bossBeaten]), [['Chapitre A', false], ['Chapitre B', true]], 'reading order, not storage order');
});

test('progress routes report a flashcard recall for the course and the domain', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-progress-'));
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  await app.ready();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const call = (method: string, url: string, payload?: unknown) => app.inject({ method, url,
    headers: { ...localHeaders, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const domain = (await call('POST', '/api/domains', { name: 'Domaine' })).json().domain;
  const course = (await call('POST', `/api/domains/${domain.id}/courses`, { name: 'Cours', level: 'intermediate' })).json().course;
  const structure = `/api/domains/${domain.id}/courses/${course.id}/structure`;
  const module = (await call('POST', structure, { kind: 'module', parentId: course.id, name: 'Module' })).json().node;
  const chapter = (await call('POST', structure, { kind: 'chapter', parentId: module.id, name: 'Chapitre' })).json().node;
  const section = (await call('POST', structure, { kind: 'section', parentId: chapter.id, name: 'Section' })).json().node;
  const notions = `/api/domains/${domain.id}/courses/${course.id}/sections/${section.id}/notions`;
  const bare = (await call('POST', notions, { name: 'Notion' })).json().notion;
  const notion = (await call('PATCH', `${notions}/${bare.id}`, { expectedRevision: bare.revision, definition: 'Définition fictive.' })).json().notion;
  const sessionId = randomUUID();
  const prepared = (await call('POST', '/api/revision/sessions', { sessionId, courseId: course.id, notionIds: [notion.id] })).json().session;
  const started = (await call('POST', `/api/revision/sessions/${sessionId}/start`, { expectedRevision: prepared.revision })).json();
  const attempt = await call('POST', `/api/revision/sessions/${sessionId}/attempts`, {
    submissionId: randomUUID(), exerciseId: notion.id, selfAssessment: 'remembered', expectedRevision: started.session.revision });
  assert.equal(attempt.statusCode, 200, attempt.body);
  const result = await call('GET', `/api/domains/${domain.id}/courses/${course.id}/progress`);
  assert.equal(result.statusCode, 200, result.body);
  const body = result.json();
  assert.equal(body.targetLevel, 'intermediate');
  assert.deepEqual(body.summary, { score: 100, coverage: 100, notions: 1, mastered: 0, fragile: 0 });
  assert.equal(body.notions[0].mastery.state, 'discovery');
  assert.equal(body.chapters[0].validated, false);
  const domainProgress = await call('GET', `/api/domains/${domain.id}/progress`);
  assert.equal(domainProgress.statusCode, 200, domainProgress.body);
  assert.deepEqual(domainProgress.json().summary, body.summary);
  assert.equal((await call('GET', `/api/domains/${domain.id}/courses/${randomUUID()}/progress`)).statusCode, 404);
  // E14-US01: one remembered flashcard earns the exercise points and the success bonus.
  const xp = await call('GET', '/api/progress/xp');
  assert.equal(xp.statusCode, 200, xp.body);
  assert.deepEqual([xp.json().total, xp.json().level, xp.json().recent[0].title], [15, 1, 'Notion']);
  // E14-US05: the answer's date feeds the soft streak, and so does a "read" marking, even once unmarked.
  assert.equal(xp.json().activity.length, 1);
  assert.ok(Number.isFinite(Date.parse(xp.json().activity[0])));
  const mark = `${notions}/${notion.id}/reading-mark`;
  assert.equal((await call('PATCH', mark, { read: true, expectedRevision: 0 })).statusCode, 200);
  assert.equal((await call('PATCH', mark, { read: false, expectedRevision: 1 })).statusCode, 200);
  const later = (await call('GET', '/api/progress/xp')).json();
  assert.ok(later.activity.length >= 1 && later.activity.length <= 2, 'one action per half hour at most');
  assert.ok(Date.parse(later.activity[0]) >= Date.parse(xp.json().activity[0]), 'newest first');
  // E14-US03: today's actions for the daily quests: the remembered answer and the read marking.
  assert.deepEqual(later.lastActions.map((action: { kind: string }) => action.kind).sort(), ['read', 'success']);
  assert.equal((await call('GET', '/api/progress/xp?t=1')).statusCode, 400);
  const map = await call('GET', '/api/progress/map');
  assert.equal(map.statusCode, 200, map.body);
  assert.deepEqual(map.json().domains[0].courses[0].chapters[0].notions.map((row: { title: string; state: string }) => [row.title, row.state]), [['Notion', 'discovery']]);
  assert.equal((await call('GET', '/api/progress/map?x=1')).statusCode, 400);
});

test('fragility reasons are the mastery v1 rules that fired', () => {
  let n = 0;
  const at = (day: number) => new Date(Date.UTC(2026, 11, day)).toISOString();
  const step = (day: number, ok: boolean): AssessmentEntry => ({ attemptId: 'r' + ++n, notionId: 'n', format: 'ordered_steps',
    mode: 'recorded-order', outcome: ok ? 'correct' : 'incorrect', submittedAt: at(day) });
  assert.deepEqual(assessNotion([step(1, true), step(2, true), step(3, true)], false).fragility, []);
  assert.deepEqual(assessNotion([step(1, false), step(2, false)], false).fragility, ['low-score', 'recent-failures']);
  // Six right answers, then a wrong one: the score stays above 50 but falls 20 points or more from its best.
  const answers = [1, 2, 3, 4, 5, 6].map(day => step(day, true));
  const dropped = assessNotion([...answers, step(7, false)], false);
  assert.equal(dropped.mastery.state, 'fragile');
  assert.ok(dropped.mastery.score! >= 50);
  assert.deepEqual(dropped.fragility, ['drop']);
  // A later right answer clears the fragility.
  assert.deepEqual(assessNotion([...answers, step(7, false), step(8, true), step(9, true)], false).fragility, []);
});
