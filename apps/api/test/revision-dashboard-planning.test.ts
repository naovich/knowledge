import assert from 'node:assert/strict';
import test from 'node:test';

import {
  makeRevisionDashboardPlanningHandler,
  makeRevisionDashboardPlanningService,
} from '../src/revision-dashboard-planning.ts';

const domain = { id: 'domain', name: 'Sciences' };
const course = { id: 'course', name: 'Optique' };
const section = { id: 'section', kind: 'section', name: 'Lois' };
const notion = {
  id: 'notion', name: 'Réflexion', title: 'Loi de la réflexion', sectionId: section.id,
  createdAt: '2026-03-28T23:30:00.000Z', updatedAt: '2026-03-28T23:30:00.000Z', revision: 1,
  definition: '', explanation: '', example: '', caution: '', blocks: [], sources: [],
};

test('uses the user civil date and only explicit linked attempt evidence', async () => {
  const service = makeRevisionDashboardPlanningService({
    domains: { list: async () => [domain] },
    courses: { list: async () => [course] },
    structure: { list: async () => [section] },
    notions: { list: async () => [notion] },
  } as never, {
    listPlanningEvidence: async () => [{
      courseId: course.id, notionId: notion.id, occurredAt: '2026-03-29T22:30:00.000Z', outcome: 'remembered' as const, selfAssessed: true,
    }],
  }, () => new Date('2026-03-30T00:15:00.000Z'));

  const planning = await service('Europe/Paris');
  assert.equal(planning.referenceDate, '2026-03-30');
  assert.equal(planning.coverage.includedNotionCount, 1);
  assert.equal(planning.coverage.linkedValidatedAttemptCount, 1);
  assert.deepEqual(planning.courses[0]?.upcomingSuggestions[0], {
    kind: 'revision-suggestion',
    notion: { id: notion.id, title: notion.title },
    timing: 'upcoming', priority: 'normal', dueOn: '2026-03-31',
    reason: { kind: 'spaced-after-validated-attempt', label: 'Rappel espacé 1 jour après une tentative validée rappelée.' },
    result: { kind: 'validated-attempt-result', occurredOn: '2026-03-30', outcome: 'remembered' },
    nextAction: { kind: 'open-review', label: 'Ouvrir la révision' },
  });
  assert(planning.coverage.notCovered.some(item => item.includes('Aucun score')));
});

test('sorts same-day evidence by timestamp before projecting civil dates', async () => {
  const service = makeRevisionDashboardPlanningService({
    domains: { list: async () => [domain] }, courses: { list: async () => [course] },
    structure: { list: async () => [section] }, notions: { list: async () => [notion] },
  } as never, {
    // Open sessions are listed first by the store, even when their attempt is newer than completed history.
    listPlanningEvidence: async () => [
      { courseId: course.id, notionId: notion.id, occurredAt: '2026-03-30T15:00:00.000Z', outcome: 'remembered' as const, selfAssessed: true },
      { courseId: course.id, notionId: notion.id, occurredAt: '2026-03-30T08:00:00.000Z', outcome: 'missed' as const, selfAssessed: true },
    ],
  }, () => new Date('2026-03-30T18:00:00.000Z'));

  const planning = await service('UTC');
  const suggestions = [...planning.courses[0]!.dueSuggestions, ...planning.courses[0]!.upcomingSuggestions];
  assert.equal(suggestions[0]!.result?.outcome, 'remembered');
  assert.equal(suggestions[0]!.result?.occurredOn, '2026-03-30');
  assert.equal(planning.coverage.linkedValidatedAttemptCount, 2);
});

test('excludes notions without a usable real createdAt and rejects unknown time zones', async () => {
  const service = makeRevisionDashboardPlanningService({
    domains: { list: async () => [domain] }, courses: { list: async () => [course] },
    structure: { list: async () => [section] },
    notions: { list: async () => [{ ...notion, createdAt: 'pas-une-date' }] },
  } as never, { listPlanningEvidence: async () => [] }, () => new Date('2026-03-30T00:15:00.000Z'));
  const planning = await service('Europe/Paris');
  assert.equal(planning.courses.length, 0);
  assert.equal(planning.coverage.excludedWithoutValidCreatedAt, 1);
  await assert.rejects(service('Fuseau/Inconnu'), /fuseau horaire/);
});

test('ignores evidence before introduction and excludes future notions', async () => {
  const future = { ...notion, id: 'future', createdAt: '2026-03-31T08:00:00.000Z' };
  const service = makeRevisionDashboardPlanningService({
    domains: { list: async () => [domain] }, courses: { list: async () => [course] },
    structure: { list: async () => [section] }, notions: { list: async () => [notion, future] },
  } as never, {
    listPlanningEvidence: async () => [{
      courseId: course.id, notionId: notion.id, occurredAt: '2026-03-27T08:00:00.000Z', outcome: 'missed' as const, selfAssessed: true,
    }],
  }, () => new Date('2026-03-30T18:00:00.000Z'));

  const planning = await service('UTC');
  assert.equal(planning.coverage.excludedWithoutValidCreatedAt, 1);
  assert.equal(planning.coverage.linkedValidatedAttemptCount, 0);
  assert.equal(planning.courses[0]!.dueSuggestions[0]!.reason.kind, 'new-notion');
});

test('serves the planning through a passive no-store GET endpoint', async () => {
  const expected = { referenceDate: '2026-03-30', courses: [] };
  const handler = makeRevisionDashboardPlanningHandler(async timeZone => ({ ...expected, timeZone }) as never);
  let status = 0, headers: Record<string, unknown> = {}, payload = '';
  const handled = await handler({
    method: 'GET', url: '/api/revision/planning?timeZone=Europe%2FParis',
  } as never, {
    writeHead(code: number, values: Record<string, unknown>) { status = code; headers = values; },
    end(value: Buffer) { payload = value.toString('utf8'); },
  } as never);
  assert.equal(handled, true);
  assert.equal(status, 200);
  assert.equal(headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(payload), { ...expected, timeZone: 'Europe/Paris' });
  await assert.rejects(
    handler({ method: 'GET', url: '/api/revision/planning?timeZone=UTC&extra=1' } as never, {} as never),
    (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'INVALID_PLANNING_QUERY'),
  );
});

test('manual postpone changes only the chosen notion, is revision guarded and yields to newer verified evidence',async()=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {makeRevisionPostponements}=await import('../src/revision-postponements.ts');
  const dir=await mkdtemp(join(tmpdir(),'knowledge-postpone-test-'));
  const timeZone='Europe/Paris';
  const uid=(value:string)=>value.repeat(8)+'-'+value.repeat(4)+'-'+value.repeat(4)+'-'+value.repeat(4)+'-'+value.repeat(12);
  const a={...course,id:uid('a')},b={...course,id:uid('b')},n={...notion,id:uid('c')},other={...notion,id:uid('d')};
  const stores={
    domains:{list:async()=>[domain]},courses:{list:async()=>[a,b]},structure:{list:async()=>[section]},
    notions:{list:async(_d:string,courseId:string)=>courseId===a.id?[n]:[other]},
  } as never;
  const evidence:Array<{courseId:string;notionId:string;occurredAt:string;outcome:'missed';selfAssessed:boolean}>=[];
  const sessions={listPlanningEvidence:async()=>evidence};
  const clock=()=>new Date('2026-03-30T00:15:00.000Z');
  try{
    const service=makeRevisionDashboardPlanningService(stores,sessions,clock,await makeRevisionPostponements(dir));
    const find=async (id:string)=>{
      const row=(await service(timeZone)).courses.find(item=>item.id===id)!;
      return [...row.dueSuggestions,...row.upcomingSuggestions][0]!;
    };
    const before=await find(a.id);
    assert.equal(before.dueOn,'2026-03-29');
    assert.equal(before.postponement?.nextDueOn,'2026-03-31');
    const cmd={courseId:a.id,notionId:n.id,timeZone,...before.postponement!};
    await assert.rejects(service.postpone({...cmd,nextDueOn:'2026-04-04'}),{code:'POSTPONEMENT_CHANGED'});
    await assert.rejects(service.postpone({...cmd,courseId:b.id}),{code:'POSTPONEMENT_NOT_FOUND'});
    const competing=await Promise.allSettled([service.postpone(cmd),service.postpone(cmd)]);
    assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(competing.filter(x=>x.status==='rejected').length,1);
    assert.equal((await find(b.id)).dueOn,before.dueOn);
    const changed=await find(a.id);
    assert.equal(changed.dueOn,'2026-03-31');
    assert.equal(changed.reason.kind,'manual-postponement');
    assert.equal(changed.priority,'normal');
    assert.equal(changed.result,undefined);
    assert.equal(changed.postponement?.nextDueOn,'2026-04-01');
    const reopened=makeRevisionDashboardPlanningService(stores,sessions,clock,await makeRevisionPostponements(dir));
    assert.equal((await reopened(timeZone)).courses.find(row=>row.id===a.id)?.upcomingSuggestions[0]?.dueOn,'2026-03-31');
    evidence.push({courseId:a.id,notionId:n.id,occurredAt:'2026-03-29T10:00:00.000Z',outcome:'missed',selfAssessed:true});
    const refreshed=await find(a.id);
    assert.equal(refreshed.reason.kind,'spaced-after-validated-attempt');
    assert.equal(refreshed.dueOn,'2026-03-30');
  }finally{await rm(dir,{recursive:true,force:true});}
});
