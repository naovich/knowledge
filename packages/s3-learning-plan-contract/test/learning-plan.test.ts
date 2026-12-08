import assert from 'node:assert/strict';
import test from 'node:test';

import {
  generateLearningPlanV1,
  learningPlanContractVersion,
  topicLearningPlanContractVersion,
  type TopicLearningPlanRequestV2,
  type TopicLearningPlanResultV2,
  parseTopicLearningPlanRequestV2,
  parseTopicLearningPlanResultV2,
  learningPlanLimitsV1,
  LearningPlanValidationError,
  parseLearningPlanRequestV1,
  parseLearningPlanResultV1,
  type LearningPlanRequestV1,
  type LearningPlanResultV1,
} from '../src/index.ts';

const request = (): LearningPlanRequestV1 => ({
  contractVersion: learningPlanContractVersion,
  task: 'learning_plan',
  targetLevel: 'intermediate',
  topic: 'Synthetic distributed systems',
  objective: 'Explain a synthetic mechanism without external facts.',
  sources: [
    {
      sourceId: 'source-alpha',
      blocks: [
        { blockId: 'a-1', text: 'Synthetic alpha premise.' },
        { blockId: 'a-2', text: 'Synthetic alpha consequence.' },
      ],
      semanticAnalysis: {
        summary: { text: 'Synthetic alpha summary.', sourceBlockIds: ['a-1', 'a-2'] },
        keyIdeas: [{ text: 'Synthetic alpha idea.', sourceBlockIds: ['a-1'] }],
        conceptCandidates: [{ label: 'Alpha', definition: 'A synthetic concept.', sourceBlockIds: ['a-2'] }],
      },
    },
    { sourceId: 'source-beta', blocks: [{ blockId: 'b-1', text: 'Synthetic beta aside.' }] },
    { sourceId: 'source-empty', blocks: [] },
  ],
});

const result = (): LearningPlanResultV1 => ({
  contractVersion: learningPlanContractVersion,
  kind: 'learning_plan',
  targetLevel: 'intermediate',
  title: 'Synthetic learning plan',
  modules: [
    {
      moduleId: 'module-1',
      title: 'Grounded module',
      blocks: [
        {
          blockId: 'plan-block-1',
          title: 'Source-backed block',
          learningObjective: 'Connect the two synthetic alpha statements.',
          provenance: { kind: 'source', references: [{ sourceId: 'source-alpha', blockIds: ['a-1', 'a-2'] }] },
        },
        {
          blockId: 'plan-block-2',
          title: 'Generated bridge',
          learningObjective: 'Introduce an explicitly unsourced transition.',
          provenance: { kind: 'generated', disclosure: 'generated_without_source' },
        },
      ],
    },
  ],
  warnings: [
    { code: 'SOURCE_UNUSED', sourceId: 'source-beta', message: 'The synthetic aside was not needed.' },
    { code: 'SOURCE_UNUSABLE', sourceId: 'source-empty', message: 'The synthetic source contains no blocks.' },
  ],
  unusableSources: [
    { sourceId: 'source-empty', reason: 'NO_BLOCKS', message: 'No prepared blocks were supplied.' },
  ],
});

function validationIssues(action: () => unknown) {
  try {
    action();
    assert.fail('Expected validation to fail.');
  } catch (error) {
    assert(error instanceof LearningPlanValidationError);
    return error.issues;
  }
}

test('accepts a fully accounted multisource plan and an injected synthetic generator', async () => {
  assert.deepEqual(parseLearningPlanRequestV1(request()), request());
  assert.deepEqual(parseLearningPlanResultV1(result(), request()), result());

  let received: LearningPlanRequestV1 | undefined;
  const generated = await generateLearningPlanV1({
    async generate(value) {
      received = value;
      return result();
    },
  }, request());

  assert.equal(received?.targetLevel, 'intermediate');
  assert.equal(generated.kind, 'learning_plan');
});

test('materializes independent plain-data snapshots for caller-owned input and output', () => {
  const callerRequest = request();
  const parsedRequest = parseLearningPlanRequestV1(callerRequest);
  assert.notEqual(parsedRequest, callerRequest);
  assert.notEqual(parsedRequest.sources, callerRequest.sources);
  callerRequest.targetLevel = 'advanced';
  callerRequest.sources[0]!.blocks[0]!.blockId = 'caller-mutated';
  assert.equal(parsedRequest.targetLevel, 'intermediate');
  assert.equal(parsedRequest.sources[0]!.blocks[0]!.blockId, 'a-1');

  const callerResult = result();
  const parsedResult = parseLearningPlanResultV1(callerResult, request());
  assert.notEqual(parsedResult, callerResult);
  callerResult.modules[0]!.blocks[0]!.title = 'Caller mutation';
  assert.equal(parsedResult.modules[0]!.blocks[0]!.title, 'Source-backed block');
});

test('rejects non-data objects and properties without executing them', () => {
  let getterCalls = 0;
  const getterRequest = request();
  Object.defineProperty(getterRequest, 'topic', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return 'Synthetic getter topic';
    },
  });
  assert(validationIssues(() => parseLearningPlanRequestV1(getterRequest))
    .some(item => item.code === 'NON_DATA_PROPERTY'));
  assert.equal(getterCalls, 0);

  let toJsonCalls = 0;
  const toJsonRequest = request() as LearningPlanRequestV1 & { toJSON?: () => unknown };
  Object.defineProperty(toJsonRequest, 'toJSON', {
    enumerable: false,
    value() {
      toJsonCalls += 1;
      return request();
    },
  });
  assert(validationIssues(() => parseLearningPlanRequestV1(toJsonRequest))
    .some(item => item.code === 'NON_DATA_PROPERTY'));
  assert.equal(toJsonCalls, 0);

  class SyntheticSource {
    sourceId = 'source-class';
    blocks = [{ blockId: 'class-1', text: 'Synthetic class data.' }];
  }
  const classRequest = request() as unknown as Record<string, unknown>;
  classRequest.sources = [new SyntheticSource()];
  assert(validationIssues(() => parseLearningPlanRequestV1(classRequest))
    .some(item => item.code === 'NON_DATA_OBJECT'));
});

test('keeps authoritative request evidence isolated from caller and generator mutation', async () => {
  const callerRequest = request();
  let generatorInput: LearningPlanRequestV1 | undefined;
  let generatorOutput: LearningPlanResultV1 | undefined;
  const pending = generateLearningPlanV1({
    async generate(value) {
      generatorInput = value;
      value.targetLevel = 'advanced';
      value.sources[0]!.sourceId = 'generator-mutated';
      generatorOutput = result();
      return generatorOutput;
    },
  }, callerRequest);

  callerRequest.sources[0]!.blocks[0]!.blockId = 'caller-mutated';
  const generated = await pending;
  assert.equal(generatorInput?.targetLevel, 'advanced');
  assert.equal(generated.targetLevel, 'intermediate');
  assert.equal(generated.modules[0]!.blocks[0]!.provenance.kind, 'source');

  generatorOutput!.title = 'Generator mutation after validation';
  assert.equal(generated.title, 'Synthetic learning plan');
});

test('requires the result to preserve the explicit requested target level', () => {
  const candidate: Record<string, unknown> = result();
  candidate.targetLevel = 'advanced';
  assert(validationIssues(() => parseLearningPlanResultV1(candidate, request()))
    .some(item => item.code === 'TARGET_LEVEL_MISMATCH'));
});

test('rejects fake, cross-source and citation-shaped references', () => {
  const fakeSource = structuredClone(result()) as LearningPlanResultV1;
  const first = fakeSource.modules[0]!.blocks[0]!;
  assert.equal(first.provenance.kind, 'source');
  first.provenance.references[0]!.sourceId = 'source-invented';
  assert(validationIssues(() => parseLearningPlanResultV1(fakeSource, request()))
    .some(item => item.code === 'UNKNOWN_SOURCE'));

  const crossSource = structuredClone(result()) as LearningPlanResultV1;
  const cross = crossSource.modules[0]!.blocks[0]!;
  assert.equal(cross.provenance.kind, 'source');
  cross.provenance.references = [{ sourceId: 'source-beta', blockIds: ['a-1'] }];
  assert(validationIssues(() => parseLearningPlanResultV1(crossSource, request()))
    .some(item => item.code === 'UNKNOWN_BLOCK'));

  const fakeCitation = structuredClone(result()) as unknown as Record<string, unknown>;
  const modules = fakeCitation.modules as Array<{ blocks: Array<{ provenance: { references: Array<Record<string, unknown>> } }> }>;
  modules[0]!.blocks[0]!.provenance.references[0]!.url = 'https://invalid.example/fake';
  modules[0]!.blocks[0]!.provenance.references[0]!.quote = 'Invented citation text';
  assert(validationIssues(() => parseLearningPlanResultV1(fakeCitation, request()))
    .some(item => item.code === 'UNKNOWN_FIELD'));
});

test('keeps generated provenance structurally separate from source provenance', () => {
  const candidate = structuredClone(result()) as unknown as Record<string, unknown>;
  const modules = candidate.modules as Array<{ blocks: Array<{ provenance: Record<string, unknown> }> }>;
  modules[0]!.blocks[1]!.provenance.references = [{ sourceId: 'source-alpha', blockIds: ['a-1'] }];
  assert(validationIssues(() => parseLearningPlanResultV1(candidate, request()))
    .some(item => item.code === 'UNKNOWN_FIELD'));

  const undisclosed = result();
  const generatedBlock = undisclosed.modules[0]!.blocks[1]!;
  assert.equal(generatedBlock.provenance.kind, 'generated');
  generatedBlock.provenance.disclosure = 'not_the_contract_disclosure' as 'generated_without_source';
  assert(validationIssues(() => parseLearningPlanResultV1(undisclosed, request()))
    .some(item => item.code === 'DISCLOSURE'));
});

test('enforces unique IDs and complete, exclusive source accounting', () => {
  const duplicate = request();
  duplicate.sources[0]!.blocks.push({ blockId: 'a-1', text: 'Duplicate synthetic block.' });
  assert(validationIssues(() => parseLearningPlanRequestV1(duplicate))
    .some(item => item.code === 'DUPLICATE_ID'));

  const missingAccounting = result();
  missingAccounting.warnings = missingAccounting.warnings.filter(item => item.sourceId !== 'source-beta');
  assert(validationIssues(() => parseLearningPlanResultV1(missingAccounting, request()))
    .some(item => item.code === 'SOURCE_ACCOUNTING'));

  const conflicting = result();
  conflicting.unusableSources.push({ sourceId: 'source-alpha', reason: 'OTHER', message: 'Contradicts its citations.' });
  assert(validationIssues(() => parseLearningPlanResultV1(conflicting, request()))
    .some(item => item.code === 'SOURCE_ACCOUNTING'));
});

test('requires optional S2 semantic context to resolve inside its own source', () => {
  const candidate = request();
  candidate.sources[0]!.semanticAnalysis!.keyIdeas![0]!.sourceBlockIds = ['b-1'];
  assert(validationIssues(() => parseLearningPlanRequestV1(candidate))
    .some(item => item.code === 'UNKNOWN_BLOCK'));
});

test('rejects ordinary invalid shapes before cross-field consistency checks', () => {
  const invalidRequest = request() as unknown as Record<string, unknown>;
  invalidRequest.sources = 'not-an-array';
  assert(validationIssues(() => parseLearningPlanRequestV1(invalidRequest))
    .some(item => item.path === '$.sources' && item.code === 'TYPE'));

  const invalidResult = result() as unknown as Record<string, unknown>;
  invalidResult.modules = [{ moduleId: 'module-1', title: 'Synthetic', blocks: [null] }];
  assert(validationIssues(() => parseLearningPlanResultV1(invalidResult, request()))
    .some(item => item.path === '$.modules[0].blocks[0]' && item.code === 'TYPE'));
});

test('matches source warning codes to cited, unusable and unused classifications', () => {
  const duplicateUnused = result();
  duplicateUnused.warnings.push({ code: 'SOURCE_UNUSED', sourceId: 'source-beta', message: 'Duplicate unused classification.' });
  assert(validationIssues(() => parseLearningPlanResultV1(duplicateUnused, request()))
    .some(item => item.code === 'DUPLICATE_WARNING'));

  const unusableButCited = result();
  unusableButCited.warnings.push({ code: 'SOURCE_UNUSABLE', sourceId: 'source-alpha', message: 'Contradicts cited classification.' });
  assert(validationIssues(() => parseLearningPlanResultV1(unusableButCited, request()))
    .some(item => item.code === 'WARNING_CLASSIFICATION'));

  const partialButUnused = result();
  partialButUnused.warnings.push({ code: 'SOURCE_PARTIAL', sourceId: 'source-beta', message: 'Contradicts unused classification.' });
  assert(validationIssues(() => parseLearningPlanResultV1(partialButUnused, request()))
    .some(item => item.code === 'WARNING_CLASSIFICATION'));
});

test('enforces collection, string and serialized payload bounds', () => {
  const tooManySources = request();
  tooManySources.sources = Array.from({ length: learningPlanLimitsV1.sources + 1 }, (_, index) => ({
    sourceId: `source-${index}`,
    blocks: [{ blockId: 'block-1', text: 'Synthetic.' }],
  }));
  assert(validationIssues(() => parseLearningPlanRequestV1(tooManySources))
    .some(item => item.code === 'ARRAY_SIZE'));

  const oversizedBlock = request();
  oversizedBlock.sources[0]!.blocks[0]!.text = 'x'.repeat(learningPlanLimitsV1.sourceBlockText + 1);
  assert(validationIssues(() => parseLearningPlanRequestV1(oversizedBlock))
    .some(item => item.code === 'STRING_FORMAT'));

  const oversizedResult = { ...result(), padding: 'x'.repeat(learningPlanLimitsV1.resultBytes) };
  assert(validationIssues(() => parseLearningPlanResultV1(oversizedResult, request()))
    .some(item => item.code === 'PAYLOAD_SIZE'));

  let deeplyNested: unknown = 'synthetic';
  for (let index = 0; index <= learningPlanLimitsV1.parseDepth; index += 1) deeplyNested = [deeplyNested];
  assert(validationIssues(() => parseLearningPlanRequestV1(deeplyNested))
    .some(item => item.code === 'PARSE_DEPTH'));

  const tooWide = Array.from({ length: learningPlanLimitsV1.parseContainerEntries + 1 }, () => null);
  assert(validationIssues(() => parseLearningPlanRequestV1(tooWide))
    .some(item => item.code === 'PARSE_CONTAINER_SIZE'));
});

test('rejects generator output before it crosses the adapter boundary', async () => {
  await assert.rejects(
    generateLearningPlanV1({ async generate() { return { kind: 'learning_plan', title: 'Incomplete' }; } }, request()),
    LearningPlanValidationError,
  );
});

test('accepts a sourceless topic-only request whose result is generated without source', () => {
  const topicRequest: TopicLearningPlanRequestV2 = {
    contractVersion: topicLearningPlanContractVersion,
    task: 'learning_plan',
    targetLevel: 'beginner',
    topic: 'Synthetic tide cycles',
    objective: 'Describe a synthetic cycle without external facts.',
    sources: [],
  };
  assert.deepEqual(parseTopicLearningPlanRequestV2(topicRequest).sources, []);
  const generated: TopicLearningPlanResultV2 = {
    contractVersion: topicLearningPlanContractVersion,
    kind: 'learning_plan',
    targetLevel: 'beginner',
    title: 'Synthetic topic plan',
    modules: [{
      moduleId: 'module-1',
      title: 'Generated module',
      blocks: [{
        blockId: 'block-1',
        title: 'Generated block',
        learningObjective: 'An explicitly unsourced synthetic objective.',
        provenance: { kind: 'generated', disclosure: 'generated_without_source' },
      }],
    }],
    warnings: [{ code: 'OTHER', message: 'Synthetic, source-free warning.' }],
    unusableSources: [],
  };
  assert.equal(parseTopicLearningPlanResultV2(generated, topicRequest).modules[0]!.blocks[0]!.provenance.kind, 'generated');

  assert.throws(() => parseLearningPlanRequestV1({...topicRequest, contractVersion:'1'}), LearningPlanValidationError);
  assert.throws(() => parseTopicLearningPlanRequestV2({...topicRequest, sources:[{sourceId:'x',blocks:[]}]}), LearningPlanValidationError);
  assert.throws(() => parseTopicLearningPlanRequestV2({...topicRequest, objective:undefined}), LearningPlanValidationError);
  assert.throws(() => parseTopicLearningPlanResultV2({...generated, contractVersion:'1'},topicRequest), LearningPlanValidationError);

  const issues = (value: unknown) => {
    try { parseTopicLearningPlanResultV2(value, topicRequest); }
    catch (error) { assert.ok(error instanceof LearningPlanValidationError); return error.issues.map(item => item.code); }
    return assert.fail('topic-only result should have been rejected');
  };
  const fabricatedCitation = structuredClone(generated);
  fabricatedCitation.modules[0]!.blocks[0]!.provenance = { kind: 'source', references: [{ sourceId: 'invented', blockIds: ['b-1'] }] };
  assert.ok(issues(fabricatedCitation).includes('UNKNOWN_SOURCE'));
  const fabricatedWarning = structuredClone(generated);
  fabricatedWarning.warnings = [{ code: 'SOURCE_UNUSED', sourceId: 'invented', message: 'Fabricated source.' }];
  assert.ok(issues(fabricatedWarning).includes('UNKNOWN_SOURCE'));
  const fabricatedUnusable = structuredClone(generated);
  fabricatedUnusable.unusableSources = [{ sourceId: 'invented', reason: 'OTHER', message: 'Fabricated source.' }];
  assert.ok(issues(fabricatedUnusable).includes('UNKNOWN_SOURCE'));
  assert.ok(issues({ ...structuredClone(generated), targetLevel: 'expert' }).length > 0);
});

test('still requires at least one source when no topic is named', () => {
  for (const candidate of [
    { contractVersion: '1', task: 'learning_plan', targetLevel: 'beginner', sources: [] },
    { contractVersion: '1', task: 'learning_plan', targetLevel: 'beginner', objective: 'Only an objective.', sources: [] },
    { contractVersion: '1', task: 'learning_plan', targetLevel: 'beginner', topic: '', sources: [] },
    { contractVersion: '1', task: 'learning_plan', targetLevel: 'beginner', topic: ' padded ', sources: [] },
  ]) assert.throws(() => parseLearningPlanRequestV1(candidate), LearningPlanValidationError);
});
