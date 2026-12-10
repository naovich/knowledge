import { isProxy } from 'node:util/types';

import {
  learningPlanContractVersion,
  topicLearningPlanContractVersion,
  parseTopicLearningPlanRequestV2,
  parseTopicLearningPlanResultV2,
  type TopicLearningPlanRequestV2,
  type TopicLearningPlanResultV2,
  learningPlanLimitsV1,
  LearningPlanValidationError,
  parseLearningPlanRequestV1,
  parseLearningPlanResultV1,
  type LearningPlanRequestV1,
  type LearningPlanResultV1,
  type LearningPlanSemanticAnalysisV1,
  type LearningPlanTargetLevel,
} from '@knowledge/s3-learning-plan-contract';

export type LearningPlanSelection = {
  sourceIds: string[];
  targetLevel: LearningPlanTargetLevel;
};

export type PersistedPreparedSourceSnapshot = {
  sourceId: string;
  preparedVersion: string;
  fullText: string;
  blocks: Array<{
    blockId: string;
    text: string;
    fullTextRange: { start: number; end: number; unit: 'character'; format: 'plain' };
  }>;
};

/**
 * This is deliberately narrower than the complete S2 cache. The integration
 * loader may return it only after the existing S2 cache validation has passed.
 */
export type ValidatedS2MockArtifacts = {
  validated: true;
  executionMode: 'mock';
  sourceId: string;
  preparedVersion: string;
  summary?: { text: string; sourceBlockIds: string[] };
  conceptCandidates?: Array<{ label: string; definition?: string; sourceBlockIds: string[] }>;
};

export type S3LearningPlanTransport = {
  contextualize(request: LearningPlanRequestV1, signal: AbortSignal): Promise<unknown>;
};

export type S3LearningPlanBridgeDependencies = {
  loadSource(sourceId: string): Promise<PersistedPreparedSourceSnapshot | null>;
  loadMockSemantic(sourceId: string, preparedVersion: string): Promise<ValidatedS2MockArtifacts | null>;
  transport: S3LearningPlanTransport;
  timeoutMs: number;
};

export type MockLearningPlanProposal = {
  executionMode: 'mock';
  disclosure: 'S3 mock — not AI';
  sourceVersions: Array<{ sourceId: string; preparedVersion: string }>;
  result: LearningPlanResultV1;
};

export type ModelLearningPlanProposal = Omit<MockLearningPlanProposal, 'executionMode' | 'disclosure'> & {
  executionMode: 'model';
  disclosure: 'S3 model — read-only preview';
};

export type S3LearningPlanBridgeErrorCode =
  | 'INVALID_SELECTION'
  | 'INVALID_PERSISTED_SOURCE'
  | 'INVALID_MOCK_ARTIFACT'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_CHANGED'
  | 'S3_TIMEOUT'
  | 'S3_UNAVAILABLE'
  | 'S3_INVALID_RESPONSE';

export class S3LearningPlanBridgeError extends Error {
  readonly code: S3LearningPlanBridgeErrorCode;
  readonly cause?: unknown;

  constructor(code: S3LearningPlanBridgeErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'S3LearningPlanBridgeError';
    this.code = code;
    this.cause = cause;
  }
}

export class S3TransportInvalidResponseError extends Error {}
export class S3TransportUnavailableError extends Error {}
/** S3 itself reported that the model missed its own deadline (HTTP 504). */
export class S3TransportTimeoutError extends Error {}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const versionPattern = /^[a-f0-9]{64}$/u;
const targetLevels = new Set<LearningPlanTargetLevel>(['beginner', 'intermediate', 'advanced', 'expert']);
const forbiddenCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function bridgeError(code: S3LearningPlanBridgeErrorCode, message: string, cause?: unknown): never {
  throw new S3LearningPlanBridgeError(code, message, cause);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || isProxy(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function dataProperty(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
    bridgeError('INVALID_SELECTION', 'Selection fields must be ordinary JSON data properties.');
  return descriptor.value;
}

function parseSelection(value: unknown): LearningPlanSelection {
  if (!isPlainRecord(value)) bridgeError('INVALID_SELECTION', 'Expected a plain learning-plan selection.');
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string') || keys.length !== 2 ||
    !keys.includes('sourceIds') || !keys.includes('targetLevel'))
    bridgeError('INVALID_SELECTION', 'Only sourceIds and targetLevel are accepted from the client.');

  const rawIds = dataProperty(value, 'sourceIds');
  const targetLevel = dataProperty(value, 'targetLevel');
  if (!Array.isArray(rawIds) || isProxy(rawIds) || rawIds.length < 1 || rawIds.length > learningPlanLimitsV1.sources)
    bridgeError('INVALID_SELECTION', `Select between 1 and ${learningPlanLimitsV1.sources} sources.`);
  if (!targetLevels.has(targetLevel as LearningPlanTargetLevel))
    bridgeError('INVALID_SELECTION', 'Target level must be beginner, intermediate, advanced or expert.');

  const sourceIds: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < rawIds.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(rawIds, String(index));
    const sourceId = descriptor && descriptor.enumerable && 'value' in descriptor ? descriptor.value : undefined;
    if (typeof sourceId !== 'string' || !idPattern.test(sourceId))
      bridgeError('INVALID_SELECTION', `sourceIds[${index}] is not a valid opaque source ID.`);
    if (seen.has(sourceId)) bridgeError('INVALID_SELECTION', 'Selected source IDs must be unique.');
    sourceIds.push(sourceId);
    seen.add(sourceId);
  }
  return { sourceIds, targetLevel: targetLevel as LearningPlanTargetLevel };
}

function contractText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum && value === value.trim() &&
    value.isWellFormed() && !forbiddenCharacters.test(value);
}

function validateSourceSnapshot(snapshot: unknown, selectedSourceId: string): PersistedPreparedSourceSnapshot {
  if (!isPlainRecord(snapshot) || snapshot.sourceId !== selectedSourceId ||
    typeof snapshot.preparedVersion !== 'string' || !versionPattern.test(snapshot.preparedVersion) ||
    typeof snapshot.fullText !== 'string' || !Array.isArray(snapshot.blocks) ||
    snapshot.blocks.length > learningPlanLimitsV1.blocksPerSource)
    bridgeError('INVALID_PERSISTED_SOURCE', `Persisted preparation for ${selectedSourceId} is invalid or unversioned.`);

  const blocks: PersistedPreparedSourceSnapshot['blocks'] = [];
  const seen = new Set<string>();
  for (const [index, raw] of snapshot.blocks.entries()) {
    if (!isPlainRecord(raw) || typeof raw.blockId !== 'string' || !idPattern.test(raw.blockId) || seen.has(raw.blockId) ||
      !contractText(raw.text, learningPlanLimitsV1.sourceBlockText) || !isPlainRecord(raw.fullTextRange))
      bridgeError('INVALID_PERSISTED_SOURCE', `Persisted block ${index} for ${selectedSourceId} is invalid.`);
    const range = raw.fullTextRange;
    if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
      (range.start as number) < 0 || (range.end as number) <= (range.start as number) ||
      (range.end as number) > snapshot.fullText.length || range.unit !== 'character' || range.format !== 'plain' ||
      snapshot.fullText.slice(range.start as number, range.end as number) !== raw.text)
      bridgeError('INVALID_PERSISTED_SOURCE', `Persisted offsets for ${selectedSourceId}/${raw.blockId} do not match its stored text.`);
    blocks.push({
      blockId: raw.blockId,
      text: raw.text,
      fullTextRange: {
        start: range.start as number,
        end: range.end as number,
        unit: 'character',
        format: 'plain',
      },
    });
    seen.add(raw.blockId);
  }
  return {
    sourceId: selectedSourceId,
    preparedVersion: snapshot.preparedVersion,
    fullText: snapshot.fullText,
    blocks,
  };
}

function checkedReferences(value: unknown, blockIds: Set<string>, sourceId: string): string[] {
  if (!Array.isArray(value) || value.length > learningPlanLimitsV1.blockIdsPerReference)
    bridgeError('INVALID_MOCK_ARTIFACT', `Mock S2 references for ${sourceId} are invalid.`);
  const references: string[] = [];
  const seen = new Set<string>();
  for (const blockId of value) {
    if (typeof blockId !== 'string' || !blockIds.has(blockId))
      bridgeError('INVALID_MOCK_ARTIFACT', `Mock S2 references escape the current preparation for ${sourceId}.`);
    if (!seen.has(blockId)) references.push(blockId);
    seen.add(blockId);
  }
  return references;
}

function projectMockSemantic(
  raw: unknown,
  source: PersistedPreparedSourceSnapshot,
): LearningPlanSemanticAnalysisV1 | undefined {
  if (raw === null) return undefined;
  if (!isPlainRecord(raw) || raw.validated !== true || raw.executionMode !== 'mock' ||
    raw.sourceId !== source.sourceId || raw.preparedVersion !== source.preparedVersion)
    bridgeError('INVALID_MOCK_ARTIFACT', `Only validated mock S2 artifacts for the current ${source.sourceId} preparation may be reused.`);

  const blockIds = new Set(source.blocks.map(block => block.blockId));
  const semantic: LearningPlanSemanticAnalysisV1 = {};
  if (raw.summary !== undefined) {
    if (!isPlainRecord(raw.summary)) bridgeError('INVALID_MOCK_ARTIFACT', `Mock S2 summary for ${source.sourceId} is invalid.`);
    const references = checkedReferences(raw.summary.sourceBlockIds, blockIds, source.sourceId);
    if (references.length && contractText(raw.summary.text, learningPlanLimitsV1.semanticText))
      semantic.summary = { text: raw.summary.text, sourceBlockIds: references };
  }
  if (raw.conceptCandidates !== undefined) {
    if (!Array.isArray(raw.conceptCandidates) || raw.conceptCandidates.length > learningPlanLimitsV1.semanticItemsPerSource)
      bridgeError('INVALID_MOCK_ARTIFACT', `Mock S2 concepts for ${source.sourceId} are invalid.`);
    const candidates: NonNullable<LearningPlanSemanticAnalysisV1['conceptCandidates']> = [];
    for (const item of raw.conceptCandidates) {
      if (!isPlainRecord(item) || !contractText(item.label, learningPlanLimitsV1.title) ||
        (item.definition !== undefined && !contractText(item.definition, learningPlanLimitsV1.semanticText)))
        bridgeError('INVALID_MOCK_ARTIFACT', `Mock S2 concept for ${source.sourceId} is invalid.`);
      const references = checkedReferences(item.sourceBlockIds, blockIds, source.sourceId);
      if (references.length) candidates.push({
        label: item.label,
        ...(typeof item.definition === 'string' ? { definition: item.definition } : {}),
        sourceBlockIds: references,
      });
    }
    if (candidates.length) semantic.conceptCandidates = candidates;
  }
  return Object.keys(semantic).length ? semantic : undefined;
}

async function withTimeout<T>(timeoutMs: number, action: (signal: AbortSignal) => Promise<T>, external?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const forward = () => controller.abort(new Error('S3 request abandoned by the client'));
  if (external?.aborted) throw new Error('S3 request abandoned by the client');
  external?.addEventListener('abort', forward, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('S3 timeout'));
  }, timeoutMs);
  const timeout = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  try {
    return await Promise.race([action(controller.signal), timeout]);
  } catch (error) {
    if (timedOut) bridgeError('S3_TIMEOUT', 'The configured S3 service did not answer before the timeout.', error);
    throw error;
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', forward);
  }
}

type PlanMode = 'mock' | 'model';
type ProposalInMode<M extends PlanMode> = M extends 'mock' ? MockLearningPlanProposal : ModelLearningPlanProposal;

export function makeS3LearningPlanBridge(dependencies: S3LearningPlanBridgeDependencies) {
  return makeValidatedLearningPlanBridge(dependencies, 'mock');
}

export function makeS3ModelLearningPlanBridge(dependencies: Omit<S3LearningPlanBridgeDependencies,'loadMockSemantic'>) {
  return makeValidatedLearningPlanBridge({...dependencies, async loadMockSemantic() { return null; }}, 'model');
}

function makeValidatedLearningPlanBridge<M extends PlanMode>(dependencies:S3LearningPlanBridgeDependencies, mode:M) {
  if (!Number.isSafeInteger(dependencies.timeoutMs) || dependencies.timeoutMs < 1 || dependencies.timeoutMs > 180_000)
    throw new Error('S3 bridge timeout must be between 1 and 180000 milliseconds.');

  return {
    async generate(selectionValue: unknown, abandoned?: AbortSignal): Promise<ProposalInMode<M>> {
      const selection = parseSelection(selectionValue);
      const sources: PersistedPreparedSourceSnapshot[] = [];
      for (const sourceId of selection.sourceIds) {
        let loaded: PersistedPreparedSourceSnapshot | null;
        try { loaded = await dependencies.loadSource(sourceId); }
        catch (error) { bridgeError('SOURCE_UNAVAILABLE', `Selected source ${sourceId} could not be loaded.`, error); }
        if (!loaded) bridgeError('SOURCE_UNAVAILABLE', `Selected source ${sourceId} is no longer available.`);
        sources.push(validateSourceSnapshot(loaded, sourceId));
      }

      const requestSources: LearningPlanRequestV1['sources'] = [];
      for (const source of sources) {
        let artifact: ValidatedS2MockArtifacts | null;
        try { artifact = await dependencies.loadMockSemantic(source.sourceId, source.preparedVersion); }
        catch (error) { bridgeError('INVALID_MOCK_ARTIFACT', `Mock S2 artifacts for ${source.sourceId} could not be validated.`, error); }
        const semanticAnalysis = projectMockSemantic(artifact, source);
        requestSources.push({
          sourceId: source.sourceId,
          blocks: source.blocks.map(({ blockId, text }) => ({ blockId, text })),
          ...(semanticAnalysis ? { semanticAnalysis } : {}),
        });
      }

      let authoritativeRequest: LearningPlanRequestV1;
      try {
        authoritativeRequest = parseLearningPlanRequestV1({
          contractVersion: learningPlanContractVersion,
          task: 'learning_plan',
          targetLevel: selection.targetLevel,
          sources: requestSources,
        });
      } catch (error) {
        bridgeError('INVALID_PERSISTED_SOURCE', 'Persisted selected context exceeds or violates the S3 v1 contract.', error);
      }

      let payload: unknown;
      try {
        const transportRequest = parseLearningPlanRequestV1(authoritativeRequest);
        payload = await withTimeout(dependencies.timeoutMs, signal => dependencies.transport.contextualize(transportRequest, signal), abandoned);
      } catch (error) {
        if (error instanceof S3LearningPlanBridgeError) throw error;
        if (abandoned?.aborted) bridgeError('S3_UNAVAILABLE', 'The client stopped waiting for S3.', error);
        // Operator diagnostic: the transport message carries only an HTTP status and a stable code.
        if (mode === 'model') console.error('S3 model plan request failed: ' + (error instanceof Error ? error.message : typeof error));
        if (error instanceof S3TransportTimeoutError)
          bridgeError('S3_TIMEOUT', 'The model did not answer before the S3 deadline.', error);
        if (error instanceof S3TransportInvalidResponseError)
          bridgeError('S3_INVALID_RESPONSE', 'The configured S3 service returned an unreadable response.', error);
        bridgeError('S3_UNAVAILABLE', 'The configured S3 service is unavailable.', error);
      }

      let result: LearningPlanResultV1;
      try { result = parseLearningPlanResultV1(payload, authoritativeRequest); }
      catch (error) {
        if (error instanceof LearningPlanValidationError)
          bridgeError('S3_INVALID_RESPONSE', 'The S3 response failed v1 target-level, provenance or bounds validation.', error);
        throw error;
      }

      for (const submitted of sources) {
        let current: PersistedPreparedSourceSnapshot | null;
        try { current = await dependencies.loadSource(submitted.sourceId); }
        catch (error) { bridgeError('SOURCE_CHANGED', `Source ${submitted.sourceId} could not be rechecked after S3 returned.`, error); }
        if (!current) bridgeError('SOURCE_CHANGED', `Source ${submitted.sourceId} was removed while S3 was running.`);
        const checked = validateSourceSnapshot(current, submitted.sourceId);
        if (checked.preparedVersion !== submitted.preparedVersion)
          bridgeError('SOURCE_CHANGED', `Source ${submitted.sourceId} changed while S3 was running; retry with the current preparation.`);
      }

      return {
        executionMode: mode,
        disclosure: mode === 'mock' ? 'S3 mock — not AI' : 'S3 model — read-only preview',
        sourceVersions: sources.map(({ sourceId, preparedVersion }) => ({ sourceId, preparedVersion })),
        result,
      } as ProposalInMode<M>;
    },
  };
}

/**
 * Knowledge-side bounds for a topic-only request. They are deliberately tighter
 * than the v1 contract limits (topic 500, objective 4000).
 */
export const topicPlanInputLimits = Object.freeze({
  topicMin: 3,
  topicMax: 200,
  objectiveMin: 10,
  objectiveMax: 1_000,
});

export type TopicLearningPlanInput = {
  topic: string;
  objective: string;
  targetLevel: LearningPlanTargetLevel;
};

export type MockTopicLearningPlanProposal = {
  executionMode: 'mock';
  disclosure: 'S3 mock — not AI';
  input: TopicLearningPlanInput;
  result: TopicLearningPlanResultV2;
};
export type ModelTopicLearningPlanProposal = Omit<MockTopicLearningPlanProposal, 'executionMode'|'disclosure'> & {
  executionMode: 'model';
  disclosure: 'S3 model — read-only preview';
};

export type S3TopicLearningPlanBridgeErrorCode =
  | 'INVALID_TOPIC_REQUEST'
  | 'S3_TIMEOUT'
  | 'S3_UNAVAILABLE'
  | 'S3_INVALID_RESPONSE';

export class S3TopicLearningPlanBridgeError extends Error {
  readonly code: S3TopicLearningPlanBridgeErrorCode;
  readonly cause?: unknown;

  constructor(code: S3TopicLearningPlanBridgeErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'S3TopicLearningPlanBridgeError';
    this.code = code;
    this.cause = cause;
  }
}

function topicError(code: S3TopicLearningPlanBridgeErrorCode, message: string, cause?: unknown): never {
  throw new S3TopicLearningPlanBridgeError(code, message, cause);
}

// Code points rather than a regex literal so the line/paragraph separators stay visible ASCII.
const lineBreakCodePoints = new Set([0x0a, 0x0d, 0x2028, 0x2029]);
const hasLineBreak = (value: string) => [...value].some(character => lineBreakCodePoints.has(character.codePointAt(0)!));

function topicField(record: Record<string, unknown>, key: string, minimum: number, maximum: number, singleLine: boolean): string {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  const value = descriptor && descriptor.enumerable && 'value' in descriptor ? descriptor.value : undefined;
  if (typeof value !== 'string' || value !== value.trim() || value.length < minimum || value.length > maximum ||
    !value.isWellFormed() || forbiddenCharacters.test(value) || (singleLine && hasLineBreak(value)))
    topicError('INVALID_TOPIC_REQUEST', `${key} must be trimmed text between ${minimum} and ${maximum} characters.`);
  return value;
}

/** Strictly reads the only three fields a client may send for a topic-only plan. */
export function parseTopicLearningPlanInput(value: unknown): TopicLearningPlanInput {
  if (!isPlainRecord(value)) topicError('INVALID_TOPIC_REQUEST', 'Expected a plain topic-plan request.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 3 || keys.some(key => typeof key !== 'string' || !['topic', 'objective', 'targetLevel'].includes(key)))
    topicError('INVALID_TOPIC_REQUEST', 'Only topic, objective and targetLevel are accepted; sources and content are refused.');
  const descriptor = Object.getOwnPropertyDescriptor(value, 'targetLevel');
  const targetLevel = descriptor && descriptor.enumerable && 'value' in descriptor ? descriptor.value : undefined;
  if (!targetLevels.has(targetLevel as LearningPlanTargetLevel))
    topicError('INVALID_TOPIC_REQUEST', 'Target level must be beginner, intermediate, advanced or expert.');
  return {
    topic: topicField(value, 'topic', topicPlanInputLimits.topicMin, topicPlanInputLimits.topicMax, true),
    objective: topicField(value, 'objective', topicPlanInputLimits.objectiveMin, topicPlanInputLimits.objectiveMax, false),
    targetLevel: targetLevel as LearningPlanTargetLevel,
  };
}

/**
 * Topic-only S3 preview. It never loads, sends or cites a source: the v1 request
 * carries an empty corpus, and the validated result may only contain
 * generated_without_source blocks.
 */
export function makeS3TopicLearningPlanBridge(dependencies: { transport: {contextualize(request: TopicLearningPlanRequestV2, signal: AbortSignal): Promise<unknown>}; timeoutMs: number }): {
  generate(inputValue: unknown): Promise<MockTopicLearningPlanProposal>;
};
export function makeS3TopicLearningPlanBridge(dependencies: { transport: {contextualize(request: TopicLearningPlanRequestV2, signal: AbortSignal): Promise<unknown>}; timeoutMs: number }, mode: 'model'): {
  generate(inputValue: unknown): Promise<ModelTopicLearningPlanProposal>;
};
export function makeS3TopicLearningPlanBridge(dependencies: { transport: {contextualize(request: TopicLearningPlanRequestV2, signal: AbortSignal): Promise<unknown>}; timeoutMs: number }, mode: PlanMode = 'mock') {
  const service = mode === 'mock' ? 'S3 mock' : 'S3 model';
  if (!Number.isSafeInteger(dependencies.timeoutMs) || dependencies.timeoutMs < 1 || dependencies.timeoutMs > 180_000)
    throw new Error('S3 bridge timeout must be between 1 and 180000 milliseconds.');

  return {
    async generate(inputValue: unknown): Promise<MockTopicLearningPlanProposal|ModelTopicLearningPlanProposal> {
      const input = parseTopicLearningPlanInput(inputValue);
      let authoritativeRequest: TopicLearningPlanRequestV2;
      try {
        authoritativeRequest = parseTopicLearningPlanRequestV2({
          contractVersion: topicLearningPlanContractVersion,
          task: 'learning_plan',
          targetLevel: input.targetLevel,
          topic: input.topic,
          objective: input.objective,
          sources: [],
        });
      } catch (error) {
        topicError('INVALID_TOPIC_REQUEST', 'The topic request violates the S3 topic-only v2 contract.', error);
      }

      let payload: unknown;
      try {
        const transportRequest = parseTopicLearningPlanRequestV2(authoritativeRequest);
        payload = await withTimeout(dependencies.timeoutMs, signal => dependencies.transport.contextualize(transportRequest, signal));
      } catch (error) {
        // Operator diagnostic: the transport message carries only an HTTP status and a stable code.
        if (mode === 'model') console.error('S3 model topic plan request failed: ' + (error instanceof Error ? error.message : typeof error));
        if ((error instanceof S3LearningPlanBridgeError && error.code === 'S3_TIMEOUT') || error instanceof S3TransportTimeoutError)
          topicError('S3_TIMEOUT', `The configured ${service} did not answer before the timeout.`, error);
        if (error instanceof S3TransportInvalidResponseError)
          topicError('S3_INVALID_RESPONSE', `The configured ${service} returned an unreadable response.`, error);
        topicError('S3_UNAVAILABLE', `The configured ${service} is unavailable.`, error);
      }

      let result: TopicLearningPlanResultV2;
      try { result = parseTopicLearningPlanResultV2(payload, authoritativeRequest); }
      catch (error) {
        topicError('S3_INVALID_RESPONSE', 'The S3 mock response failed v2 target-level, provenance or bounds validation.', error);
      }
      // Redundant with the empty source registry, kept explicit at this boundary.
      if (result.unusableSources.length || result.warnings.some(warning => warning.sourceId !== undefined) ||
        result.modules.some(module => module.blocks.some(block => block.provenance.kind !== 'generated')))
        topicError('S3_INVALID_RESPONSE', 'A topic-only S3 result cannot cite or account for sources.');

      return mode === 'mock'
        ? { executionMode: 'mock', disclosure: 'S3 mock — not AI', input, result }
        : { executionMode: 'model', disclosure: 'S3 model — read-only preview', input, result };
    },
  };
}

async function boundedResponseJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new S3TransportInvalidResponseError('S3 response has no body.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > learningPlanLimitsV1.resultBytes) {
        await reader.cancel();
        throw new S3TransportInvalidResponseError('S3 response exceeds the v1 result bound.');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch (error) {
    if (error instanceof S3TransportInvalidResponseError) throw error;
    throw new S3TransportInvalidResponseError('S3 response is not valid UTF-8 JSON.');
  }
}

/** Reads only a bounded, well-formed S3 error code; anything else is reported as UNKNOWN. */
async function errorCode(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (text.length > 4096) return 'UNKNOWN';
    const body = JSON.parse(text) as { error?: { code?: unknown } };
    const code = body?.error?.code;
    return typeof code === 'string' && /^[A-Z_]{1,64}$/.test(code) ? code : 'UNKNOWN';
  } catch { return 'UNKNOWN'; }
}

type LoopbackPlanOptions = { port: number; fetch?: typeof globalThis.fetch };

export function makeLoopbackS3LearningPlanTransport(options: LoopbackPlanOptions) {
  return makeLoopbackPlanTransport(options, 'mock');
}

export function makeAuthorizedLoopbackS3ModelTransport(options: LoopbackPlanOptions): S3LearningPlanTransport {
  return makeLoopbackPlanTransport(options, 'model');
}

/** Model outline from a topic alone: sends only the topic, the objective and the level, never a source. */
export function makeLoopbackS3TopicModelTransport(options: LoopbackPlanOptions) {
  const transport = makeLoopbackPlanTransport(options, 'model', true);
  return { contextualize: (request: TopicLearningPlanRequestV2, signal: AbortSignal) => transport.contextualize(request, signal) };
}

function makeLoopbackPlanTransport(options: LoopbackPlanOptions, mode: PlanMode, topicModel = false) {
  if (!Number.isSafeInteger(options.port) || options.port < 1 || options.port > 65_535)
    throw new Error('A configured loopback S3 port is required.');
  const fetchImplementation = options.fetch ?? globalThis.fetch;
  return {
    async contextualize(request: LearningPlanRequestV1|TopicLearningPlanRequestV2, signal: AbortSignal) {
      const topic = request.contractVersion === topicLearningPlanContractVersion;
      if (topic !== topicModel && mode === 'model')
        throw new S3TransportInvalidResponseError(topicModel
          ? 'The topic model transport only supports topic-only plans.'
          : 'The authorized model transport only supports source-based plans.');
      let response: Response;
      try {
        response = await fetchImplementation(`http://127.0.0.1:${options.port}/learning/${topic ? 'topic-preview' : 'contextualize'}`, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            ...(mode === 'model' ? {
              'x-knowledge-s3-mode': 'model',
              ...(topic ? {} : {'x-knowledge-s3-authorize-source-text': 'true'}),
            } : {'x-execution-mode': 'mock'}),
          },
          body: JSON.stringify(request),
        });
      } catch (error) {
        throw new S3TransportUnavailableError('Loopback S3 request failed.', { cause: error });
      }
      if (!response.ok) {
        // In model mode S3 answers 504 MODEL_GENERATION_TIMEOUT when the model misses its deadline and
        // 500 INVALID_GENERATOR_RESULT when the model output fails the v1 contract: model outcomes, not an
        // unavailable service. Any other failure (provider error, misconfiguration) stays "unavailable".
        const code = mode === 'model' && [500, 504].includes(response.status) ? await errorCode(response) : undefined;
        if (code === undefined) await response.body?.cancel();
        if (code === 'MODEL_GENERATION_TIMEOUT')
          throw new S3TransportTimeoutError('Loopback S3 returned HTTP 504 MODEL_GENERATION_TIMEOUT.');
        if (code === 'INVALID_GENERATOR_RESULT')
          throw new S3TransportInvalidResponseError('Loopback S3 returned HTTP 500 INVALID_GENERATOR_RESULT.');
        if (code !== undefined)
          throw new S3TransportUnavailableError(`Loopback S3 returned HTTP ${response.status} ${code}.`);
        throw new S3TransportUnavailableError(mode === 'model' && response.status === 403
          ? 'Loopback S3 refused model mode: start S3 with KNOWLEDGE_S3_MODEL_MODE=1 and an LLM key.'
          : `Loopback S3 returned HTTP ${response.status}.`);
      }
      if (response.headers.get('x-knowledge-s3-mode') !== mode) {
        await response.body?.cancel();
        throw new S3TransportInvalidResponseError(`The loopback service did not identify its result as S3 ${mode}.`);
      }
      return boundedResponseJson(response);
    },
  };
}
