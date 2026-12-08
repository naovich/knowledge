const forbiddenControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
function isCorrectionText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum &&
    value.isWellFormed() && !forbiddenControls.test(value);
}

export const visualFeedbackRoute = '/internal/revision/visual-feedback';
export const visualFeedbackPermissionHeader = 'x-knowledge-s3-authorize-visual-feedback';
export const visualFeedbackRequestBytes = 80 * 1024;
export const visualFeedbackResponseBytes = 96 * 1024;

/** Pedagogical text-only handoff. No image, owner identity, score or storage fields. */
export type VisualCorrectionInput = Readonly<{
  schemaVersion: 1;
  exerciseId: string;
  verifiedTranscription: string;
  criteria: ReadonlyArray<Readonly<{ id: string; description: string }>>;
}>;

type Finding = Readonly<{
  criterionId: string;
  verdict: 'met' | 'needs_work' | 'missing';
  answerExcerpt: string | null;
  explanation: string;
}>;

export type VisualCorrectionResult = Readonly<{
  schemaVersion: 1;
  exerciseId: string;
  status: 'feedback';
  findings: ReadonlyArray<Finding>;
  nextStep: string;
}> | Readonly<{
  schemaVersion: 1;
  exerciseId: string;
  status: 'uncertain';
  clarification: string;
}>;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const criterionId = /^[a-z0-9][a-z0-9_-]{0,47}$/u;
function shape(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function isVisualCorrectionInput(value: unknown): value is VisualCorrectionInput {
  if (!shape(value, ['schemaVersion', 'exerciseId', 'verifiedTranscription', 'criteria']) || value.schemaVersion !== 1 ||
      typeof value.exerciseId !== 'string' || !uuid.test(value.exerciseId) ||
      !isCorrectionText(value.verifiedTranscription, 8_000) ||
      !Array.isArray(value.criteria) || value.criteria.length < 1 || value.criteria.length > 12) return false;
  const ids = new Set<string>();
  for (const criterion of value.criteria) {
    if (!shape(criterion, ['id', 'description']) || typeof criterion.id !== 'string' || !criterionId.test(criterion.id) ||
        ids.has(criterion.id) || !isCorrectionText(criterion.description, 600)) return false;
    ids.add(criterion.id);
  }
  return true;
}

/** Never treats an ambiguous result as an assessment, nor accepts invented quotations. */
export function parseVisualCorrectionResult(value: unknown, input: VisualCorrectionInput): VisualCorrectionResult | null {
  if (!isVisualCorrectionInput(input) || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.schemaVersion !== 1 || candidate.exerciseId !== input.exerciseId) return null;
  if (candidate.status === 'uncertain') {
    if (!shape(candidate, ['schemaVersion', 'exerciseId', 'status', 'clarification']) ||
        !isCorrectionText(candidate.clarification, 1_000)) return null;
    return { schemaVersion: 1, exerciseId: input.exerciseId, status: 'uncertain', clarification: candidate.clarification };
  }
  if (!shape(candidate, ['schemaVersion', 'exerciseId', 'status', 'findings', 'nextStep']) || candidate.status !== 'feedback' ||
      !isCorrectionText(candidate.nextStep, 1_000) || !Array.isArray(candidate.findings) ||
      candidate.findings.length !== input.criteria.length) return null;

  const findings = new Map<string, Finding>();
  const expected = new Set(input.criteria.map(criterion => criterion.id));
  for (const finding of candidate.findings) {
    if (!shape(finding, ['criterionId', 'verdict', 'answerExcerpt', 'explanation']) || typeof finding.criterionId !== 'string' ||
        !expected.has(finding.criterionId) || findings.has(finding.criterionId) ||
        !isCorrectionText(finding.explanation, 1_000)) return null;
    const { criterionId: id, verdict, answerExcerpt, explanation } = finding;
    if (verdict === 'missing') {
      if (answerExcerpt !== null) return null;
      findings.set(id, { criterionId: id, verdict, answerExcerpt: null, explanation });
    } else {
      if ((verdict !== 'met' && verdict !== 'needs_work') || !isCorrectionText(answerExcerpt, 600) ||
          !input.verifiedTranscription.includes(answerExcerpt)) return null;
      findings.set(id, { criterionId: id, verdict, answerExcerpt, explanation });
    }
  }
  return {
    schemaVersion: 1, exerciseId: input.exerciseId, status: 'feedback',
    findings: input.criteria.map(criterion => findings.get(criterion.id)!), nextStep: candidate.nextStep,
  };
}
