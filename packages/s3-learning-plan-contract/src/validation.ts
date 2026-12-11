import { isProxy } from 'node:util/types';

import {
  learningPlanContractVersion,
  topicLearningPlanContractVersion,
  type TopicLearningPlanRequestV2,
  type TopicLearningPlanResultV2,
  type LearningPlanBlockV1,
  type LearningPlanGeneratorV1,
  type LearningPlanModuleV1,
  type LearningPlanProvenanceV1,
  type LearningPlanRequestV1,
  type LearningPlanResultV1,
  type LearningPlanSourceReferenceV1,
  type LearningPlanSourceV1,
  type LearningPlanTargetLevel,
  type LearningPlanUnusableSourceV1,
  type LearningPlanWarningV1,
} from './contract.ts';

export const learningPlanLimitsV1 = Object.freeze({
  requestBytes: 1_000_000,
  resultBytes: 256_000,
  parseDepth: 32,
  parseNodes: 100_000,
  parseContainerEntries: 10_000,
  sources: 16,
  blocksPerSource: 4_000,
  sourceBlockText: 20_000,
  semanticItemsPerSource: 200,
  semanticText: 4_000,
  topic: 500,
  objective: 4_000,
  title: 300,
  modules: 32,
  blocksPerModule: 64,
  referencesPerBlock: 32,
  blockIdsPerReference: 64,
  warnings: 64,
  message: 2_000,
  notionsPerBlock: 16,
  notionsPerPlan: 256,
  notionLinksPerPlan: 64,
  notionTagsPerPlan: 64,
  notionTagLabel: 120,
  notionTagContext: 1000,
});

export type LearningPlanValidationIssue = {
  path: string;
  code: string;
  message: string;
};

export class LearningPlanValidationError extends Error {
  readonly issues: LearningPlanValidationIssue[];

  constructor(issues: LearningPlanValidationIssue[]) {
    super('Invalid learning_plan contract: ' + issues[0]?.message);
    this.name = 'LearningPlanValidationError';
    this.issues = issues;
  }
}

type RecordValue = Record<string, unknown>;
type Context = { issues: LearningPlanValidationIssue[] };
type SnapshotState = { maximumBytes: number; nodes: number };

const targetLevels = new Set(['beginner', 'intermediate', 'advanced', 'expert']);
const warningCodes = new Set(['SOURCE_UNUSED', 'SOURCE_PARTIAL', 'SOURCE_UNUSABLE', 'PLAN_TRUNCATED', 'OTHER']);
const unusableReasons = new Set(['NO_BLOCKS', 'UNSUPPORTED_CONTENT', 'INSUFFICIENT_CONTENT', 'INVALID_ANALYSIS', 'OTHER']);
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const forbiddenCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function issue(context: Context, path: string, code: string, message: string): false {
  context.issues.push({ path, code, message });
  return false;
}

function snapshotFailure(path: string, code: string, message: string): never {
  throw new LearningPlanValidationError([{ path, code, message }]);
}

function addSnapshotBytes(state: SnapshotState, bytes: number, path: string): number {
  if (bytes > state.maximumBytes)
    snapshotFailure(path, 'PAYLOAD_SIZE', `Plain JSON payload exceeds ${state.maximumBytes} bytes.`);
  return bytes;
}

function propertyPath(path: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

/** Copies only inert JSON data without consulting getters or toJSON methods. */
function jsonSnapshot(value: unknown, maximumBytes: number): unknown {
  const state: SnapshotState = { maximumBytes, nodes: 0 };

  function visit(raw: unknown, path: string, depth: number): { value: unknown; bytes: number } {
    state.nodes += 1;
    if (state.nodes > learningPlanLimitsV1.parseNodes)
      snapshotFailure(path, 'PARSE_NODES', `Plain JSON data exceeds ${learningPlanLimitsV1.parseNodes} values.`);
    if (depth > learningPlanLimitsV1.parseDepth)
      snapshotFailure(path, 'PARSE_DEPTH', `Plain JSON data exceeds depth ${learningPlanLimitsV1.parseDepth}.`);

    if (raw === null) return { value: null, bytes: 4 };
    if (typeof raw === 'string') {
      if (raw.length > maximumBytes)
        snapshotFailure(path, 'PAYLOAD_SIZE', `Plain JSON payload exceeds ${maximumBytes} bytes.`);
      return { value: raw, bytes: addSnapshotBytes(state, Buffer.byteLength(JSON.stringify(raw)), path) };
    }
    if (typeof raw === 'boolean') return { value: raw, bytes: raw ? 4 : 5 };
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) snapshotFailure(path, 'JSON_TYPE', 'Expected a finite JSON number.');
      const encoded = JSON.stringify(raw);
      return { value: raw, bytes: encoded.length };
    }
    if (typeof raw !== 'object')
      snapshotFailure(path, 'JSON_TYPE', 'Expected plain JSON data; functions, undefined, bigint and symbols are not allowed.');
    if (isProxy(raw))
      snapshotFailure(path, 'NON_DATA_OBJECT', 'Proxy objects are not inert JSON data.');

    const isArray = Array.isArray(raw);
    const expectedPrototype = isArray ? Array.prototype : Object.prototype;
    const prototype = Object.getPrototypeOf(raw);
    if (prototype !== expectedPrototype && !(prototype === null && !isArray))
      snapshotFailure(path, 'NON_DATA_OBJECT', 'Expected a plain object or array without a custom prototype.');

    if (isArray) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(raw, 'length');
      if (!lengthDescriptor || !('value' in lengthDescriptor) || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0)
        snapshotFailure(path, 'NON_DATA_PROPERTY', 'Expected an ordinary array length property.');
      const length = lengthDescriptor.value as number;
      if (length > learningPlanLimitsV1.parseContainerEntries)
        snapshotFailure(path, 'PARSE_CONTAINER_SIZE', `Plain JSON arrays may contain at most ${learningPlanLimitsV1.parseContainerEntries} items.`);
      const keys = Reflect.ownKeys(raw);
      if (keys.some(key => typeof key === 'symbol'))
        snapshotFailure(path, 'NON_DATA_PROPERTY', 'Symbol properties are not JSON data.');
      const stringKeys = keys.filter((key): key is string => typeof key === 'string' && key !== 'length');
      if (stringKeys.length !== length)
        snapshotFailure(path, 'NON_DATA_PROPERTY', 'Arrays must be dense and contain only indexed data properties.');
      const copy: unknown[] = [];
      let bytes = 2 + Math.max(0, length - 1);
      for (let index = 0; index < length; index += 1) {
        const key = String(index);
        const descriptor = Object.getOwnPropertyDescriptor(raw, key);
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
    if (keys.length > learningPlanLimitsV1.parseContainerEntries)
      snapshotFailure(path, 'PARSE_CONTAINER_SIZE', `Plain JSON objects may contain at most ${learningPlanLimitsV1.parseContainerEntries} properties.`);
    const copy: RecordValue = {};
    let bytes = 2 + Math.max(0, keys.length - 1);
    for (const rawKey of keys) {
      const key = rawKey as string;
      const itemPath = propertyPath(path, key);
      const descriptor = Object.getOwnPropertyDescriptor(raw, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
        snapshotFailure(itemPath, 'NON_DATA_PROPERTY', 'Expected an enumerable data property, not a getter, setter or hidden property.');
      if (key.length > maximumBytes)
        snapshotFailure(itemPath, 'PAYLOAD_SIZE', `Plain JSON payload exceeds ${maximumBytes} bytes.`);
      const keyBytes = Buffer.byteLength(JSON.stringify(key)) + 1;
      const item = visit(descriptor.value, itemPath, depth + 1);
      bytes = addSnapshotBytes(state, bytes + keyBytes + item.bytes, path);
      Object.defineProperty(copy, key, { value: item.value, enumerable: true, writable: true, configurable: true });
    }
    return { value: copy, bytes };
  }

  return visit(value, '$', 0).value;
}

function record(value: unknown, context: Context, path: string): value is RecordValue {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)) ||
    issue(context, path, 'TYPE', 'Expected an object.');
}

function exactKeys(value: RecordValue, allowed: readonly string[], context: Context, path: string): boolean {
  const unexpected = Object.keys(value).filter(key => !allowed.includes(key));
  return unexpected.length === 0 || issue(context, path, 'UNKNOWN_FIELD', 'Unexpected field(s): ' + unexpected.join(', ') + '.');
}

function array(value: unknown, maximum: number, context: Context, path: string, minimum = 0): value is unknown[] {
  if (!Array.isArray(value)) return issue(context, path, 'TYPE', 'Expected an array.');
  if (value.length < minimum || value.length > maximum)
    return issue(context, path, 'ARRAY_SIZE', `Expected between ${minimum} and ${maximum} items.`);
  return true;
}

function text(value: unknown, maximum: number, context: Context, path: string, optional = false): value is string | undefined {
  if (value === undefined && optional) return true;
  if (typeof value !== 'string') return issue(context, path, 'TYPE', 'Expected a string.');
  if (!value.length || value.length > maximum || value !== value.trim() || !value.isWellFormed() || forbiddenCharacters.test(value))
    return issue(context, path, 'STRING_FORMAT', `Expected a trimmed, well-formed string of 1 to ${maximum} characters.`);
  return true;
}

function id(value: unknown, context: Context, path: string): value is string {
  return text(value, 128, context, path) && (idPattern.test(value as string) || issue(context, path, 'ID_FORMAT', 'Expected an opaque identifier using letters, numbers, dot, underscore, colon or hyphen.'));
}

function targetLevel(value: unknown, context: Context, path: string): value is LearningPlanTargetLevel {
  return typeof value === 'string' && targetLevels.has(value) || issue(context, path, 'ENUM', 'Expected beginner, intermediate, advanced or expert.');
}

function localBlockReferences(value: unknown, knownBlocks: Set<string>, context: Context, path: string): boolean {
  if (!array(value, learningPlanLimitsV1.blockIdsPerReference, context, path, 1)) return false;
  let valid = true;
  const seen = new Set<string>();
  for (const [index, raw] of value.entries()) {
    const blockPath = `${path}[${index}]`;
    const validId = id(raw, context, blockPath);
    valid = validId && valid;
    if (validId && seen.has(raw as string)) valid = issue(context, blockPath, 'DUPLICATE_ID', 'Source block references must be unique.') && valid;
    if (validId && !knownBlocks.has(raw as string)) valid = issue(context, blockPath, 'UNKNOWN_BLOCK', 'Semantic reference must resolve within its source.') && valid;
    if (validId) seen.add(raw as string);
  }
  return valid;
}

function semanticAnalysis(value: unknown, knownBlocks: Set<string>, context: Context, path: string): boolean {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['summary', 'keyIdeas', 'conceptCandidates'], context, path);
  if (value.summary !== undefined) {
    const summaryPath = path + '.summary';
    if (!record(value.summary, context, summaryPath)) valid = false;
    else {
      valid = exactKeys(value.summary, ['text', 'sourceBlockIds'], context, summaryPath) && valid;
      valid = text(value.summary.text, learningPlanLimitsV1.semanticText, context, summaryPath + '.text') && valid;
      valid = localBlockReferences(value.summary.sourceBlockIds, knownBlocks, context, summaryPath + '.sourceBlockIds') && valid;
    }
  }
  if (value.keyIdeas !== undefined) {
    if (!array(value.keyIdeas, learningPlanLimitsV1.semanticItemsPerSource, context, path + '.keyIdeas')) valid = false;
    else for (const [index, raw] of value.keyIdeas.entries()) {
      const itemPath = `${path}.keyIdeas[${index}]`;
      if (!record(raw, context, itemPath)) { valid = false; continue; }
      valid = exactKeys(raw, ['text', 'sourceBlockIds'], context, itemPath) && valid;
      valid = text(raw.text, learningPlanLimitsV1.semanticText, context, itemPath + '.text') && valid;
      valid = localBlockReferences(raw.sourceBlockIds, knownBlocks, context, itemPath + '.sourceBlockIds') && valid;
    }
  }
  if (value.conceptCandidates !== undefined) {
    if (!array(value.conceptCandidates, learningPlanLimitsV1.semanticItemsPerSource, context, path + '.conceptCandidates')) valid = false;
    else for (const [index, raw] of value.conceptCandidates.entries()) {
      const itemPath = `${path}.conceptCandidates[${index}]`;
      if (!record(raw, context, itemPath)) { valid = false; continue; }
      valid = exactKeys(raw, ['label', 'definition', 'sourceBlockIds'], context, itemPath) && valid;
      valid = text(raw.label, learningPlanLimitsV1.title, context, itemPath + '.label') && valid;
      valid = text(raw.definition, learningPlanLimitsV1.semanticText, context, itemPath + '.definition', true) && valid;
      valid = localBlockReferences(raw.sourceBlockIds, knownBlocks, context, itemPath + '.sourceBlockIds') && valid;
    }
  }
  return valid;
}

function source(value: unknown, context: Context, path: string): value is LearningPlanSourceV1 {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['sourceId', 'blocks', 'semanticAnalysis'], context, path);
  valid = id(value.sourceId, context, path + '.sourceId') && valid;
  if (!array(value.blocks, learningPlanLimitsV1.blocksPerSource, context, path + '.blocks')) return false;
  const blockIds = new Set<string>();
  for (const [index, raw] of value.blocks.entries()) {
    const blockPath = `${path}.blocks[${index}]`;
    if (!record(raw, context, blockPath)) { valid = false; continue; }
    valid = exactKeys(raw, ['blockId', 'text'], context, blockPath) && valid;
    const validId = id(raw.blockId, context, blockPath + '.blockId');
    valid = validId && valid;
    valid = text(raw.text, learningPlanLimitsV1.sourceBlockText, context, blockPath + '.text') && valid;
    if (validId && blockIds.has(raw.blockId as string)) valid = issue(context, blockPath + '.blockId', 'DUPLICATE_ID', 'Block IDs must be unique within a source.') && valid;
    if (validId) blockIds.add(raw.blockId as string);
  }
  if (value.semanticAnalysis !== undefined)
    valid = semanticAnalysis(value.semanticAnalysis, blockIds, context, path + '.semanticAnalysis') && valid;
  return valid;
}

function collectRequest(value: unknown, context: Context, version: '1'|'2' = learningPlanContractVersion): boolean {
  if (!record(value, context, '$')) return false;
  let valid = exactKeys(value, ['contractVersion', 'task', 'targetLevel', 'topic', 'objective', 'sources'], context, '$');
  if (value.contractVersion !== version) valid = issue(context, '$.contractVersion', 'VERSION', `Expected contract version ${version}.`) && valid;
  if (value.task !== 'learning_plan') valid = issue(context, '$.task', 'DISCRIMINATOR', 'Expected learning_plan.') && valid;
  valid = targetLevel(value.targetLevel, context, '$.targetLevel') && valid;
  valid = text(value.topic, learningPlanLimitsV1.topic, context, '$.topic', version === '1') && valid;
  valid = text(value.objective, learningPlanLimitsV1.objective, context, '$.objective', version === '1') && valid;
  if (version === topicLearningPlanContractVersion) {
    if (!Array.isArray(value.sources) || value.sources.length !== 0)
      valid = issue(context, '$.sources', 'SOURCE_ACCOUNTING', 'A topic-only request must have no sources.') && valid;
    return valid;
  }
  if (!array(value.sources, learningPlanLimitsV1.sources, context, '$.sources', 1)) return false;
  const sourceIds = new Set<string>();
  for (const [index, raw] of value.sources.entries()) {
    const sourcePath = `$.sources[${index}]`;
    const validSource = source(raw, context, sourcePath);
    valid = validSource && valid;
    if (validSource) {
      if (sourceIds.has(raw.sourceId)) valid = issue(context, sourcePath + '.sourceId', 'DUPLICATE_ID', 'Source IDs must be unique.') && valid;
      sourceIds.add(raw.sourceId);
    }
  }
  return valid;
}

function sourceRegistry(request: LearningPlanRequestV1|TopicLearningPlanRequestV2): Map<string, Set<string>> {
  return new Map(request.sources.map(sourceValue => [sourceValue.sourceId, new Set(sourceValue.blocks.map(block => block.blockId))]));
}

function sourceReference(value: unknown, registry: Map<string, Set<string>>, context: Context, path: string): value is LearningPlanSourceReferenceV1 {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['sourceId', 'blockIds'], context, path);
  const validSourceId = id(value.sourceId, context, path + '.sourceId');
  valid = validSourceId && valid;
  const knownBlocks = validSourceId ? registry.get(value.sourceId as string) : undefined;
  if (validSourceId && !knownBlocks) valid = issue(context, path + '.sourceId', 'UNKNOWN_SOURCE', 'Reference must resolve to a source from the validated request.') && valid;
  if (!array(value.blockIds, learningPlanLimitsV1.blockIdsPerReference, context, path + '.blockIds', 1)) return false;
  const seen = new Set<string>();
  for (const [index, blockId] of value.blockIds.entries()) {
    const blockPath = `${path}.blockIds[${index}]`;
    const validBlockId = id(blockId, context, blockPath);
    valid = validBlockId && valid;
    if (validBlockId && seen.has(blockId as string)) valid = issue(context, blockPath, 'DUPLICATE_ID', 'Referenced block IDs must be unique.') && valid;
    if (validBlockId && knownBlocks && !knownBlocks.has(blockId as string)) valid = issue(context, blockPath, 'UNKNOWN_BLOCK', 'Reference must resolve to a block in the named source.') && valid;
    if (validBlockId) seen.add(blockId as string);
  }
  return valid;
}

function provenance(value: unknown, registry: Map<string, Set<string>>, context: Context, path: string): value is LearningPlanProvenanceV1 {
  if (!record(value, context, path)) return false;
  if (value.kind === 'source') {
    let valid = exactKeys(value, ['kind', 'references'], context, path);
    if (!array(value.references, learningPlanLimitsV1.referencesPerBlock, context, path + '.references', 1)) return false;
    const sourceIds = new Set<string>();
    for (const [index, raw] of value.references.entries()) {
      const referencePath = `${path}.references[${index}]`;
      const validReference = sourceReference(raw, registry, context, referencePath);
      valid = validReference && valid;
      if (validReference && sourceIds.has(raw.sourceId)) valid = issue(context, referencePath + '.sourceId', 'DUPLICATE_ID', 'Use one reference group per source.') && valid;
      if (validReference) sourceIds.add(raw.sourceId);
    }
    return valid;
  }
  if (value.kind === 'generated') {
    let valid = exactKeys(value, ['kind', 'disclosure'], context, path);
    if (value.disclosure !== 'generated_without_source') valid = issue(context, path + '.disclosure', 'DISCLOSURE', 'Generated content must carry the fixed generated_without_source disclosure.') && valid;
    return valid;
  }
  return issue(context, path + '.kind', 'DISCRIMINATOR', 'Expected source or generated provenance.');
}

type NotionState = { notionIds: Set<string>; count: number };

function comparableLabel(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Validates the optional, source-bound notions of a plan block. */
function blockNotions(
  value: unknown,
  blockProvenance: unknown,
  titles: readonly unknown[],
  registry: Map<string, Set<string>>,
  notionState: NotionState,
  context: Context,
  path: string,
): boolean {
  if (!array(value, learningPlanLimitsV1.notionsPerBlock, context, path, 1)) return false;
  notionState.count += value.length;
  let valid = true;
  if (notionState.count > learningPlanLimitsV1.notionsPerPlan)
    valid = issue(context, path, 'ARRAY_SIZE', `A plan may propose at most ${learningPlanLimitsV1.notionsPerPlan} notions.`) && valid;

  // Notions are only trustworthy when the enclosing block itself cites exact source blocks.
  const provenanceRecord = blockProvenance && typeof blockProvenance === 'object' ? blockProvenance as RecordValue : undefined;
  if (provenanceRecord?.kind !== 'source')
    return issue(context, path, 'NOTION_WITHOUT_SOURCE', 'Notions are only allowed on blocks with source provenance.');
  const blockCitations = new Map<string, Set<string>>();
  if (Array.isArray(provenanceRecord.references)) for (const rawReference of provenanceRecord.references) {
    if (!rawReference || typeof rawReference !== 'object') continue;
    const { sourceId, blockIds } = rawReference as RecordValue;
    if (typeof sourceId !== 'string' || !Array.isArray(blockIds)) continue;
    const cited = blockCitations.get(sourceId) ?? new Set<string>();
    for (const blockId of blockIds) if (typeof blockId === 'string') cited.add(blockId);
    blockCitations.set(sourceId, cited);
  }
  const forbiddenLabels = new Set(titles.filter((title): title is string => typeof title === 'string').map(comparableLabel));
  const labels = new Set<string>();

  for (const [index, raw] of value.entries()) {
    const notionPath = `${path}[${index}]`;
    if (!record(raw, context, notionPath)) { valid = false; continue; }
    valid = exactKeys(raw, ['notionId', 'label', 'definition', 'references'], context, notionPath) && valid;
    const validId = id(raw.notionId, context, notionPath + '.notionId');
    valid = validId && valid;
    if (validId && notionState.notionIds.has(raw.notionId as string))
      valid = issue(context, notionPath + '.notionId', 'DUPLICATE_ID', 'Notion IDs must be globally unique.') && valid;
    if (validId) notionState.notionIds.add(raw.notionId as string);
    const validLabel = text(raw.label, learningPlanLimitsV1.title, context, notionPath + '.label');
    valid = validLabel && valid;
    if (validLabel) {
      const comparable = comparableLabel(raw.label as string);
      if (forbiddenLabels.has(comparable))
        valid = issue(context, notionPath + '.label', 'NOTION_LABEL_IS_TITLE', 'A notion label must not merely repeat the block or module title.') && valid;
      if (labels.has(comparable))
        valid = issue(context, notionPath + '.label', 'DUPLICATE_NOTION', 'Notion labels must be unique within a block.') && valid;
      labels.add(comparable);
    }
    valid = text(raw.definition, learningPlanLimitsV1.semanticText, context, notionPath + '.definition', true) && valid;
    if (!array(raw.references, learningPlanLimitsV1.referencesPerBlock, context, notionPath + '.references', 1)) { valid = false; continue; }
    const sourceIds = new Set<string>();
    for (const [referenceIndex, rawReference] of raw.references.entries()) {
      const referencePath = `${notionPath}.references[${referenceIndex}]`;
      const validReference = sourceReference(rawReference, registry, context, referencePath);
      valid = validReference && valid;
      if (!validReference) continue;
      if (sourceIds.has(rawReference.sourceId)) valid = issue(context, referencePath + '.sourceId', 'DUPLICATE_ID', 'Use one reference group per source.') && valid;
      sourceIds.add(rawReference.sourceId);
      const cited = blockCitations.get(rawReference.sourceId);
      for (const [blockIndex, blockId] of rawReference.blockIds.entries())
        if (!cited?.has(blockId))
          valid = issue(context, `${referencePath}.blockIds[${blockIndex}]`, 'NOTION_REFERENCE_OUTSIDE_BLOCK', 'A notion may only cite source blocks already cited by its plan block.') && valid;
    }
  }
  return valid;
}

function planBlock(
  value: unknown,
  registry: Map<string, Set<string>>,
  context: Context,
  path: string,
  moduleTitle: unknown,
  notionState: NotionState,
): value is LearningPlanBlockV1 {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['blockId', 'title', 'learningObjective', 'provenance', 'notions'], context, path);
  valid = id(value.blockId, context, path + '.blockId') && valid;
  valid = text(value.title, learningPlanLimitsV1.title, context, path + '.title') && valid;
  valid = text(value.learningObjective, learningPlanLimitsV1.objective, context, path + '.learningObjective') && valid;
  valid = provenance(value.provenance, registry, context, path + '.provenance') && valid;
  if (value.notions !== undefined)
    valid = blockNotions(value.notions, value.provenance, [value.title, moduleTitle], registry, notionState, context, path + '.notions') && valid;
  return valid;
}

function module(
  value: unknown,
  registry: Map<string, Set<string>>,
  context: Context,
  path: string,
  planBlockIds: Set<string>,
  notionState: NotionState,
): value is LearningPlanModuleV1 {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['moduleId', 'title', 'blocks'], context, path);
  valid = id(value.moduleId, context, path + '.moduleId') && valid;
  valid = text(value.title, learningPlanLimitsV1.title, context, path + '.title') && valid;
  if (!array(value.blocks, learningPlanLimitsV1.blocksPerModule, context, path + '.blocks', 1)) return false;
  for (const [index, raw] of value.blocks.entries()) {
    const blockPath = `${path}.blocks[${index}]`;
    const validBlock = planBlock(raw, registry, context, blockPath, value.title, notionState);
    valid = validBlock && valid;
    if (validBlock && planBlockIds.has(raw.blockId)) valid = issue(context, blockPath + '.blockId', 'DUPLICATE_ID', 'Plan block IDs must be globally unique.') && valid;
    if (validBlock) planBlockIds.add(raw.blockId);
  }
  return valid;
}

function warning(value: unknown, registry: Map<string, Set<string>>, context: Context, path: string): value is LearningPlanWarningV1 {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['code', 'message', 'sourceId'], context, path);
  if (typeof value.code !== 'string' || !warningCodes.has(value.code)) valid = issue(context, path + '.code', 'ENUM', 'Unknown warning code.') && valid;
  valid = text(value.message, learningPlanLimitsV1.message, context, path + '.message') && valid;
  if (value.sourceId !== undefined) {
    const validSource = id(value.sourceId, context, path + '.sourceId');
    valid = validSource && valid;
    if (validSource && !registry.has(value.sourceId as string)) valid = issue(context, path + '.sourceId', 'UNKNOWN_SOURCE', 'Warning source must exist in the validated request.') && valid;
  }
  if ((value.code === 'SOURCE_UNUSED' || value.code === 'SOURCE_PARTIAL' || value.code === 'SOURCE_UNUSABLE') && value.sourceId === undefined)
    valid = issue(context, path + '.sourceId', 'REQUIRED', 'Source warning codes require a sourceId.') && valid;
  return valid;
}

function unusableSource(value: unknown, registry: Map<string, Set<string>>, context: Context, path: string): value is LearningPlanUnusableSourceV1 {
  if (!record(value, context, path)) return false;
  let valid = exactKeys(value, ['sourceId', 'reason', 'message'], context, path);
  const validSource = id(value.sourceId, context, path + '.sourceId');
  valid = validSource && valid;
  if (validSource && !registry.has(value.sourceId as string)) valid = issue(context, path + '.sourceId', 'UNKNOWN_SOURCE', 'Unusable source must exist in the validated request.') && valid;
  if (typeof value.reason !== 'string' || !unusableReasons.has(value.reason)) valid = issue(context, path + '.reason', 'ENUM', 'Unknown unusable-source reason.') && valid;
  valid = text(value.message, learningPlanLimitsV1.message, context, path + '.message') && valid;
  return valid;
}

function notionLinks(value: unknown, ids: ReadonlySet<string>, context: Context): boolean {
  const path = '$.notionLinks';
  if (!array(value, learningPlanLimitsV1.notionLinksPerPlan, context, path, 1)) return false;
  const pairs = new Set<string>();
  let valid = true;
  for (const [index, raw] of value.entries()) {
    const linkPath = `${path}[${index}]`;
    if (!record(raw, context, linkPath)) { valid = false; continue; }
    valid = exactKeys(raw, ['fromNotionId', 'toNotionId'], context, linkPath) && valid;
    const from = id(raw.fromNotionId, context, linkPath + '.fromNotionId');
    const to = id(raw.toNotionId, context, linkPath + '.toNotionId');
    valid = from && to && valid;
    if (!from || !to) continue;
    const a=raw.fromNotionId as string,b=raw.toNotionId as string;
    if (a===b) valid = issue(context, linkPath, 'SELF_LINK', 'A notion cannot link to itself.') && valid;
    if (!ids.has(a) || !ids.has(b))
      valid = issue(context, linkPath, 'UNKNOWN_NOTION', 'Both endpoints must reference notions proposed in this plan.') && valid;
    const pair = JSON.stringify([a,b].sort());
    if (pairs.has(pair)) valid = issue(context, linkPath, 'DUPLICATE_NOTION_LINK', 'A connection may appear once in either direction.') && valid;
    pairs.add(pair);
  }
  return valid;
}

function notionTags(value: unknown, ids: ReadonlySet<string>, context: Context): boolean {
  const path='$.notionTags';
  if(!array(value,learningPlanLimitsV1.notionTagsPerPlan,context,path,1))return false;
  const seen=new Set<string>();
  let valid=true;
  for(const [index,raw] of value.entries()){
    const itemPath=`${path}[${index}]`;
    if(!record(raw,context,itemPath)){valid=false;continue;}
    valid=exactKeys(raw,['notionId','label','context'],context,itemPath)&&valid;
    const validId=id(raw.notionId,context,itemPath+'.notionId');
    const validLabel=text(raw.label,learningPlanLimitsV1.notionTagLabel,context,itemPath+'.label');
    const validContext=text(raw.context,learningPlanLimitsV1.notionTagContext,context,itemPath+'.context');
    valid=validId&&validLabel&&validContext&&valid;
    if(validId&&!ids.has(raw.notionId as string))
      valid=issue(context,itemPath+'.notionId','UNKNOWN_NOTION','A tag must target a notion proposed in this plan.')&&valid;
    if(!validId||!validLabel||!validContext)continue;
    if(/[\r\n\t]/u.test(raw.label as string))
      valid=issue(context,itemPath+'.label','FORMAT','A tag label must be on one line.')&&valid;
    const key=JSON.stringify([raw.notionId,comparableLabel(raw.label as string),comparableLabel(raw.context as string)]);
    if(seen.has(key))valid=issue(context,itemPath,'DUPLICATE_NOTION_TAG','A tag with the same meaning may appear once per notion.')&&valid;
    seen.add(key);
  }
  return valid;
}

function collectResult(value: unknown, request: LearningPlanRequestV1|TopicLearningPlanRequestV2, context: Context): boolean {
  if (!record(value, context, '$')) return false;
  const registry = sourceRegistry(request);
  const keys=['contractVersion', 'kind', 'targetLevel', 'title', 'modules', 'warnings', 'unusableSources'];
  if(request.contractVersion===learningPlanContractVersion)keys.push('notionLinks','notionTags');
  let valid = exactKeys(value, keys, context, '$');
  if (value.contractVersion !== request.contractVersion) valid = issue(context, '$.contractVersion', 'VERSION', `Expected contract version ${request.contractVersion}.`) && valid;
  if (value.kind !== 'learning_plan') valid = issue(context, '$.kind', 'DISCRIMINATOR', 'Expected learning_plan.') && valid;
  valid = targetLevel(value.targetLevel, context, '$.targetLevel') && valid;
  if (value.targetLevel !== request.targetLevel) valid = issue(context, '$.targetLevel', 'TARGET_LEVEL_MISMATCH', 'Result targetLevel must equal the validated request targetLevel.') && valid;
  valid = text(value.title, learningPlanLimitsV1.title, context, '$.title') && valid;
  if (!array(value.modules, learningPlanLimitsV1.modules, context, '$.modules', 1)) return false;
  const moduleIds = new Set<string>();
  const planBlockIds = new Set<string>();
  const notionState: NotionState = { notionIds: new Set<string>(), count: 0 };
  for (const [index, raw] of value.modules.entries()) {
    const modulePath = `$.modules[${index}]`;
    const validModule = module(raw, registry, context, modulePath, planBlockIds, notionState);
    valid = validModule && valid;
    if (validModule && moduleIds.has(raw.moduleId)) valid = issue(context, modulePath + '.moduleId', 'DUPLICATE_ID', 'Module IDs must be unique.') && valid;
    if (validModule) moduleIds.add(raw.moduleId);
  }
  if (request.contractVersion===learningPlanContractVersion && value.notionLinks!==undefined)
    valid = notionLinks(value.notionLinks,notionState.notionIds,context) && valid;
  if(request.contractVersion===learningPlanContractVersion&&value.notionTags!==undefined)
    valid=notionTags(value.notionTags,notionState.notionIds,context)&&valid;
  if (!array(value.warnings, learningPlanLimitsV1.warnings, context, '$.warnings')) return false;
  for (const [index, raw] of value.warnings.entries()) valid = warning(raw, registry, context, `$.warnings[${index}]`) && valid;
  if (!array(value.unusableSources, learningPlanLimitsV1.sources, context, '$.unusableSources')) return false;
  const unusableIds = new Set<string>();
  for (const [index, raw] of value.unusableSources.entries()) {
    const sourcePath = `$.unusableSources[${index}]`;
    const validUnusable = unusableSource(raw, registry, context, sourcePath);
    valid = validUnusable && valid;
    if (validUnusable && unusableIds.has(raw.sourceId)) valid = issue(context, sourcePath + '.sourceId', 'DUPLICATE_ID', 'Each unusable source may appear once.') && valid;
    if (validUnusable) unusableIds.add(raw.sourceId);
  }

  const citedIds = new Set<string>();
  if (Array.isArray(value.modules)) for (const rawModule of value.modules) {
    if (!rawModule || typeof rawModule !== 'object' || !Array.isArray((rawModule as RecordValue).blocks)) continue;
    for (const rawBlock of (rawModule as RecordValue).blocks as unknown[]) {
      if (!rawBlock || typeof rawBlock !== 'object') continue;
      const rawProvenance = (rawBlock as RecordValue).provenance;
      if (!rawProvenance || typeof rawProvenance !== 'object' || (rawProvenance as RecordValue).kind !== 'source' || !Array.isArray((rawProvenance as RecordValue).references)) continue;
      for (const rawReference of (rawProvenance as RecordValue).references as unknown[])
        if (rawReference && typeof rawReference === 'object' && typeof (rawReference as RecordValue).sourceId === 'string') citedIds.add((rawReference as RecordValue).sourceId as string);
    }
  }
  const unusedIds = new Set((value.warnings as unknown[]).flatMap(raw =>
    raw && typeof raw === 'object' && (raw as RecordValue).code === 'SOURCE_UNUSED' && typeof (raw as RecordValue).sourceId === 'string'
      ? [(raw as RecordValue).sourceId as string] : []));
  const unusedCounts = new Map<string, number>();
  const unusableWarningIds = new Set<string>();
  const partialWarningIds = new Set<string>();
  for (const raw of value.warnings as unknown[]) {
    if (!raw || typeof raw !== 'object' || typeof (raw as RecordValue).sourceId !== 'string') continue;
    const sourceId = (raw as RecordValue).sourceId as string;
    if ((raw as RecordValue).code === 'SOURCE_UNUSED') unusedCounts.set(sourceId, (unusedCounts.get(sourceId) ?? 0) + 1);
    if ((raw as RecordValue).code === 'SOURCE_UNUSABLE') unusableWarningIds.add(sourceId);
    if ((raw as RecordValue).code === 'SOURCE_PARTIAL') partialWarningIds.add(sourceId);
  }
  for (const requestSource of request.sources) {
    const sourceId = requestSource.sourceId;
    const cited = citedIds.has(sourceId);
    const unusable = unusableIds.has(sourceId);
    const unused = unusedIds.has(sourceId);
    const states = Number(cited) + Number(unusable) + Number(unused);
    if (states !== 1) valid = issue(context, '$', 'SOURCE_ACCOUNTING', `Source ${requestSource.sourceId} must be exactly one of cited, unusable or explicitly SOURCE_UNUSED.`) && valid;
    if ((unusedCounts.get(sourceId) ?? 0) > 1)
      valid = issue(context, '$.warnings', 'DUPLICATE_WARNING', `Source ${sourceId} may have only one SOURCE_UNUSED warning.`) && valid;
    if (unusableWarningIds.has(sourceId) && !unusable)
      valid = issue(context, '$.warnings', 'WARNING_CLASSIFICATION', `SOURCE_UNUSABLE requires source ${sourceId} to be listed in unusableSources.`) && valid;
    if (partialWarningIds.has(sourceId) && !cited)
      valid = issue(context, '$.warnings', 'WARNING_CLASSIFICATION', `SOURCE_PARTIAL requires source ${sourceId} to be cited.`) && valid;
    if (requestSource.blocks.length === 0 && !unusable)
      valid = issue(context, '$.unusableSources', 'EMPTY_SOURCE', `Source ${requestSource.sourceId} has no blocks and must be unusable.`) && valid;
  }
  return valid;
}

export function parseLearningPlanRequestV1(value: unknown): LearningPlanRequestV1 {
  const snapshot = jsonSnapshot(value, learningPlanLimitsV1.requestBytes);
  const context: Context = { issues: [] };
  if (!collectRequest(snapshot, context)) throw new LearningPlanValidationError(context.issues);
  return snapshot as LearningPlanRequestV1;
}

export function parseLearningPlanResultV1(value: unknown, requestValue: unknown): LearningPlanResultV1 {
  const request = parseLearningPlanRequestV1(requestValue);
  const snapshot = jsonSnapshot(value, learningPlanLimitsV1.resultBytes);
  const context: Context = { issues: [] };
  if (!collectResult(snapshot, request, context)) throw new LearningPlanValidationError(context.issues);
  return snapshot as LearningPlanResultV1;
}

export function parseTopicLearningPlanRequestV2(value: unknown): TopicLearningPlanRequestV2 {
  const snapshot = jsonSnapshot(value, 8_192);
  const context: Context = { issues: [] };
  if (!collectRequest(snapshot, context, topicLearningPlanContractVersion)) throw new LearningPlanValidationError(context.issues);
  return snapshot as TopicLearningPlanRequestV2;
}

export function parseTopicLearningPlanResultV2(value: unknown, requestValue: unknown): TopicLearningPlanResultV2 {
  const request = parseTopicLearningPlanRequestV2(requestValue);
  const snapshot = jsonSnapshot(value, learningPlanLimitsV1.resultBytes);
  const context: Context = { issues: [] };
  if (!collectResult(snapshot, request, context)) throw new LearningPlanValidationError(context.issues);
  return snapshot as TopicLearningPlanResultV2;
}

/** Validates both sides of the boundary around an injected, side-effect-free-from-this-package generator. */
export async function generateLearningPlanV1(generator: LearningPlanGeneratorV1, requestValue: unknown): Promise<LearningPlanResultV1> {
  const authoritativeRequest = parseLearningPlanRequestV1(requestValue);
  const generatorRequest = parseLearningPlanRequestV1(authoritativeRequest);
  const result = await generator.generate(generatorRequest);
  return parseLearningPlanResultV1(result, authoritativeRequest);
}
