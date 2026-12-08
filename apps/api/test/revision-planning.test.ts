import assert from 'node:assert/strict';
import test from 'node:test';

import {
  generateRevisionPlanning,
  deriveRecallSignal,
  type RevisionPlanningActivity,
  type RevisionPlanningNotion,
} from '../src/revision-planning.ts';

const clock = { today: '2026-01-31', now: '2026-01-31T09:30:00.000Z' } as const;

function notion(
  id: string,
  activities: readonly RevisionPlanningActivity[] = [],
  overrides: Partial<RevisionPlanningNotion> = {},
): RevisionPlanningNotion {
  return { id, title: `Notion ${id}`, introducedOn: '2026-01-31', activities, ...overrides };
}

test('exposes due and upcoming suggestions with an explanation and a passive next action', () => {
  const plan = generateRevisionPlanning({ notions: [
    notion('new'),
    notion('reminder', [], { reminderNeed: { dueOn: '2026-02-01', reason: 'Rappel demandé avant le prochain chapitre.' } }),
  ] }, clock);

  assert.equal(plan.referenceDate, clock.today);
  assert.equal(plan.generatedAt, clock.now);
  assert.equal(plan.userInitiatedReview, undefined);
  assert.deepEqual(plan.dueSuggestions, [{
    kind: 'revision-suggestion', notion: { id: 'new', title: 'Notion new' }, timing: 'due', priority: 'high',
    dueOn: '2026-01-31', reason: { kind: 'new-notion', label: 'Première révision de cette nouvelle notion.' },
    nextAction: { kind: 'open-review', label: 'Ouvrir la révision' },
  }]);
  assert.equal(plan.upcomingSuggestions[0]?.dueOn, '2026-02-01');
  assert.equal(plan.upcomingSuggestions[0]?.reason.kind, 'reminder-needed');
  assert.equal(plan.upcomingSuggestions[0]?.priority, 'normal');
  assert.equal('question' in plan.upcomingSuggestions[0]!, false);
  assert.equal('exercise' in plan.upcomingSuggestions[0]!, false);
});

test('returns an explicit empty planning state when there is nothing to review', () => {
  assert.deepEqual(generateRevisionPlanning({ notions: [] }, clock), {
    referenceDate: clock.today,
    generatedAt: clock.now,
    dueSuggestions: [],
    upcomingSuggestions: [],
  });
});

test('keeps an explicit user-initiated review distinct without starting a question', () => {
  const plan = generateRevisionPlanning({
    notions: [notion('a'), notion('b')],
    userInitiatedReview: { requestedOn: '2026-01-31', notionIds: ['b'] },
  }, clock);

  assert.deepEqual(plan.userInitiatedReview, {
    kind: 'user-initiated-review', requestedOn: '2026-01-31',
    notions: [{ id: 'b', title: 'Notion b' }],
    nextAction: { kind: 'prepare-review', label: 'Préparer la révision' },
  });
  assert.equal('question' in plan.userInitiatedReview!, false);
  assert.equal(plan.dueSuggestions.length, 2);
});

test('spaces only after validated attempts and reports the latest validated result', () => {
  const plan = generateRevisionPlanning({ notions: [
    notion('remembered', [
      { kind: 'validated-attempt', occurredOn: '2026-01-27', outcome: 'remembered' },
      { kind: 'card-revealed', occurredOn: '2026-01-28' },
      { kind: 'session-completed', occurredOn: '2026-01-28' },
      { kind: 'session-paused', occurredOn: '2026-01-29' },
      { kind: 'validated-attempt', occurredOn: '2026-01-30', outcome: 'remembered' },
    ], { introducedOn: '2026-01-01' }),
    notion('missed', [{ kind: 'validated-attempt', occurredOn: '2026-01-31', outcome: 'missed' }], {
      introducedOn: '2026-01-01',
    }),
  ] }, clock);

  const remembered = plan.upcomingSuggestions.find(item => item.notion.id === 'remembered')!;
  assert.equal(remembered.dueOn, '2026-02-02');
  assert.deepEqual(remembered.result, {
    kind: 'validated-attempt-result', occurredOn: '2026-01-30', outcome: 'remembered',
  });
  assert.equal(remembered.reason.kind, 'spaced-after-validated-attempt');
  assert.equal(plan.upcomingSuggestions.find(item => item.notion.id === 'missed')?.dueOn, '2026-02-01');
  assert.equal('mastery' in remembered, false);
  assert.equal('score' in remembered, false);
});

test('does not turn completion, card reveal, or pause into a result or mastery evidence', () => {
  const plan = generateRevisionPlanning({ notions: [notion('passive', [
    { kind: 'card-revealed', occurredOn: '2026-01-31' },
    { kind: 'session-paused', occurredOn: '2026-01-31' },
    { kind: 'session-completed', occurredOn: '2026-01-31' },
  ])] }, clock);

  const suggestion = plan.dueSuggestions[0]!;
  assert.equal(suggestion.reason.kind, 'new-notion');
  assert.equal(suggestion.result, undefined);
  assert.equal(suggestion.dueOn, '2026-01-31');
});

test('uses civil-date arithmetic across leap day and year boundaries', () => {
  const leap = generateRevisionPlanning({ notions: [notion('leap', [
    { kind: 'validated-attempt', occurredOn: '2028-02-28', outcome: 'missed' },
  ], { introducedOn: '2028-02-01' })] }, { today: '2028-02-28', now: '2028-02-28T23:00:00Z' });
  assert.equal(leap.upcomingSuggestions[0]?.dueOn, '2028-02-29');

  const year = generateRevisionPlanning({ notions: [notion('year', [
    { kind: 'validated-attempt', occurredOn: '2026-12-31', outcome: 'remembered' },
  ], { introducedOn: '2026-12-01' })] }, { today: '2026-12-31', now: '2026-12-31T23:59:59Z' });
  assert.equal(year.upcomingSuggestions[0]?.dueOn, '2027-01-01');
});

test('rejects invalid civil dates, chronology, future evidence, duplicates, and unknown requested notions', () => {
  assert.throws(() => generateRevisionPlanning({ notions: [
    notion('bad-date', [], { introducedOn: '2026-02-29' }),
  ] }, clock), /date civile valide/);
  assert.throws(() => generateRevisionPlanning({ notions: [notion('a'), notion('a')] }, clock), /dupliquée/);
  assert.throws(() => generateRevisionPlanning({ notions: [notion('order', [
    { kind: 'session-paused', occurredOn: '2026-01-30' },
    { kind: 'card-revealed', occurredOn: '2026-01-29' },
  ], { introducedOn: '2026-01-01' })] }, clock), /chronologiques/);
  assert.throws(() => generateRevisionPlanning({ notions: [notion('future', [
    { kind: 'validated-attempt', occurredOn: '2026-02-01', outcome: 'remembered' },
  ])] }, clock), /ne peut pas être future/);
  assert.throws(() => generateRevisionPlanning({ notions: [notion('before', [
    { kind: 'session-completed', occurredOn: '2026-01-30' },
  ])] }, clock), /précéder son introduction/);
  assert.throws(() => generateRevisionPlanning({
    notions: [notion('known')], userInitiatedReview: { requestedOn: '2026-01-31', notionIds: ['unknown'] },
  }, clock), /notion inconnue/);
  assert.throws(() => generateRevisionPlanning({ notions: [] }, {
    today: '2026-01-31', now: '31 janvier 2026',
  }), /instant UTC ISO 8601/);
});

test('rejects invalid UTC instants without normalizing the civil date or clock time', () => {
  for (const now of ['2026-02-29T00:00:00Z', '2026-12-07T24:00:00Z', '0000-12-07T00:00:00Z']) {
    assert.throws(() => generateRevisionPlanning({ notions: [] }, { today: '2026-12-07', now }), RangeError);
  }
  assert.doesNotThrow(() => generateRevisionPlanning({ notions: [] }, {
    today: '2026-12-07', now: '2026-12-06T23:10:00.123Z',
  }));
});

test('a hesitant answer schedules next day and breaks the confident recall streak', () => {
  const events: RevisionPlanningActivity[]=[
    {kind:'validated-attempt',occurredOn:'2026-01-27',outcome:'remembered'},
    {kind:'validated-attempt',occurredOn:'2026-01-28',outcome:'remembered'},
    {kind:'validated-attempt',occurredOn:'2026-01-30',outcome:'hesitated'},
  ];
  const userNotion=notion('hesitation',events,{introducedOn:'2026-01-01'});
  const suggestion=generateRevisionPlanning({notions:[userNotion]},clock).dueSuggestions[0]!;
  assert.equal(suggestion.dueOn,'2026-01-31');
  assert.equal(suggestion.result?.outcome,'hesitated');
  assert.match(suggestion.reason.label,/hésitation/);
  const next=generateRevisionPlanning({notions:[{...userNotion,activities:[...events,
    {kind:'validated-attempt',occurredOn:'2026-01-31',outcome:'remembered'}]}]},clock).upcomingSuggestions[0]!;
  assert.equal(next.dueOn,'2026-02-01');
});

test('signals only a changed latest self-assessment after successful recall, without changing its due date',()=>{
  const remembered={kind:'validated-attempt',occurredOn:'2026-01-29',outcome:'remembered'} as const;
  const missed={kind:'validated-attempt',occurredOn:'2026-01-31',outcome:'missed'} as const;
  const hesitation={...missed,outcome:'hesitated'} as const;
  const ignored={kind:'card-revealed',occurredOn:'2026-01-30'} as const;
  assert.equal(deriveRecallSignal([missed]),undefined);
  assert.equal(deriveRecallSignal([remembered,ignored]),undefined);
  assert.equal(deriveRecallSignal([remembered,missed,missed]),undefined);
  assert.equal(deriveRecallSignal([remembered,hesitation])?.kind,'fragile-recall');
  assert.equal(deriveRecallSignal([{...remembered,occurredOn:missed.occurredOn},missed])?.sameDay,true);
  const plan=generateRevisionPlanning({notions:[notion('signal',[remembered,ignored,missed],{introducedOn:'2026-01-01'})]},clock);
  const item=plan.upcomingSuggestions[0]!;
  assert.equal(item.dueOn,'2026-02-01');
  assert.equal(item.recallSignal?.kind,'recall-loss');
  assert.equal(item.recallSignal?.previousOccurredOn,'2026-01-29');
  assert.equal(item.recallSignal?.latestOccurredOn,'2026-01-31');
  assert.equal('mastery' in item,false);
});

test('same-day repeats do not extend recall spacing or override a short-interval weak result elsewhere',()=>{
  const recalled={kind:'validated-attempt',occurredOn:'2026-01-31',outcome:'remembered'} as const;
  const outcomes=generateRevisionPlanning({notions:[
    notion('a-confident',[recalled,recalled,recalled],{introducedOn:'2026-01-01'}),
    notion('b-hesitant',[{...recalled,outcome:'hesitated'}],{introducedOn:'2026-01-01'}),
    notion('c-missed',[{...recalled,outcome:'missed'}],{introducedOn:'2026-01-01'}),
  ]},clock).upcomingSuggestions;
  assert.deepEqual(outcomes.map(({notion,dueOn,priority})=>[notion.id,dueOn,priority]),[
    ['c-missed','2026-02-01','high'],['b-hesitant','2026-02-01','high'],['a-confident','2026-02-01','normal'],
  ]);
  const next=generateRevisionPlanning({notions:[notion('another-day',[
    {...recalled,occurredOn:'2026-01-28'},{...recalled,occurredOn:'2026-01-28'},recalled,recalled,
  ],{introducedOn:'2026-01-01'})]},clock).upcomingSuggestions[0]!;
  assert.equal(next.dueOn,'2026-02-03');
});
