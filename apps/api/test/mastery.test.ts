import assert from 'node:assert/strict';
import test from 'node:test';

import { type AssessmentEntry, chapterValidated, computeNotionMastery, summarize } from '../src/mastery.ts';

let n = 0;
const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const card = (outcome: 'remembered' | 'hesitated' | 'missed', day: number): AssessmentEntry =>
  ({ attemptId: 'a' + ++n, notionId: 'x', format: 'flashcard', outcome, submittedAt: at(day), mode: 'self-reported' });
const steps = (correct: boolean, day: number): AssessmentEntry =>
  ({ attemptId: 'a' + ++n, notionId: 'x', format: 'ordered_steps', outcome: correct ? 'correct' : 'incorrect', submittedAt: at(day), mode: 'recorded-order' });
const simulated = (day: number): AssessmentEntry =>
  ({ attemptId: 'a' + ++n, notionId: 'x', format: 'quiz_single_choice', outcome: 'correct', submittedAt: at(day), mode: 'simulated' });

test('no counted answer: not started, or discovery once read; never a score of zero', () => {
  assert.deepEqual(computeNotionMastery([], false), {
    model: 'mastery-v1', state: 'not-started', score: null, evidenceCount: 0,
    markers: { read: false, understood: false, applied: false }, history: [],
  });
  const read = computeNotionMastery([simulated(1), { ...steps(true, 1), mode: 'written', format: 'practical_case', outcome: 'submitted' }], true);
  assert.equal(read.state, 'discovery');
  assert.equal(read.score, null);
  assert.equal(read.evidenceCount, 0, 'simulated and uncorrected answers never count');
  assert.equal(read.markers.read, true);
});

test('one answer is discovery; recency-weighted score with half weight for self-assessment', () => {
  const one = computeNotionMastery([card('remembered', 1)], false);
  assert.equal(one.state, 'discovery');
  assert.equal(one.score, 100);
  assert.equal(one.markers.understood, true);
  // steps correct (latest, weight 1) + missed card (older, weight 0.5 × 0.85)
  const two = computeNotionMastery([card('missed', 1), steps(true, 2)], false);
  assert.equal(two.score, Math.round(100 * 1 / (1 + 0.5 * 0.85)));
  assert.equal(two.markers.applied, true);
});

test('mastered needs 80, three answers and one system-checked answer', () => {
  const cards = [card('remembered', 1), card('remembered', 2), card('remembered', 3)];
  assert.equal(computeNotionMastery(cards, false).state, 'in-progress');
  const mixed = computeNotionMastery([...cards, steps(true, 4)], false);
  assert.equal(mixed.score, 100);
  assert.equal(mixed.state, 'mastered');
});

test('advanced needs 90, five answers, two formats and seven days', () => {
  const short = [card('remembered', 1), steps(true, 2), card('remembered', 3), steps(true, 4), card('remembered', 5)];
  assert.equal(computeNotionMastery(short, false).state, 'mastered');
  const spread = [card('remembered', 1), steps(true, 3), card('remembered', 5), steps(true, 7), card('remembered', 9)];
  assert.equal(computeNotionMastery(spread, false).state, 'advanced');
});

test('fragile: low score, two recent failures, or a 20-point drop from the best', () => {
  assert.equal(computeNotionMastery([card('missed', 1), card('hesitated', 2)], false).state, 'fragile');
  const failures = computeNotionMastery([steps(true, 1), steps(true, 2), steps(true, 3), steps(false, 4), steps(false, 5)], false);
  assert.equal(failures.state, 'fragile');
  const drop = computeNotionMastery([steps(true, 1), steps(true, 2), steps(true, 3), steps(false, 4)], false);
  assert(drop.score! < 80 && drop.score! >= 50);
  assert.equal(drop.state, 'fragile');
  // Markers stay on once earned.
  assert.equal(drop.markers.applied, true);
});

test('history replays every counted answer, most recent first', () => {
  const result = computeNotionMastery([steps(true, 2), card('remembered', 1), simulated(3)], false);
  assert.deepEqual(result.history.map(point => point.at), [at(2), at(1)]);
  assert.deepEqual(result.history.map(point => point.score), [100, 100]);
  assert.deepEqual(result.history.map(point => point.state), ['in-progress', 'discovery']);
});

test('aggregation counts notions without answers as zero and validates a chapter at 80 %', () => {
  const mastered = computeNotionMastery([card('remembered', 1), card('remembered', 2), steps(true, 3)], false);
  const empty = computeNotionMastery([], false);
  const four = summarize([1, 2, 3, 4].map(i => ({ notionId: String(i), mastery: mastered })));
  assert.deepEqual(four, { score: 100, coverage: 100, notions: 4, mastered: 4, fragile: 0 });
  assert.equal(chapterValidated(four), true);
  const withGap = summarize([...[1, 2, 3, 4].map(i => ({ notionId: String(i), mastery: mastered })), { notionId: '5', mastery: empty }]);
  assert.deepEqual(withGap, { score: 80, coverage: 80, notions: 5, mastered: 4, fragile: 0 });
  assert.equal(chapterValidated(withGap), true);
  const short = summarize([{ notionId: '1', mastery: mastered }, { notionId: '2', mastery: empty }]);
  assert.equal(chapterValidated(short), false);
  assert.deepEqual(summarize([]), { score: null, coverage: null, notions: 0, mastered: 0, fragile: 0 });
});

test('the drop rule ignores a lone first answer and peaks that left the window', () => {
  // A first "remembered" (100, discovery) then hesitations around 60-73: not fragile because of that lone 100.
  const result = computeNotionMastery([card('remembered', 1), card('hesitated', 2), card('hesitated', 3), card('hesitated', 4)], false);
  assert.deepEqual(result.history.map(point => [point.score, point.state]),
    [[60, 'in-progress'], [64, 'in-progress'], [73, 'in-progress'], [100, 'discovery']]);
});
