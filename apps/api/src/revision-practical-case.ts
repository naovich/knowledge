import { isOpenQuestionText, promptWithholdsSupport } from './s3-revision-open-question-transport.ts';

/** Explicitly authored material; the pilot does not invent a scenario or evaluate an answer. */
export type PracticalCaseMaterial = Readonly<{
  context: string;
  instruction: string;
  criteria: readonly string[];
  referenceAnswer: string;
  hint?: string;
}>;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const normalize = (text: string) => text.normalize('NFC').trim();
const criteriaKey = (text: string) => normalize(text).replace(/\s+/gu, ' ').toLocaleLowerCase('fr');

export function readPracticalCaseMaterial(value: unknown): PracticalCaseMaterial | null {
  if (!isRecord(value) || Object.keys(value).some(key => !['context','criteria','instruction','referenceAnswer','hint'].includes(key))
    || !isOpenQuestionText(value.context, 3_000)
    || !isOpenQuestionText(value.instruction, 1_000)
    || !isOpenQuestionText(value.referenceAnswer, 6_000)
    || !Array.isArray(value.criteria) || value.criteria.length < 1 || value.criteria.length > 6) return null;
  if (Object.hasOwn(value, 'hint') && !isOpenQuestionText(value.hint, 500)) return null;
  const hint = typeof value.hint === 'string' ? normalize(value.hint) : undefined;
  const criteria: string[] = [];
  for (const criterion of value.criteria) {
    if (!isOpenQuestionText(criterion, 300)) return null;
    criteria.push(normalize(criterion));
  }
  if (new Set(criteria.map(criteriaKey)).size !== criteria.length) return null;
  const material = {
    context: normalize(value.context),
    instruction: normalize(value.instruction),
    criteria,
    referenceAnswer: normalize(value.referenceAnswer),
    ...(hint ? { hint } : {}),
  };
  if (!promptWithholdsSupport([material.context, material.instruction, ...criteria, hint ?? ''].join('\n'), material.referenceAnswer))
    return null;
  return material;
}

export function practicalCasePrompt(material: PracticalCaseMaterial) {
  // The reference answer is deliberately excluded from the pre-submission DTO.
  return { context: material.context, instruction: material.instruction, criteria: [...material.criteria], ...(material.hint ? { hint: material.hint } : {}) };
}
