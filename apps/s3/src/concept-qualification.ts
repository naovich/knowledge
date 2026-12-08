export const QUALIFY_CONCEPTS_ENDPOINT = '/concepts/qualify' as const;
export const CONCEPT_QUALIFICATION_CONTRACT = 'concept_qualification.v1' as const;

export const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const MAX_CANDIDATES = 50;
export const MAX_EXISTING_NOTIONS = 200;
export const MAX_INPUT_BLOCK_IDS = 32;
export const MAX_OUTPUT_BLOCK_IDS = 8;
export const MAX_ALTERNATIVES = 5;
export const MAX_ALIASES = 10;
export const MAX_TITLE_LEN = 160;
export const MAX_DESCRIPTION_LEN = 600;

export type NoveltyStatus =
  | 'already_present'
  | 'close_to_existing'
  | 'new_to_course'
  | 'unqualified';

export type QualifiableCandidateInput = {
  readonly title: string;
  readonly description?: string;
  readonly blockIds: readonly string[];
};

export type ExistingCourseNotion = {
  readonly notionId: string;
  readonly courseId: string;
  readonly title: string;
  readonly aliases?: readonly string[];
};

export type ConceptQualificationRequestV1 = {
  readonly sourceId: string;
  readonly courseId: string;
  readonly candidates: readonly QualifiableCandidateInput[];
  readonly existingNotions: readonly ExistingCourseNotion[];
};

export type RelatedExistingNotion = {
  readonly notionId: string;
  readonly title: string;
  readonly matchKind: 'exact_folded' | 'token_overlap';
  readonly overlapScore: number;
  readonly matchedTokens: readonly string[];
};

export type QualifiedConcept = {
  readonly title: string;
  readonly description: string;
  readonly noveltyStatus: NoveltyStatus;
  readonly closestNotions: readonly RelatedExistingNotion[];
  readonly blockIds: readonly string[];
};

export type ConceptQualificationResponseV1 = {
  readonly contract: typeof CONCEPT_QUALIFICATION_CONTRACT;
  readonly executionMode: 'mock';
  readonly status: 'ready' | 'empty';
  readonly sourceId: string;
  readonly courseId: string;
  readonly notions: readonly QualifiedConcept[];
  readonly warnings: readonly string[];
};

export type ValidationIssue = {
  readonly path: string;
  readonly code: string;
  readonly message: string;
};

export class ConceptQualificationValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[]) {
    super('The request does not satisfy the concept_qualification.v1 contract.');
    this.name = 'ConceptQualificationValidationError';
    this.issues = issues;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const assertValidId = (
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): string => {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    issues.push({ path, code: 'INVALID_ID', message: 'Expected 1..64 safe ID characters.' });
    return '';
  }
  return value;
};

const assertBoundedText = (
  value: unknown,
  path: string,
  maxLen: number,
  required: boolean,
  issues: ValidationIssue[],
): string | undefined => {
  if (value === undefined) {
    if (required) issues.push({ path, code: 'REQUIRED', message: 'Field is required.' });
    return undefined;
  }
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string.' });
    return undefined;
  }
  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    issues.push({ path, code: 'EMPTY_TEXT', message: 'Text must not be blank.' });
  }
  if (trimmed.length > maxLen) {
    issues.push({ path, code: 'MAX_LENGTH_EXCEEDED', message: `Max ${maxLen} characters.` });
  }
  return trimmed;
};

export function parseConceptQualificationRequestV1(
  body: unknown,
  modeHeader?: unknown,
): ConceptQualificationRequestV1 {
  const issues: ValidationIssue[] = [];

  if (modeHeader !== undefined && modeHeader !== 'mock') {
    issues.push({
      path: '$.headers.x-s3-mode',
      code: 'MOCK_ONLY_ENDPOINT',
      message: 'This S3 enrichment slice only supports mock mode.',
    });
  }

  if (!isRecord(body)) {
    throw new ConceptQualificationValidationError([
      ...issues,
      { path: '$', code: 'INVALID_BODY', message: 'Request body must be a JSON object.' },
    ]);
  }

  const sourceId = assertValidId(body.sourceId, '$.sourceId', issues);
  const courseId = assertValidId(body.courseId, '$.courseId', issues);

  const candidates: QualifiableCandidateInput[] = [];
  if (!Array.isArray(body.candidates)) {
    issues.push({ path: '$.candidates', code: 'INVALID_TYPE', message: 'Expected array.' });
  } else if (body.candidates.length > MAX_CANDIDATES) {
    issues.push({
      path: '$.candidates',
      code: 'MAX_ITEMS_EXCEEDED',
      message: `At most ${MAX_CANDIDATES} candidates allowed.`,
    });
  } else {
    body.candidates.forEach((raw, idx) => {
      const base = `$.candidates[${idx}]`;
      if (!isRecord(raw)) {
        issues.push({ path: base, code: 'INVALID_TYPE', message: 'Expected object.' });
        return;
      }
      const title = assertBoundedText(raw.title, `${base}.title`, MAX_TITLE_LEN, true, issues) ?? '';
      const description = assertBoundedText(
        raw.description,
        `${base}.description`,
        MAX_DESCRIPTION_LEN,
        false,
        issues,
      );
      const blockIds: string[] = [];
      if (!Array.isArray(raw.blockIds)) {
        issues.push({ path: `${base}.blockIds`, code: 'INVALID_TYPE', message: 'Expected array.' });
      } else if (raw.blockIds.length > MAX_INPUT_BLOCK_IDS) {
        issues.push({
          path: `${base}.blockIds`,
          code: 'MAX_ITEMS_EXCEEDED',
          message: `At most ${MAX_INPUT_BLOCK_IDS} blockIds allowed.`,
        });
      } else {
        raw.blockIds.forEach((bid, bIdx) => {
          blockIds.push(assertValidId(bid, `${base}.blockIds[${bIdx}]`, issues));
        });
      }
      candidates.push({ title, ...(description !== undefined ? { description } : {}), blockIds });
    });
  }

  const existingNotions: ExistingCourseNotion[] = [];
  if (!Array.isArray(body.existingNotions)) {
    issues.push({ path: '$.existingNotions', code: 'INVALID_TYPE', message: 'Expected array.' });
  } else if (body.existingNotions.length > MAX_EXISTING_NOTIONS) {
    issues.push({
      path: '$.existingNotions',
      code: 'MAX_ITEMS_EXCEEDED',
      message: `At most ${MAX_EXISTING_NOTIONS} existing notions allowed.`,
    });
  } else {
    body.existingNotions.forEach((raw, idx) => {
      const base = `$.existingNotions[${idx}]`;
      if (!isRecord(raw)) {
        issues.push({ path: base, code: 'INVALID_TYPE', message: 'Expected object.' });
        return;
      }
      const notionId = assertValidId(raw.notionId, `${base}.notionId`, issues);
      const notionCourseId = assertValidId(raw.courseId, `${base}.courseId`, issues);
      if (courseId && notionCourseId && notionCourseId !== courseId) {
        issues.push({
          path: `${base}.courseId`,
          code: 'COURSE_MISMATCH',
          message: 'Existing notion must belong to the user-selected courseId.',
        });
      }
      const title = assertBoundedText(raw.title, `${base}.title`, MAX_TITLE_LEN, true, issues) ?? '';
      let aliases: string[] | undefined;
      if (raw.aliases !== undefined) {
        if (!Array.isArray(raw.aliases) || raw.aliases.length > MAX_ALIASES) {
          issues.push({
            path: `${base}.aliases`,
            code: 'INVALID_ALIASES',
            message: `Expected at most ${MAX_ALIASES} aliases.`,
          });
        } else {
          aliases = raw.aliases
            .map((a, aIdx) =>
              assertBoundedText(a, `${base}.aliases[${aIdx}]`, MAX_TITLE_LEN, true, issues) ?? '',
            );
        }
      }
      existingNotions.push({
        notionId,
        courseId: notionCourseId,
        title,
        ...(aliases !== undefined ? { aliases } : {}),
      });
    });
  }

  if (issues.length > 0) {
    throw new ConceptQualificationValidationError(issues);
  }

  if (new Set(existingNotions.map(notion => notion.notionId)).size !== existingNotions.length) {
    throw new ConceptQualificationValidationError([{path:'$.existingNotions',code:'DUPLICATE_NOTION_ID',message:'Notion IDs must be unique.'}]);
  }
  return { sourceId, courseId, candidates, existingNotions };
}

const STOPWORDS = new Set([
  'de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'et', 'en', 'au', 'aux',
  'of', 'the', 'and', 'in', 'to', 'for', 'a', 'an',
]);

const MIN_TOKEN_OVERLAP_SCORE = 0.25;

export function foldText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function tokenize(input: string): string[] {
  const folded = foldText(input);
  if (!folded) return [];
  const unique = new Set<string>();
  for (const token of folded.split(' ')) {
    if (token.length >= 2 && !STOPWORDS.has(token)) {
      unique.add(token);
    }
  }
  return [...unique];
}

function matchNotionAgainstCandidate(
  candidateFolded: string,
  candidateTokens: readonly string[],
  notion: ExistingCourseNotion,
): RelatedExistingNotion | undefined {
  const labels = [notion.title, ...(notion.aliases ?? [])];
  let best: RelatedExistingNotion | undefined;

  for (const label of labels) {
    const labelFolded = foldText(label);
    if (!labelFolded) continue;

    if (labelFolded === candidateFolded) {
      return {
        notionId: notion.notionId,
        title: notion.title,
        matchKind: 'exact_folded',
        overlapScore: 1,
        matchedTokens: [...candidateTokens],
      };
    }

    const labelTokens = tokenize(label);
    if (labelTokens.length === 0 || candidateTokens.length === 0) continue;

    const labelSet = new Set(labelTokens);
    const matchedTokens = candidateTokens.filter((t) => labelSet.has(t));
    if (matchedTokens.length === 0) continue;

    const unionSize = new Set([...candidateTokens, ...labelTokens]).size;
    const overlapScore = Math.round((matchedTokens.length / unionSize) * 1000) / 1000;
    if (overlapScore < MIN_TOKEN_OVERLAP_SCORE) continue;

    if (!best || overlapScore > best.overlapScore) {
      best = {
        notionId: notion.notionId,
        title: notion.title,
        matchKind: 'token_overlap',
        overlapScore,
        matchedTokens,
      };
    }
  }

  return best;
}

export function qualifyConceptsMock(
  request: ConceptQualificationRequestV1,
): ConceptQualificationResponseV1 {
  if (request.candidates.length === 0) {
    return {
      contract: CONCEPT_QUALIFICATION_CONTRACT,
      executionMode: 'mock',
      status: 'empty',
      sourceId: request.sourceId,
      courseId: request.courseId,
      notions: [],
      warnings: [],
    };
  }

  const warnings: string[] = [];
  if (request.existingNotions.length === 0) {
    warnings.push('Aucune notion existante dans le cours sélectionné ; statut de proximité non évalué.');
  }

  const notions: QualifiedConcept[] = request.candidates.map((candidate) => {
    const candidateFolded = foldText(candidate.title);
    const candidateTokens = tokenize(candidate.title);

    const matches: RelatedExistingNotion[] = [];
    for (const existing of request.existingNotions) {
      const match = matchNotionAgainstCandidate(candidateFolded, candidateTokens, existing);
      if (match) matches.push(match);
    }

    matches.sort((a, b) => {
      if (a.matchKind !== b.matchKind) return a.matchKind === 'exact_folded' ? -1 : 1;
      if (b.overlapScore !== a.overlapScore) return b.overlapScore - a.overlapScore;
      if (b.matchedTokens.length !== a.matchedTokens.length) {
        return b.matchedTokens.length - a.matchedTokens.length;
      }
      return a.notionId.localeCompare(b.notionId);
    });

    const closestNotions = matches.slice(0, MAX_ALTERNATIVES);
    const noveltyStatus: NoveltyStatus =
      request.existingNotions.length === 0
        ? 'unqualified'
        : closestNotions[0]?.matchKind === 'exact_folded'
          ? 'already_present'
          : closestNotions.length > 0
            ? 'close_to_existing'
            : 'new_to_course';

    return {
      title: candidate.title,
      description: candidate.description && candidate.description.length > 0
        ? candidate.description
        : candidate.title,
      noveltyStatus,
      closestNotions,
      // Original block IDs remain capped and verbatim without rewriting.
      blockIds: candidate.blockIds.slice(0, MAX_OUTPUT_BLOCK_IDS),
    };
  });

  return {
    contract: CONCEPT_QUALIFICATION_CONTRACT,
    executionMode: 'mock',
    status: 'ready',
    sourceId: request.sourceId,
    courseId: request.courseId,
    notions,
    warnings,
  };
}
