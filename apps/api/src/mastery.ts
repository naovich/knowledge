/**
 * Mastery model v1 (E10), validated by the product owner on 2026-12-10.
 *
 * Only real learner answers count. Simulated exercises (local S3 mock) and
 * uncorrected written answers are excluded. A self-assessed flashcard weighs
 * half of a system-checked answer. Since 24 Dec 2026 an answer checked by the AI
 * (its own QCM and true/false, or its correction of a written answer) counts too,
 * with a reduced weight because the AI can be wrong. The score is a recency-weighted average of
 * the last 10 counted answers; states and markers follow fixed thresholds.
 */
export type AssessmentFormat = 'flashcard' | 'ordered_steps' | 'quiz_single_choice' | 'open_question' | 'practical_case' | 'true_false';
export type AssessmentMode = 'self-reported' | 'recorded-order' | 'simulated' | 'written' | 'ai-checked' | 'ai-corrected';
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
  window: 10, decay: 0.85, selfAssessedWeight: 0.5, aiCheckedWeight: 0.75, aiCorrectedWeight: 0.6,
  fragileBelow: 50, fragileDrop: 20, masteredFrom: 80, advancedFrom: 90,
  chapterShare: 0.8, chapterAverage: 80,
} as const;

type Counted = { at: number; iso: string; format: AssessmentFormat; weight: number; value: number; selfAssessed: boolean };

const correctedValue: Record<string, number> = { complete: 1, partial: 0.5, incorrect: 0 };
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
  if (entry.mode === 'ai-checked' && (entry.outcome === 'correct' || entry.outcome === 'incorrect'))
    return { at, iso: entry.submittedAt, format: entry.format, weight: masteryRules.aiCheckedWeight, value: entry.outcome === 'correct' ? 1 : 0, selfAssessed: false };
  if (entry.mode === 'ai-corrected' && correctedValue[entry.outcome] !== undefined)
    return { at, iso: entry.submittedAt, format: entry.format, weight: masteryRules.aiCorrectedWeight, value: correctedValue[entry.outcome]!, selfAssessed: false };
  // Written answers count only once corrected.
  return null;
}

const day = 86_400_000;

function evaluate(chronological: readonly Counted[], best: number): { score: number; state: MasteryState; fragility: FragilityReason[] } {
  const window = chronological.slice(-masteryRules.window).reverse();
  let weighted = 0, total = 0;
  window.forEach((answer, rank) => {
    const factor = answer.weight * masteryRules.decay ** rank;
    weighted += factor * answer.value;
    total += factor;
  });
  const score = Math.round(100 * weighted / total);
  if (window.length < 2) return { score, state: 'discovery', fragility: [] };
  const failures = window.slice(0, 3).filter(answer => answer.value === 0).length;
  const fragility: FragilityReason[] = [
    ...(score < masteryRules.fragileBelow ? ['low-score' as const] : []),
    ...(best - score >= masteryRules.fragileDrop ? ['drop' as const] : []),
    ...(failures >= 2 ? ['recent-failures' as const] : []),
  ];
  if (fragility.length) return { score, state: 'fragile', fragility };
  const formats = new Set(window.map(answer => answer.format)).size;
  const span = window[0]!.at - window[window.length - 1]!.at;
  if (score >= masteryRules.advancedFrom && window.length >= 5 && formats >= 2 && span >= 7 * day) return { score, state: 'advanced', fragility: [] };
  if (score >= masteryRules.masteredFrom && window.length >= 3 && window.some(answer => !answer.selfAssessed)) return { score, state: 'mastered', fragility: [] };
  return { score, state: 'in-progress', fragility: [] };
}

export function computeNotionMastery(entries: readonly AssessmentEntry[], read: boolean): NotionMastery {
  return assessNotion(entries, read).mastery;
}

/** Mastery and, for a fragile notion, the rules that made it fragile (all of them, in a fixed order). */
export function assessNotion(entries: readonly AssessmentEntry[], read: boolean): { mastery: NotionMastery; fragility: FragilityReason[] } {
  const counted = entries.flatMap(entry => { const row = count(entry); return row ? [row] : []; })
    .sort((a, b) => a.at - b.at);
  const timeline: MasteryPoint[] = [];
  let fragility: FragilityReason[] = [];
  for (let i = 0; i < counted.length; i++) {
    // The drop is measured from the best established score among the answers still in the window,
    // so neither a single first answer nor an old peak keeps a notion fragile for good.
    const best = Math.max(0, ...timeline.slice(Math.max(0, i - masteryRules.window + 1))
      .filter(point => point.state !== 'discovery').map(point => point.score));
    const { fragility: reasons, ...point } = evaluate(counted.slice(0, i + 1), best);
    timeline.push({ at: counted[i]!.iso, ...point });
    fragility = reasons;
  }
  const last = timeline.at(-1);
  const understood = counted.some(answer => answer.value === 1);
  const applied = counted.some(answer => (answer.format === 'ordered_steps' || answer.format === 'practical_case') && answer.value === 1);
  return { fragility, mastery: {
    model: 'mastery-v1',
    state: last?.state ?? (read ? 'discovery' : 'not-started'),
    score: last?.score ?? null,
    evidenceCount: counted.length,
    markers: { read, understood, applied },
    history: timeline.slice(-20).reverse(),
  } };
}

export type FragilityReason = 'low-score' | 'drop' | 'recent-failures';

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
