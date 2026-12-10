/**
 * Mastery model v1 (E10), validated by the product owner on 2026-12-10.
 *
 * Only real learner answers count. Simulated exercises (local S3 mock) and
 * uncorrected written answers are excluded. A self-assessed flashcard weighs
 * half of a system-checked answer. The score is a recency-weighted average of
 * the last 10 counted answers; states and markers follow fixed thresholds.
 */
export type AssessmentFormat = 'flashcard' | 'ordered_steps' | 'quiz_single_choice' | 'open_question' | 'practical_case' | 'true_false';
export type AssessmentMode = 'self-reported' | 'recorded-order' | 'simulated' | 'written';
export type AssessmentEntry = {
  attemptId: string;
  notionId: string;
  format: AssessmentFormat;
  outcome: string;
  submittedAt: string;
  mode: AssessmentMode;
};
export type MasteryState = 'not-started' | 'discovery' | 'fragile' | 'in-progress' | 'mastered' | 'advanced';
export type MasteryPoint = { at: string; score: number; state: MasteryState };
export type NotionMastery = {
  model: 'mastery-v1';
  state: MasteryState;
  /** 0–100, or null while no answer counts. */
  score: number | null;
  /** Answers that count toward the score (all time). */
  evidenceCount: number;
  markers: { read: boolean; understood: boolean; applied: boolean };
  /** Most recent first, at most 20 points. */
  history: MasteryPoint[];
};

export const masteryRules = {
  window: 10, decay: 0.85, selfAssessedWeight: 0.5,
  fragileBelow: 50, fragileDrop: 20, masteredFrom: 80, advancedFrom: 90,
  chapterShare: 0.8, chapterAverage: 80,
} as const;

type Counted = { at: number; iso: string; format: AssessmentFormat; weight: number; value: number; selfAssessed: boolean };

const flashcardValue: Record<string, number> = { remembered: 1, hesitated: 0.5, missed: 0 };

/** Turns a recorded attempt into a counted answer, or null when it must not count. */
function count(entry: AssessmentEntry): Counted | null {
  const at = Date.parse(entry.submittedAt);
  if (!Number.isFinite(at) || entry.mode === 'simulated') return null;
  if (entry.format === 'flashcard' && entry.mode === 'self-reported') {
    const value = flashcardValue[entry.outcome];
    return value === undefined ? null
      : { at, iso: entry.submittedAt, format: entry.format, weight: masteryRules.selfAssessedWeight, value, selfAssessed: true };
  }
  if (entry.format === 'ordered_steps' && entry.mode === 'recorded-order' && (entry.outcome === 'correct' || entry.outcome === 'incorrect'))
    return { at, iso: entry.submittedAt, format: entry.format, weight: 1, value: entry.outcome === 'correct' ? 1 : 0, selfAssessed: false };
  // Written answers count only once corrected; no correction exists yet.
  return null;
}

const day = 86_400_000;

function evaluate(chronological: readonly Counted[], best: number): { score: number; state: MasteryState } {
  const window = chronological.slice(-masteryRules.window).reverse();
  let weighted = 0, total = 0;
  window.forEach((answer, rank) => {
    const factor = answer.weight * masteryRules.decay ** rank;
    weighted += factor * answer.value;
    total += factor;
  });
  const score = Math.round(100 * weighted / total);
  if (window.length < 2) return { score, state: 'discovery' };
  const failures = window.slice(0, 3).filter(answer => answer.value === 0).length;
  if (score < masteryRules.fragileBelow || failures >= 2 || best - score >= masteryRules.fragileDrop) return { score, state: 'fragile' };
  const formats = new Set(window.map(answer => answer.format)).size;
  const span = window[0]!.at - window[window.length - 1]!.at;
  if (score >= masteryRules.advancedFrom && window.length >= 5 && formats >= 2 && span >= 7 * day) return { score, state: 'advanced' };
  if (score >= masteryRules.masteredFrom && window.length >= 3 && window.some(answer => !answer.selfAssessed)) return { score, state: 'mastered' };
  return { score, state: 'in-progress' };
}

export function computeNotionMastery(entries: readonly AssessmentEntry[], read: boolean): NotionMastery {
  const counted = entries.flatMap(entry => { const row = count(entry); return row ? [row] : []; })
    .sort((a, b) => a.at - b.at);
  const timeline: MasteryPoint[] = [];
  for (let i = 0; i < counted.length; i++) {
    // The drop is measured from the best established score among the answers still in the window,
    // so neither a single first answer nor an old peak keeps a notion fragile for good.
    const best = Math.max(0, ...timeline.slice(Math.max(0, i - masteryRules.window + 1))
      .filter(point => point.state !== 'discovery').map(point => point.score));
    const point = evaluate(counted.slice(0, i + 1), best);
    timeline.push({ at: counted[i]!.iso, ...point });
  }
  const last = timeline.at(-1);
  const understood = counted.some(answer => answer.value === 1);
  const applied = counted.some(answer => answer.format === 'ordered_steps' && answer.value === 1);
  return {
    model: 'mastery-v1',
    state: last?.state ?? (read ? 'discovery' : 'not-started'),
    score: last?.score ?? null,
    evidenceCount: counted.length,
    markers: { read, understood, applied },
    history: timeline.slice(-20).reverse(),
  };
}

export type FragilityReason = 'low-score' | 'drop' | 'recent-failures';

/**
 * Why a fragile notion is fragile, read from its own history (most recent first): a score under 50, a drop of 20 points
 * or more from the best established score still in the window, or otherwise two failures among the last three answers.
 */
export function fragilityReason(mastery: NotionMastery): FragilityReason | null {
  if (mastery.state !== 'fragile' || mastery.score === null) return null;
  if (mastery.score < masteryRules.fragileBelow) return 'low-score';
  const best = Math.max(0, ...mastery.history.slice(1, masteryRules.window)
    .filter(point => point.state !== 'discovery').map(point => point.score));
  return best - mastery.score >= masteryRules.fragileDrop ? 'drop' : 'recent-failures';
}

export type NotionProgress = { notionId: string; mastery: NotionMastery };
export type ProgressSummary = {
  /** Mean of notion scores, a notion without counted answers counting as 0. Null when there is no notion. */
  score: number | null;
  /** Share (0–100) of notions with at least one counted answer. */
  coverage: number | null;
  notions: number;
  mastered: number;
  fragile: number;
};

export function summarize(rows: readonly NotionProgress[]): ProgressSummary {
  if (!rows.length) return { score: null, coverage: null, notions: 0, mastered: 0, fragile: 0 };
  const sum = rows.reduce((total, row) => total + (row.mastery.score ?? 0), 0);
  return {
    score: Math.round(sum / rows.length),
    coverage: Math.round(100 * rows.filter(row => row.mastery.evidenceCount > 0).length / rows.length),
    notions: rows.length,
    mastered: rows.filter(row => row.mastery.state === 'mastered' || row.mastery.state === 'advanced').length,
    fragile: rows.filter(row => row.mastery.state === 'fragile').length,
  };
}

/** A chapter is validated when at least 80 % of its notions are mastered and its mean reaches 80. */
export function chapterValidated(summary: ProgressSummary): boolean {
  return summary.notions > 0 && summary.score !== null && summary.score >= masteryRules.chapterAverage &&
    summary.mastered >= masteryRules.chapterShare * summary.notions;
}
