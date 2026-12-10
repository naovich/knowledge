import { randomInt, randomUUID } from 'node:crypto';
import type { RevisionQuizSourceV1 } from './revision-quiz.ts';

type Reference = Readonly<{ sourceId: string; blockId: string }>;
type Target = Readonly<{ notionId: string; label: string }>;

type Prompt = Readonly<{
  kind: 'revision_true_false_prompt';
  questionId: string;
  target: Target;
  assertion: string;
  passage: Reference;
}>;

export type PreparedTrueFalseQuestion = Readonly<{
  prompt: Prompt;
  expected: boolean;
  primaryQuote: string;
  quotedFrom: Reference;
  /** Present only on a statement written by the real model, with its model-written explanation. */
  generation?: 'model';
  explanation?: string;
}>;
type PreparedQuestion = PreparedTrueFalseQuestion;
/** Real true/false generator injected into S3 (see revision-true-false-model.ts). */
export type TrueFalseModel = (target: Target, support: readonly RevisionQuizSourceV1[], signal: AbortSignal) => Promise<PreparedTrueFalseQuestion | null>;

/** Bounds of a model-written statement and explanation. */
export const trueFalseLimits = { assertion: 400, explanation: 1_000 } as const;

export const excerpt = (text: string): string => {
  const beginning = text.trimStart();
  const chars = Array.from(beginning.slice(0, 481));
  if (chars.length > 240) return chars.slice(0, 240).join('').trimEnd();
  return beginning.trimEnd();
};

/** Simulated quote verification, never an assertion generated about the course material. */
export function prepareMockTrueFalse(
  target: Target,
  /** Support must already be validated and selected for the target notion. */
  support: readonly RevisionQuizSourceV1[],
  variant: 'matching' | 'different' = randomInt(2) === 0 ? 'matching' : 'different',
): PreparedQuestion | null {
  const passages = support.flatMap(source => source.blocks.map(block => ({
    sourceId: source.sourceId, blockId: block.blockId, quote: excerpt(block.text),
  }))).filter(passage => passage.quote.length >= 24);

  const first = passages[0];
  if (!first) return null;
  const other = passages.find(passage =>
    (passage.sourceId !== first.sourceId || passage.blockId !== first.blockId) &&
    passage.quote !== first.quote && !first.quote.startsWith(passage.quote) &&
    !passage.quote.startsWith(first.quote));
  if (!other) return null; // No one-sided, guessable exercise for thin support.
  const quoted = variant === 'matching' ? first : other;
  const passage = { sourceId: first.sourceId, blockId: first.blockId };
  return {
    prompt: {
      kind: 'revision_true_false_prompt',
      questionId: randomUUID(),
      target: { notionId: target.notionId, label: target.label },
      assertion: `Ce passage commence par : « ${quoted.quote} ».`,
      passage,
    },
    expected: quoted === first,
    primaryQuote: first.quote,
    quotedFrom: { sourceId: quoted.sourceId, blockId: quoted.blockId },
  };
}

/** A mock checks the choice only, never the quality of the learner’s justification. */
export function correctMockTrueFalse(
  prepared: PreparedQuestion,
  answer: Readonly<{ choice: boolean | null; justification: string }>,
) {
  const justification = answer.justification.trim();
  if (answer.choice === null || !justification || justification.length > 4_000) {
    return { kind: 'unanswered' } as const;
  }
  return {
    kind: 'revision_true_false_feedback',
    questionId: prepared.prompt.questionId,
    expected: prepared.expected,
    correct: answer.choice === prepared.expected,
    explanation: prepared.generation === 'model' && prepared.explanation ? prepared.explanation : prepared.expected
      ? 'La citation correspond au début du passage ciblé.'
      : 'La citation provient d’un autre passage. Le début du passage ciblé est donné ci-dessous.',
    primaryQuote: prepared.primaryQuote,
    reference: prepared.prompt.passage,
    quotedFrom: prepared.quotedFrom,
    improvementHint: prepared.generation === 'model'
      ? 'Relis le passage ci-dessous et repère la phrase qui confirme ou contredit l’affirmation.'
      : 'Compare les premiers mots au document et relève l’indice qui justifie ton choix.',
    justificationAssessed: false,
    establishesMastery: false,
  } as const;
}
