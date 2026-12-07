import { isProxy } from 'node:util/types';

export const revisionQuizContractVersion = '1.0' as const;

export const revisionQuizLimitsV1 = Object.freeze({
  requestBytes: 128 * 1024,
  resultBytes: 64 * 1024,
  parseDepth: 24,
  parseNodes: 10_000,
  parseContainerEntries: 1_000,
  sources: 8,
  blocksPerSource: 64,
  references: 8,
  blockIdsPerReference: 64,
  choices: 6,
  identifier: 128,
  label: 200,
  blockText: 8_000,
  stem: 1_000,
  choiceText: 500,
  explanation: 2_000,
  improvementHint: 1_000,
});

export type RevisionQuizSourceBlockV1 = Readonly<{
  blockId: string;
  text: string;
}>;

export type RevisionQuizSourceV1 = Readonly<{
  sourceId: string;
  blocks: readonly RevisionQuizSourceBlockV1[];
}>;

export type RevisionQuizRequestV1 = Readonly<{
  contractVersion: typeof revisionQuizContractVersion;
  task: 'revision_quiz_single_choice';
  target: Readonly<{
    notionId: string;
    label: string;
  }>;
  support: readonly RevisionQuizSourceV1[];
}>;

export type RevisionQuizChoiceV1 = Readonly<{
  choiceId: string;
  text: string;
}>;

export type RevisionQuizSourceReferenceV1 = Readonly<{
  sourceId: string;
  blockIds: readonly string[];
}>;

export type PreparedRevisionQuizQuestionV1 = Readonly<{
  contractVersion: typeof revisionQuizContractVersion;
  kind: 'revision_quiz_single_choice';
  questionId: string;
  targetNotionId: string;
  stem: string;
  choices: readonly RevisionQuizChoiceV1[];
  correctChoiceId: string;
  choiceExplanations: readonly Readonly<{
    choiceId: string;
    explanation: string;
  }>[];
  improvementHint: string;
  references: readonly RevisionQuizSourceReferenceV1[];
}>;

/** Safe pre-answer projection: it deliberately contains no answer key or correction. */
export type RevisionQuizPromptV1 = Readonly<{
  contractVersion: typeof revisionQuizContractVersion;
  kind: 'revision_quiz_prompt';
  questionId: string;
  target: Readonly<{
    notionId: string;
    label: string;
  }>;
  stem: string;
  choices: readonly RevisionQuizChoiceV1[];
}>;

export type RevisionQuizSubmissionV1 = Readonly<{
  contractVersion: typeof revisionQuizContractVersion;
  questionId: string;
  selectedChoiceId: string | null;
}>;

export type RevisionQuizCorrectionV1 = Readonly<{
  contractVersion: typeof revisionQuizContractVersion;
  kind: 'revision_quiz_correction';
  questionId: string;
  answered: boolean;
  correct: boolean;
  selectedChoiceId: string | null;
  correctChoiceId: string;
  choiceFeedback: readonly Readonly<{
    choiceId: string;
    text: string;
    status: 'correct_choice' | 'distractor';
    explanation: string;
  }>[];
  improvementHint: string;
  references: readonly RevisionQuizSourceReferenceV1[];
  masteryEvidence: Readonly<{
    kind: 'single_quiz_attempt';
    establishesMastery: false;
    reason: 'single_correct_answer_is_insufficient';
  }>;
}>;

export type RevisionQuizGeneratorV1 = Readonly<{
  generate(request: RevisionQuizRequestV1): Promise<unknown>;
}>;

export type RevisionQuizValidationIssueCode =
  | 'TYPE'
  | 'UNKNOWN_FIELD'
  | 'MISSING_FIELD'
  | 'VALUE'
  | 'BOUNDS'
  | 'ID_FORMAT'
  | 'DUPLICATE_ID'
  | 'DUPLICATE_CHOICE'
  | 'UNKNOWN_CHOICE'
  | 'UNKNOWN_SOURCE'
  | 'UNKNOWN_BLOCK'
  | 'REFERENCE_COVERAGE'
  | 'TARGET_MISMATCH'
  | 'SIZE'
  | 'JSON_TYPE'
  | 'NON_DATA_OBJECT'
  | 'NON_DATA_PROPERTY'
  | 'PARSE_DEPTH'
  | 'PARSE_NODES'
  | 'PARSE_CONTAINER_SIZE';

export type RevisionQuizValidationIssue = Readonly<{
  path: string;
  code: RevisionQuizValidationIssueCode;
  message: string;
}>;

/** Stable, aggregate validation failure; it never includes source text or generated content. */
export class RevisionQuizValidationError extends Error {
  readonly issues: readonly RevisionQuizValidationIssue[];

  constructor(issues: readonly RevisionQuizValidationIssue[]) {
    super('REVISION_QUIZ_VALIDATION_FAILED');
    this.name = 'RevisionQuizValidationError';
    this.issues = Object.freeze(issues.map(issue => Object.freeze({ ...issue })));
  }
}

type ValidationContext = { issues: RevisionQuizValidationIssue[] };
type JsonRecord = Record<string, unknown>;
type SnapshotState = { maximumBytes: number; nodes: number };

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

function addIssue(
  context: ValidationContext,
  path: string,
  code: RevisionQuizValidationIssueCode,
  message: string,
): false {
  context.issues.push({ path, code, message });
  return false;
}

function record(value: unknown, context: ValidationContext, path: string): value is JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return addIssue(context, path, 'TYPE', 'Expected an object.');
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    return addIssue(context, path, 'TYPE', 'Expected a plain object.');
  return true;
}

function exactFields(
  value: JsonRecord,
  fields: readonly string[],
  context: ValidationContext,
  path: string,
): boolean {
  let valid = true;
  const expected = new Set(fields);
  for (const key of Object.keys(value)) {
    if (!expected.has(key)) valid = addIssue(context, `${path}.${key}`, 'UNKNOWN_FIELD', 'Field is not allowed.');
  }
  for (const key of fields) {
    if (!Object.hasOwn(value, key)) valid = addIssue(context, `${path}.${key}`, 'MISSING_FIELD', 'Field is required.');
  }
  return valid;
}

function literal(
  value: unknown,
  expected: string,
  context: ValidationContext,
  path: string,
): boolean {
  return value === expected || addIssue(context, path, 'VALUE', `Expected ${expected}.`);
}

function text(
  value: unknown,
  maximum: number,
  context: ValidationContext,
  path: string,
): value is string {
  if (typeof value !== 'string') return addIssue(context, path, 'TYPE', 'Expected a string.');
  if (value.length < 1 || value.length > maximum || value.trim().length === 0)
    return addIssue(context, path, 'BOUNDS', `Expected non-blank text between 1 and ${maximum} characters.`);
  return true;
}

function identifier(value: unknown, context: ValidationContext, path: string): value is string {
  if (!text(value, revisionQuizLimitsV1.identifier, context, path)) return false;
  return idPattern.test(value) || addIssue(context, path, 'ID_FORMAT', 'Expected an opaque identifier using letters, numbers, dot, underscore, colon or hyphen.');
}

function array(
  value: unknown,
  minimum: number,
  maximum: number,
  context: ValidationContext,
  path: string,
): value is unknown[] {
  if (!Array.isArray(value)) return addIssue(context, path, 'TYPE', 'Expected an array.');
  if (value.length < minimum || value.length > maximum)
    return addIssue(context, path, 'BOUNDS', `Expected between ${minimum} and ${maximum} items.`);
  return true;
}

function snapshotFailure(
  path: string,
  code: RevisionQuizValidationIssueCode,
  message: string,
): never {
  throw new RevisionQuizValidationError([{ path, code, message }]);
}

function addSnapshotBytes(state: SnapshotState, bytes: number, path: string): number {
  if (bytes > state.maximumBytes)
    snapshotFailure(path, 'SIZE', `Plain JSON data exceeds ${state.maximumBytes} bytes.`);
  return bytes;
}

function propertyPath(path: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

/** Copies inert JSON data without invoking accessors, proxies or toJSON methods. */
function snapshot(value: unknown, maximumBytes: number): unknown {
  const state: SnapshotState = { maximumBytes, nodes: 0 };

  function visit(raw: unknown, path: string, depth: number): { value: unknown; bytes: number } {
    state.nodes += 1;
    if (state.nodes > revisionQuizLimitsV1.parseNodes)
      snapshotFailure(path, 'PARSE_NODES', `Plain JSON data exceeds ${revisionQuizLimitsV1.parseNodes} values.`);
    if (depth > revisionQuizLimitsV1.parseDepth)
      snapshotFailure(path, 'PARSE_DEPTH', `Plain JSON data exceeds depth ${revisionQuizLimitsV1.parseDepth}.`);

    if (raw === null) return { value: null, bytes: 4 };
    if (typeof raw === 'string') {
      if (raw.length > maximumBytes) snapshotFailure(path, 'SIZE', `Plain JSON data exceeds ${maximumBytes} bytes.`);
      return { value: raw, bytes: addSnapshotBytes(state, Buffer.byteLength(JSON.stringify(raw)), path) };
    }
    if (typeof raw === 'boolean') return { value: raw, bytes: raw ? 4 : 5 };
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) snapshotFailure(path, 'JSON_TYPE', 'Expected a finite JSON number.');
      return { value: raw, bytes: JSON.stringify(raw).length };
    }
    if (typeof raw !== 'object')
      snapshotFailure(path, 'JSON_TYPE', 'Expected plain JSON data.');
    if (isProxy(raw)) snapshotFailure(path, 'NON_DATA_OBJECT', 'Proxy objects are not inert JSON data.');

    const isArray = Array.isArray(raw);
    const prototype = Object.getPrototypeOf(raw);
    if (prototype !== (isArray ? Array.prototype : Object.prototype) && !(prototype === null && !isArray))
      snapshotFailure(path, 'NON_DATA_OBJECT', 'Expected a plain object or array.');

    if (isArray) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(raw, 'length');
      if (!lengthDescriptor || !('value' in lengthDescriptor) || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0)
        snapshotFailure(path, 'NON_DATA_PROPERTY', 'Expected an ordinary array length property.');
      const length = lengthDescriptor.value as number;
      if (length > revisionQuizLimitsV1.parseContainerEntries)
        snapshotFailure(path, 'PARSE_CONTAINER_SIZE', `Arrays may contain at most ${revisionQuizLimitsV1.parseContainerEntries} items.`);
      const keys = Reflect.ownKeys(raw);
      if (keys.some(key => typeof key === 'symbol'))
        snapshotFailure(path, 'NON_DATA_PROPERTY', 'Symbol properties are not JSON data.');
      const itemKeys = keys.filter((key): key is string => typeof key === 'string' && key !== 'length');
      if (itemKeys.length !== length)
        snapshotFailure(path, 'NON_DATA_PROPERTY', 'Arrays must be dense and contain only indexed data properties.');
      const copy: unknown[] = [];
      let bytes = 2 + Math.max(0, length - 1);
      for (let index = 0; index < length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(raw, String(index));
        const itemPath = `${path}[${index}]`;
        if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
          snapshotFailure(itemPath, 'NON_DATA_PROPERTY', 'Expected an enumerable data property.');
        const item = visit(descriptor.value, itemPath, depth + 1);
        copy.push(item.value);
        bytes = addSnapshotBytes(state, bytes + item.bytes, path);
      }
      return { value: copy, bytes };
    }

    const keys = Reflect.ownKeys(raw);
    if (keys.some(key => typeof key === 'symbol'))
      snapshotFailure(path, 'NON_DATA_PROPERTY', 'Symbol properties are not JSON data.');
    if (keys.length > revisionQuizLimitsV1.parseContainerEntries)
      snapshotFailure(path, 'PARSE_CONTAINER_SIZE', `Objects may contain at most ${revisionQuizLimitsV1.parseContainerEntries} properties.`);
    const copy: JsonRecord = {};
    let bytes = 2 + Math.max(0, keys.length - 1);
    for (const rawKey of keys) {
      const key = rawKey as string;
      const itemPath = propertyPath(path, key);
      const descriptor = Object.getOwnPropertyDescriptor(raw, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
        snapshotFailure(itemPath, 'NON_DATA_PROPERTY', 'Expected an enumerable data property, not an accessor or hidden property.');
      if (key.length > maximumBytes) snapshotFailure(itemPath, 'SIZE', `Plain JSON data exceeds ${maximumBytes} bytes.`);
      const item = visit(descriptor.value, itemPath, depth + 1);
      bytes = addSnapshotBytes(state, bytes + Buffer.byteLength(JSON.stringify(key)) + 1 + item.bytes, path);
      Object.defineProperty(copy, key, { value: item.value, enumerable: true, writable: true, configurable: true });
    }
    return { value: copy, bytes };
  }

  return visit(value, '$', 0).value;
}

function sourceBlock(value: unknown, context: ValidationContext, path: string): boolean {
  if (!record(value, context, path)) return false;
  let valid = exactFields(value, ['blockId', 'text'], context, path);
  valid = identifier(value.blockId, context, `${path}.blockId`) && valid;
  valid = text(value.text, revisionQuizLimitsV1.blockText, context, `${path}.text`) && valid;
  return valid;
}

function source(value: unknown, context: ValidationContext, path: string): boolean {
  if (!record(value, context, path)) return false;
  let valid = exactFields(value, ['sourceId', 'blocks'], context, path);
  valid = identifier(value.sourceId, context, `${path}.sourceId`) && valid;
  if (!array(value.blocks, 1, revisionQuizLimitsV1.blocksPerSource, context, `${path}.blocks`)) return false;
  const blockIds = new Set<string>();
  value.blocks.forEach((block, index) => {
    const blockPath = `${path}.blocks[${index}]`;
    valid = sourceBlock(block, context, blockPath) && valid;
    if (recordWithoutIssue(block) && typeof block.blockId === 'string') {
      if (blockIds.has(block.blockId)) valid = addIssue(context, `${blockPath}.blockId`, 'DUPLICATE_ID', 'Block IDs must be unique within their source.');
      blockIds.add(block.blockId);
    }
  });
  return valid;
}

function recordWithoutIssue(value: unknown): value is JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function collectRequest(value: unknown, context: ValidationContext): boolean {
  if (!record(value, context, '$')) return false;
  let valid = exactFields(value, ['contractVersion', 'task', 'target', 'support'], context, '$');
  valid = literal(value.contractVersion, revisionQuizContractVersion, context, '$.contractVersion') && valid;
  valid = literal(value.task, 'revision_quiz_single_choice', context, '$.task') && valid;
  if (record(value.target, context, '$.target')) {
    valid = exactFields(value.target, ['notionId', 'label'], context, '$.target') && valid;
    valid = identifier(value.target.notionId, context, '$.target.notionId') && valid;
    valid = text(value.target.label, revisionQuizLimitsV1.label, context, '$.target.label') && valid;
  } else valid = false;
  if (!array(value.support, 1, revisionQuizLimitsV1.sources, context, '$.support')) return false;
  const sourceIds = new Set<string>();
  value.support.forEach((candidate, index) => {
    const path = `$.support[${index}]`;
    valid = source(candidate, context, path) && valid;
    if (recordWithoutIssue(candidate) && typeof candidate.sourceId === 'string') {
      if (sourceIds.has(candidate.sourceId)) valid = addIssue(context, `${path}.sourceId`, 'DUPLICATE_ID', 'Source IDs must be unique.');
      sourceIds.add(candidate.sourceId);
    }
  });
  return valid;
}

function choice(value: unknown, context: ValidationContext, path: string): boolean {
  if (!record(value, context, path)) return false;
  let valid = exactFields(value, ['choiceId', 'text'], context, path);
  valid = identifier(value.choiceId, context, `${path}.choiceId`) && valid;
  valid = text(value.text, revisionQuizLimitsV1.choiceText, context, `${path}.text`) && valid;
  return valid;
}

function explanation(value: unknown, context: ValidationContext, path: string): boolean {
  if (!record(value, context, path)) return false;
  let valid = exactFields(value, ['choiceId', 'explanation'], context, path);
  valid = identifier(value.choiceId, context, `${path}.choiceId`) && valid;
  valid = text(value.explanation, revisionQuizLimitsV1.explanation, context, `${path}.explanation`) && valid;
  return valid;
}

function reference(
  value: unknown,
  support: ReadonlyMap<string, ReadonlySet<string>>,
  context: ValidationContext,
  path: string,
): boolean {
  if (!record(value, context, path)) return false;
  let valid = exactFields(value, ['sourceId', 'blockIds'], context, path);
  valid = identifier(value.sourceId, context, `${path}.sourceId`) && valid;
  const knownBlocks = typeof value.sourceId === 'string' ? support.get(value.sourceId) : undefined;
  if (typeof value.sourceId === 'string' && !knownBlocks)
    valid = addIssue(context, `${path}.sourceId`, 'UNKNOWN_SOURCE', 'Reference must name a prepared support source.');
  if (!array(value.blockIds, 1, revisionQuizLimitsV1.blockIdsPerReference, context, `${path}.blockIds`)) return false;
  const seen = new Set<string>();
  value.blockIds.forEach((blockId, index) => {
    const blockPath = `${path}.blockIds[${index}]`;
    valid = identifier(blockId, context, blockPath) && valid;
    if (typeof blockId === 'string') {
      if (seen.has(blockId)) valid = addIssue(context, blockPath, 'DUPLICATE_ID', 'Referenced block IDs must be unique.');
      if (knownBlocks && !knownBlocks.has(blockId))
        valid = addIssue(context, blockPath, 'UNKNOWN_BLOCK', 'Reference must name a block from its prepared support source.');
      seen.add(blockId);
    }
  });
  return valid;
}

function collectPrepared(
  value: unknown,
  request: RevisionQuizRequestV1,
  context: ValidationContext,
): boolean {
  if (!record(value, context, '$')) return false;
  let valid = exactFields(value, [
    'contractVersion', 'kind', 'questionId', 'targetNotionId', 'stem', 'choices',
    'correctChoiceId', 'choiceExplanations', 'improvementHint', 'references',
  ], context, '$');
  valid = literal(value.contractVersion, revisionQuizContractVersion, context, '$.contractVersion') && valid;
  valid = literal(value.kind, 'revision_quiz_single_choice', context, '$.kind') && valid;
  valid = identifier(value.questionId, context, '$.questionId') && valid;
  valid = identifier(value.targetNotionId, context, '$.targetNotionId') && valid;
  if (typeof value.targetNotionId === 'string' && value.targetNotionId !== request.target.notionId)
    valid = addIssue(context, '$.targetNotionId', 'TARGET_MISMATCH', 'Question must target the requested notion.') && valid;
  valid = text(value.stem, revisionQuizLimitsV1.stem, context, '$.stem') && valid;

  const choiceIds = new Set<string>();
  const choiceTexts = new Set<string>();
  if (array(value.choices, 2, revisionQuizLimitsV1.choices, context, '$.choices')) {
    value.choices.forEach((candidate, index) => {
      const path = `$.choices[${index}]`;
      valid = choice(candidate, context, path) && valid;
      if (recordWithoutIssue(candidate)) {
        if (typeof candidate.choiceId === 'string') {
          if (choiceIds.has(candidate.choiceId)) valid = addIssue(context, `${path}.choiceId`, 'DUPLICATE_ID', 'Choice IDs must be unique.');
          choiceIds.add(candidate.choiceId);
        }
        if (typeof candidate.text === 'string') {
          const canonical = candidate.text.trim().toLowerCase();
          if (choiceTexts.has(canonical)) valid = addIssue(context, `${path}.text`, 'DUPLICATE_CHOICE', 'Choice texts must be distinct, ignoring case and surrounding whitespace.');
          choiceTexts.add(canonical);
        }
      }
    });
  } else valid = false;

  valid = identifier(value.correctChoiceId, context, '$.correctChoiceId') && valid;
  if (typeof value.correctChoiceId === 'string' && !choiceIds.has(value.correctChoiceId))
    valid = addIssue(context, '$.correctChoiceId', 'UNKNOWN_CHOICE', 'Correct choice must name one of the choices.') && valid;

  const explanationIds = new Set<string>();
  if (array(value.choiceExplanations, 2, revisionQuizLimitsV1.choices, context, '$.choiceExplanations')) {
    value.choiceExplanations.forEach((candidate, index) => {
      const path = `$.choiceExplanations[${index}]`;
      valid = explanation(candidate, context, path) && valid;
      if (recordWithoutIssue(candidate) && typeof candidate.choiceId === 'string') {
        if (explanationIds.has(candidate.choiceId)) valid = addIssue(context, `${path}.choiceId`, 'DUPLICATE_ID', 'Each choice can have only one explanation.');
        if (!choiceIds.has(candidate.choiceId)) valid = addIssue(context, `${path}.choiceId`, 'UNKNOWN_CHOICE', 'Explanation must name one of the choices.');
        explanationIds.add(candidate.choiceId);
      }
    });
    if (choiceIds.size !== explanationIds.size || [...choiceIds].some(id => !explanationIds.has(id)))
      valid = addIssue(context, '$.choiceExplanations', 'REFERENCE_COVERAGE', 'The correct choice and every distractor require exactly one explanation.') && valid;
  } else valid = false;
  valid = text(value.improvementHint, revisionQuizLimitsV1.improvementHint, context, '$.improvementHint') && valid;

  const support = new Map(request.support.map(source => [
    source.sourceId,
    new Set(source.blocks.map(block => block.blockId)),
  ] as const));
  const referencedSources = new Set<string>();
  if (array(value.references, 1, revisionQuizLimitsV1.references, context, '$.references')) {
    value.references.forEach((candidate, index) => {
      const path = `$.references[${index}]`;
      valid = reference(candidate, support, context, path) && valid;
      if (recordWithoutIssue(candidate) && typeof candidate.sourceId === 'string') {
        if (referencedSources.has(candidate.sourceId)) valid = addIssue(context, `${path}.sourceId`, 'DUPLICATE_ID', 'Use at most one reference entry per source.');
        referencedSources.add(candidate.sourceId);
      }
    });
  } else valid = false;
  return valid;
}

export function parseRevisionQuizRequestV1(value: unknown): RevisionQuizRequestV1 {
  const candidate = snapshot(value, revisionQuizLimitsV1.requestBytes);
  const context: ValidationContext = { issues: [] };
  if (!collectRequest(candidate, context)) throw new RevisionQuizValidationError(context.issues);
  return candidate as RevisionQuizRequestV1;
}

export function parsePreparedRevisionQuizQuestionV1(
  value: unknown,
  requestValue: unknown,
): PreparedRevisionQuizQuestionV1 {
  const request = parseRevisionQuizRequestV1(requestValue);
  const candidate = snapshot(value, revisionQuizLimitsV1.resultBytes);
  const context: ValidationContext = { issues: [] };
  if (!collectPrepared(candidate, request, context)) throw new RevisionQuizValidationError(context.issues);
  return candidate as PreparedRevisionQuizQuestionV1;
}

/**
 * Calls only the supplied port. It does not choose a provider and never fabricates choices or distractors.
 */
export async function generateRevisionQuizQuestionV1(
  generator: RevisionQuizGeneratorV1,
  requestValue: unknown,
): Promise<PreparedRevisionQuizQuestionV1> {
  if (typeof generator?.generate !== 'function') throw new TypeError('A revision quiz generator must expose generate.');
  const authoritativeRequest = parseRevisionQuizRequestV1(requestValue);
  const generatorRequest = parseRevisionQuizRequestV1(authoritativeRequest);
  const result = await generator.generate(generatorRequest);
  return parsePreparedRevisionQuizQuestionV1(result, authoritativeRequest);
}

export function createRevisionQuizPromptV1(
  question: PreparedRevisionQuizQuestionV1,
  requestValue: unknown,
): RevisionQuizPromptV1 {
  const request = parseRevisionQuizRequestV1(requestValue);
  const prepared = parsePreparedRevisionQuizQuestionV1(question, request);
  return {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_prompt',
    questionId: prepared.questionId,
    target: { notionId: request.target.notionId, label: request.target.label },
    stem: prepared.stem,
    choices: prepared.choices.map(choiceValue => ({ ...choiceValue })),
  };
}

function parseSubmission(
  value: unknown,
  question: PreparedRevisionQuizQuestionV1,
): RevisionQuizSubmissionV1 {
  const candidate = snapshot(value, 1_024);
  const context: ValidationContext = { issues: [] };
  let valid = false;
  if (record(candidate, context, '$')) {
    valid = true;
    valid = exactFields(candidate, ['contractVersion', 'questionId', 'selectedChoiceId'], context, '$') && valid;
    valid = literal(candidate.contractVersion, revisionQuizContractVersion, context, '$.contractVersion') && valid;
    valid = identifier(candidate.questionId, context, '$.questionId') && valid;
    if (typeof candidate.questionId === 'string' && candidate.questionId !== question.questionId)
      valid = addIssue(context, '$.questionId', 'VALUE', 'Submission must name the prepared question.') && valid;
    if (candidate.selectedChoiceId !== null) {
      valid = identifier(candidate.selectedChoiceId, context, '$.selectedChoiceId') && valid;
      if (typeof candidate.selectedChoiceId === 'string' && !question.choices.some(item => item.choiceId === candidate.selectedChoiceId))
        valid = addIssue(context, '$.selectedChoiceId', 'UNKNOWN_CHOICE', 'Selected choice must name one of the choices.') && valid;
    }
  }
  if (!valid) throw new RevisionQuizValidationError(context.issues);
  return candidate as RevisionQuizSubmissionV1;
}

export function correctRevisionQuizSubmissionV1(
  questionValue: PreparedRevisionQuizQuestionV1,
  requestValue: unknown,
  submissionValue: unknown,
): RevisionQuizCorrectionV1 {
  const question = parsePreparedRevisionQuizQuestionV1(questionValue, requestValue);
  const submission = parseSubmission(submissionValue, question);
  const explanations = new Map(question.choiceExplanations.map(item => [item.choiceId, item.explanation]));
  return {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_correction',
    questionId: question.questionId,
    answered: submission.selectedChoiceId !== null,
    correct: submission.selectedChoiceId === question.correctChoiceId,
    selectedChoiceId: submission.selectedChoiceId,
    correctChoiceId: question.correctChoiceId,
    choiceFeedback: question.choices.map(choiceValue => ({
      choiceId: choiceValue.choiceId,
      text: choiceValue.text,
      status: choiceValue.choiceId === question.correctChoiceId ? 'correct_choice' : 'distractor',
      explanation: explanations.get(choiceValue.choiceId)!,
    })),
    improvementHint: question.improvementHint,
    references: question.references.map(item => ({ ...item, blockIds: [...item.blockIds] })),
    masteryEvidence: {
      kind: 'single_quiz_attempt',
      establishesMastery: false,
      reason: 'single_correct_answer_is_insufficient',
    },
  };
}
