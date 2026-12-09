import assert from 'node:assert/strict';
import test from 'node:test';

import {
  learningPlanContractVersion,
  learningPlanLimitsV1,
  LearningPlanValidationError,
  parseLearningPlanResultV1,
  parseTopicLearningPlanResultV2,
  topicLearningPlanContractVersion,
  type LearningPlanGeneratedNotionV1,
  type LearningPlanRequestV1,
  type LearningPlanResultV1,
  type TopicLearningPlanRequestV2,
} from '../src/index.ts';

// Synthetic, fabricated data only.
const request = (): LearningPlanRequestV1 => ({
  contractVersion: learningPlanContractVersion,
  task: 'learning_plan',
  targetLevel: 'beginner',
  sources: [
    {
      sourceId: 'source-alpha',
      blocks: [
        { blockId: 'a-1', text: 'Synthetic alpha premise.' },
        { blockId: 'a-2', text: 'Synthetic alpha consequence.' },
        { blockId: 'a-3', text: 'Synthetic alpha aside not cited by the plan block.' },
      ],
    },
    { sourceId: 'source-beta', blocks: [{ blockId: 'b-1', text: 'Synthetic beta aside.' }] },
  ],
});

const notion = (overrides: Partial<LearningPlanGeneratedNotionV1> = {}): LearningPlanGeneratedNotionV1 => ({
  notionId: 'notion-1',
  label: 'Synthetic premise',
  definition: 'A synthetic definition grounded in a-1.',
  references: [{ sourceId: 'source-alpha', blockIds: ['a-1'] }],
  ...overrides,
});

const result = (notions?: unknown): LearningPlanResultV1 => {
  const value: LearningPlanResultV1 = {
    contractVersion: learningPlanContractVersion,
    kind: 'learning_plan',
    targetLevel: 'beginner',
    title: 'Synthetic plan',
    modules: [{
      moduleId: 'module-1',
      title: 'Grounded module',
      blocks: [
        {
          blockId: 'plan-block-1',
          title: 'Source-backed block',
          learningObjective: 'Connect the synthetic alpha statements.',
          provenance: { kind: 'source', references: [{ sourceId: 'source-alpha', blockIds: ['a-1', 'a-2'] }] },
        },
        {
          blockId: 'plan-block-2',
          title: 'Generated bridge',
          learningObjective: 'An explicitly unsourced transition.',
          provenance: { kind: 'generated', disclosure: 'generated_without_source' },
        },
      ],
    }],
    warnings: [{ code: 'SOURCE_UNUSED', sourceId: 'source-beta', message: 'Synthetic aside not needed.' }],
    unusableSources: [],
  };
  if (notions !== undefined) (value.modules[0]!.blocks[0] as Record<string, unknown>).notions = notions;
  return value;
};

function codes(value: unknown, requestValue: unknown = request()): string[] {
  try {
    parseLearningPlanResultV1(value, requestValue);
  } catch (error) {
    assert.ok(error instanceof LearningPlanValidationError);
    return error.issues.map(item => item.code);
  }
  return assert.fail('Expected the result to be rejected.');
}

test('keeps results without notions valid (backward compatible baseline)', () => {
  const parsed = parseLearningPlanResultV1(result(), request());
  assert.equal(Object.hasOwn(parsed.modules[0]!.blocks[0]!, 'notions'), false);
  assert.deepEqual(parsed, result());
});

test('accepts source-bound notions whose references are within the block citations', () => {
  const notions: LearningPlanGeneratedNotionV1[] = [
    notion(),
    { notionId: 'notion-2', label: 'Synthetic consequence', references: [{ sourceId: 'source-alpha', blockIds: ['a-2', 'a-1'] }] },
  ];
  const parsed = parseLearningPlanResultV1(result(notions), request());
  assert.deepEqual(parsed.modules[0]!.blocks[0]!.notions, notions);
});

test('rejects notions on generated blocks and on blocks without provenance evidence', () => {
  const value = result();
  (value.modules[0]!.blocks[1] as Record<string, unknown>).notions = [notion()];
  assert.ok(codes(value).includes('NOTION_WITHOUT_SOURCE'));
});

test('rejects notion references outside the plan block citations, even when they resolve', () => {
  assert.ok(codes(result([notion({ references: [{ sourceId: 'source-alpha', blockIds: ['a-3'] }] })])).includes('NOTION_REFERENCE_OUTSIDE_BLOCK'));
  // source-beta resolves in the request, but the plan block does not cite it.
  assert.ok(codes(result([notion({ references: [{ sourceId: 'source-beta', blockIds: ['b-1'] }] })])).includes('NOTION_REFERENCE_OUTSIDE_BLOCK'));
});

test('rejects fabricated sources and blocks in notion references', () => {
  assert.ok(codes(result([notion({ references: [{ sourceId: 'invented', blockIds: ['a-1'] }] })])).includes('UNKNOWN_SOURCE'));
  assert.ok(codes(result([notion({ references: [{ sourceId: 'source-alpha', blockIds: ['a-9'] }] })])).includes('UNKNOWN_BLOCK'));
  assert.ok(codes(result([notion({ references: [{ sourceId: 'source-alpha', blockIds: ['a-1', 'a-1'] }] })])).includes('DUPLICATE_ID'));
  assert.ok(codes(result([notion({ references: [
    { sourceId: 'source-alpha', blockIds: ['a-1'] },
    { sourceId: 'source-alpha', blockIds: ['a-2'] },
  ] })])).includes('DUPLICATE_ID'));
  assert.ok(codes(result([notion({ references: [] })])).includes('ARRAY_SIZE'));
  const missing = notion() as Partial<LearningPlanGeneratedNotionV1>;
  delete missing.references;
  assert.ok(codes(result([missing])).includes('TYPE'));
});

test('rejects notions that merely repeat the block or module title', () => {
  assert.ok(codes(result([notion({ label: 'Source-backed block' })])).includes('NOTION_LABEL_IS_TITLE'));
  assert.ok(codes(result([notion({ label: 'source-BACKED  block' })])).includes('NOTION_LABEL_IS_TITLE'));
  assert.ok(codes(result([notion({ label: 'SOURCE-BACKED BLOCK' })])).includes('NOTION_LABEL_IS_TITLE'));
  assert.ok(codes(result([notion({ label: 'Grounded module' })])).includes('NOTION_LABEL_IS_TITLE'));
});

test('enforces unique notion IDs across the plan and unique labels per block', () => {
  assert.ok(codes(result([notion(), notion({ label: 'Other synthetic label' })])).includes('DUPLICATE_ID'));
  assert.ok(codes(result([notion(), notion({ notionId: 'notion-2', label: 'synthetic PREMISE' })])).includes('DUPLICATE_NOTION'));
});

test('rejects unknown fields, invalid shapes and an empty notions array', () => {
  assert.ok(codes(result([{ ...notion(), sectionTitle: 'Injected' }])).includes('UNKNOWN_FIELD'));
  assert.ok(codes(result([])).includes('ARRAY_SIZE'));
  assert.ok(codes(result('not-an-array')).includes('TYPE'));
  assert.ok(codes(result([notion({ notionId: 'bad id' })])).includes('ID_FORMAT'));
  assert.ok(codes(result([notion({ label: ' padded ' })])).includes('STRING_FORMAT'));
  assert.ok(codes(result([notion({ definition: '' })])).includes('STRING_FORMAT'));
});

test('enforces per-block notion bounds', () => {
  const tooMany = Array.from({ length: learningPlanLimitsV1.notionsPerBlock + 1 }, (_, index) =>
    notion({ notionId: `notion-${index}`, label: `Synthetic label ${index}` }));
  assert.ok(codes(result(tooMany)).includes('ARRAY_SIZE'));
  assert.ok(codes(result([notion({ label: 'x'.repeat(learningPlanLimitsV1.title + 1) })])).includes('STRING_FORMAT'));
  assert.ok(codes(result([notion({ definition: 'x'.repeat(learningPlanLimitsV1.semanticText + 1) })])).includes('STRING_FORMAT'));
});

test('keeps notions out of the sourceless topic-only contract', () => {
  const topicRequest: TopicLearningPlanRequestV2 = {
    contractVersion: topicLearningPlanContractVersion,
    task: 'learning_plan',
    targetLevel: 'beginner',
    topic: 'Synthetic tide cycles',
    objective: 'Describe a synthetic cycle without external facts.',
    sources: [],
  };
  const value = {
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
        notions: [notion()],
      }],
    }],
    warnings: [],
    unusableSources: [],
  };
  try {
    parseTopicLearningPlanResultV2(value, topicRequest);
    assert.fail('Expected topic-only notions to be rejected.');
  } catch (error) {
    assert.ok(error instanceof LearningPlanValidationError);
    assert.ok(error.issues.some(item => item.code === 'NOTION_WITHOUT_SOURCE'));
  }
});

test('proposes only distinct links between exact notions in the same source-backed plan',()=>{
  const value=result([notion(),notion({notionId:'notion-2',label:'Synthetic consequence'})]);
  const link={fromNotionId:'notion-1',toNotionId:'notion-2'};
  assert.deepEqual(parseLearningPlanResultV1({...value,notionLinks:[link]},request()).notionLinks,[link]);
  assert(codes({...value,notionLinks:[{...link,toNotionId:'foreign-1'}]}).includes('UNKNOWN_NOTION'));
  assert(codes({...value,notionLinks:[{...link,toNotionId:'notion-1'}]}).includes('SELF_LINK'));
  assert(codes({...value,notionLinks:[link,{fromNotionId:'notion-2',toNotionId:'notion-1'}]}).includes('DUPLICATE_NOTION_LINK'));
  assert(codes({...value,notionLinks:[{...link,relation:'prerequisite'}]}).includes('UNKNOWN_FIELD'));
  assert(codes({...result(),notionLinks:[link]}).includes('UNKNOWN_NOTION'));
  assert(codes({...value,notionLinks:[]}).includes('ARRAY_SIZE'));
});

test('accepts contextual tags for exact suggested notions without trusting a scope',()=>{
  const value=result([notion()]);
  const tag={notionId:'notion-1',label:'Pression',context:'Mesure mécanique dans un fluide.'};
  assert.deepEqual(parseLearningPlanResultV1({...value,notionTags:[tag]},request()).notionTags,[tag]);
  assert(codes({...value,notionTags:[{...tag,notionId:'outside'}]}).includes('UNKNOWN_NOTION'));
  assert(codes({...value,notionTags:[{...tag,scope:'global'}]}).includes('UNKNOWN_FIELD'));
  assert(codes({...value,notionTags:[{...tag,label:'Première\nligne'}]}).includes('FORMAT'));
  assert(codes({...value,notionTags:[tag,{...tag,label:'PRESSION',context:'Mesure  mécanique dans un fluide.'}]}).includes('DUPLICATE_NOTION_TAG'));
  const homonym={...tag,context:'Pression exercée par un groupe.'};
  assert.deepEqual(parseLearningPlanResultV1({...value,notionTags:[tag,homonym]},request()).notionTags,[tag,homonym]);
});
