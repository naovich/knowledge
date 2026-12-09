import assert from 'node:assert/strict';
import test from 'node:test';

import type { LearningPlanResultV1 } from '@knowledge/s3-learning-plan-contract';

import {
  buildS3CourseAdoptionCandidate,
  S3CourseAdoptionPlanError,
  type S3CourseAdoptionContext,
} from '../src/s3-course-adoption-plan.ts';

const sourceId = '10000000-0000-4000-8000-000000000001';
const secondSourceId = '10000000-0000-4000-8000-000000000002';
const outsideSourceId = '10000000-0000-4000-8000-000000000099';
const preparedVersion = 'a'.repeat(64);

function result(): LearningPlanResultV1 {
  return {
    contractVersion: '1', kind: 'learning_plan', targetLevel: 'advanced', title: 'Plan synthétique',
    modules: [{ moduleId: 'module-1', title: 'Mécanique', blocks: [
      { blockId: 'plan-block-1', title: 'Repères', learningObjective: 'Choisir un repère adapté.', provenance: {
        kind: 'source', references: [{ sourceId, blockIds: ['b0001', 'b0002'] }],
      } },
      { blockId: 'plan-block-2', title: 'Approfondissement', learningObjective: 'Comparer deux modèles.', provenance: {
        kind: 'generated', disclosure: 'generated_without_source',
      } },
    ] }],
    warnings: [{ code: 'SOURCE_PARTIAL', sourceId, message: 'Une partie synthétique est hors corpus.' }],
    unusableSources: [],
  };
}

function context(): S3CourseAdoptionContext {
  return {
    course: { id: '20000000-0000-4000-8000-000000000001', revision: 3, level: 'beginner' },
    structureRevision: 7,
    corpusSourceIds: [sourceId],
    sourceVersions: [{ sourceId, preparedVersion }],
    trustedSources: [{ sourceId, preparedVersion, sourceName: 'Manuel synthétique', blocks: [
      { blockId: 'b0001', text: 'Position et trajectoire', kind: 'section_title', page: 4 },
      { blockId: 'b0002', text: 'Contenu de démonstration', kind: 'paragraph', page: 5 },
    ] }],
  };
}

const hasCode = (code: string) => (error: unknown) =>
  error instanceof S3CourseAdoptionPlanError && error.code === code;

test('builds a frozen, explicit candidate from trusted S3 and prepared-source evidence', () => {
  const input = result();
  const candidate = buildS3CourseAdoptionCandidate(input, context());

  assert.equal(candidate.automatic, false);
  assert.equal(candidate.requiresExplicitApplication, true);
  assert.deepEqual(candidate.preview, {
    proposalKind: 's3-mock-preview', executionMode: 'mock', disclosure: 'S3 mock — pas une IA',
  });
  assert.deepEqual(candidate.course, {
    id: context().course.id, expectedRevision: 3, expectedStructureRevision: 7,
    currentLevel: 'beginner', targetLevel: 'advanced', levelAction: 'preserve',
  });
  assert.deepEqual(candidate.corpusSourceIds, [sourceId]);
  assert.deepEqual(candidate.sourceVersions, [{ sourceId, preparedVersion }]);
  assert.deepEqual(candidate.citedSourceIds, [sourceId]);
  assert.deepEqual(candidate.modules[0]?.chapters[0]?.origin.provenance, { kind: 'source', refs: [
    { sourceId, sourceName: 'Manuel synthétique', blockId: 'b0001', preparedVersion, page: 4 },
    { sourceId, sourceName: 'Manuel synthétique', blockId: 'b0002', preparedVersion, page: 5 },
  ] });
  assert.deepEqual(candidate.modules[0]?.chapters[0]?.sections.map(section => section.name), ['Position et trajectoire']);
  assert.deepEqual(candidate.modules[0]?.chapters[1]?.sections, [], 'generated content cannot acquire a made-up section');
  assert.deepEqual(candidate.modules[0]?.chapters[1]?.origin.provenance,
    { kind: 'generated', disclosure: 'generated_without_source', refs: [] });
  assert.deepEqual(candidate.notions, []);
  assert.deepEqual(candidate.tags, []);
  assert.deepEqual(candidate.links, []);
  assert(candidate.notices.some(notice => notice.code === 'COURSE_LEVEL_PRESERVED'));
  assert(candidate.notices.some(notice => notice.code === 'SECTIONS_PARTIAL'));
  assert(candidate.notices.some(notice => notice.code === 'S3_WARNING' && notice.s3Code === 'SOURCE_PARTIAL'));
  assert(Object.isFrozen(candidate) && Object.isFrozen(candidate.modules) && Object.isFrozen(candidate.modules[0]?.chapters[0]?.origin));

  input.modules[0]!.title = 'Mutation ultérieure';
  assert.equal(candidate.modules[0]?.name, 'Mécanique', 'the candidate is detached from mutable caller data');
});

test('never promotes ordinary cited blocks to sections or invents notions and tags', () => {
  const evidence = context();
  const withoutHeading = {
    ...evidence,
    trustedSources: [{ ...evidence.trustedSources[0]!, blocks: evidence.trustedSources[0]!.blocks.map(block => ({ ...block, kind: 'paragraph' })) }],
  };
  const candidate = buildS3CourseAdoptionCandidate(result(), withoutHeading);
  assert.deepEqual(candidate.modules[0]?.chapters.flatMap(chapter => chapter.sections), []);
  assert(candidate.notices.some(notice => notice.code === 'NO_NOTIONS_PROPOSED'));
  assert(candidate.notices.some(notice => notice.code === 'NO_TAGS_PROPOSED'));
});

test('does not adopt optional S3 notions, even source-bound ones, into the apply candidate', () => {
  const input = result();
  input.modules[0]!.blocks[0]!.notions = [{
    notionId: 'notion-1', label: 'Trajectoire synthétique', definition: 'Définition synthétique.',
    references: [{ sourceId, blockIds: ['b0002'] }],
  }];
  const withNotions = buildS3CourseAdoptionCandidate(input, context());
  const baseline = buildS3CourseAdoptionCandidate(result(), context());
  assert.deepEqual(withNotions.notions, []);
  assert(withNotions.notices.some(notice => notice.code === 'NO_NOTIONS_PROPOSED'));
  assert.deepEqual(withNotions, baseline, 'notions neither create nodes nor alter sections, refs or notices');
});

test('rejects missing, stale or incomplete server-side source evidence', () => {
  const base = context();
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), { ...base, sourceVersions: [], trustedSources: [] }),
    hasCode('MISSING_SOURCE_VERSION'));
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), { ...base, trustedSources: [] }), hasCode('MISSING_SOURCE_VERSION'));
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...base, trustedSources: [{ ...base.trustedSources[0]!, preparedVersion: 'b'.repeat(64) }],
  }), hasCode('SOURCE_VERSION_MISMATCH'));
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...base, trustedSources: [{ ...base.trustedSources[0]!, blocks: [base.trustedSources[0]!.blocks[0]!] }],
  }), hasCode('MISSING_SOURCE_BLOCK'));
});

test('keeps corpus, available preparations, cited sources and S3 notices distinct', () => {
  const input = result();
  input.unusableSources = [{
    sourceId: secondSourceId,
    reason: 'OTHER',
    message: 'La préparation de cette source est indisponible.',
  }];
  const evidence = context();
  const candidate = buildS3CourseAdoptionCandidate(input, {
    ...evidence,
    corpusSourceIds: [sourceId, secondSourceId],
  });

  assert.deepEqual(candidate.corpusSourceIds, [sourceId, secondSourceId]);
  assert.deepEqual(candidate.sourceVersions, [{ sourceId, preparedVersion }]);
  assert.deepEqual(candidate.citedSourceIds, [sourceId]);
  assert(candidate.notices.some(notice => notice.code === 'S3_UNUSABLE_SOURCE' &&
    notice.sourceId === secondSourceId && notice.s3Code === 'OTHER'));
});

test('accepts prepared corpus sources that S3 did not cite without requiring their snapshots', () => {
  const evidence = context();
  const candidate = buildS3CourseAdoptionCandidate(result(), {
    ...evidence,
    corpusSourceIds: [sourceId, secondSourceId],
    sourceVersions: [
      ...evidence.sourceVersions,
      { sourceId: secondSourceId, preparedVersion: 'b'.repeat(64) },
    ],
  });

  assert.deepEqual(candidate.sourceVersions.map(source => source.sourceId), [sourceId, secondSourceId]);
  assert.deepEqual(candidate.citedSourceIds, [sourceId]);
});

test('rejects every source-bearing S3 field outside the server-selected corpus', () => {
  const rejectsWithoutEchoingOutsideId = (error: unknown) =>
    error instanceof S3CourseAdoptionPlanError && error.code === 'INVALID_RESOLVED_SOURCE' &&
    !error.message.includes(outsideSourceId);
  const citedOutside = result();
  citedOutside.modules[0]!.blocks[0]!.provenance = {
    kind: 'source', references: [{ sourceId: outsideSourceId, blockIds: ['b0001'] }],
  };
  assert.throws(() => buildS3CourseAdoptionCandidate(citedOutside, context()), rejectsWithoutEchoingOutsideId);

  const warningOutside = result();
  warningOutside.warnings = [{ code: 'SOURCE_PARTIAL', sourceId: outsideSourceId, message: 'Hors corpus.' }];
  assert.throws(() => buildS3CourseAdoptionCandidate(warningOutside, context()), rejectsWithoutEchoingOutsideId);

  const unusableOutside = result();
  unusableOutside.unusableSources = [{ sourceId: outsideSourceId, reason: 'OTHER', message: 'Hors corpus.' }];
  assert.throws(() => buildS3CourseAdoptionCandidate(unusableOutside, context()), rejectsWithoutEchoingOutsideId);

  const evidence = context();
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...evidence,
    sourceVersions: [...evidence.sourceVersions, { sourceId: outsideSourceId, preparedVersion }],
  }), rejectsWithoutEchoingOutsideId);
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...evidence,
    trustedSources: [{ ...evidence.trustedSources[0]!, sourceId: outsideSourceId }],
  }), rejectsWithoutEchoingOutsideId);
});

test('rejects empty source provenance and duplicate source/block pairs defensively', () => {
  const emptyReferences = result();
  emptyReferences.modules[0]!.blocks[0]!.provenance = { kind: 'source', references: [] };
  assert.throws(() => buildS3CourseAdoptionCandidate(emptyReferences, context()), hasCode('INVALID_RESOLVED_SOURCE'));

  const emptyBlockIds = result();
  emptyBlockIds.modules[0]!.blocks[0]!.provenance = {
    kind: 'source', references: [{ sourceId, blockIds: [] }],
  };
  assert.throws(() => buildS3CourseAdoptionCandidate(emptyBlockIds, context()), hasCode('INVALID_RESOLVED_SOURCE'));

  const duplicatePair = result();
  duplicatePair.modules[0]!.blocks[0]!.provenance = { kind: 'source', references: [
    { sourceId, blockIds: ['b0001'] },
    { sourceId, blockIds: ['b0001'] },
  ] };
  assert.throws(() => buildS3CourseAdoptionCandidate(duplicatePair, context()), hasCode('INVALID_RESOLVED_SOURCE'));
});

test('rejects valid S3-scale shapes that exceed the existing atomic structure limit', () => {
  const oversized = result();
  oversized.modules = Array.from({ length: 5 }, (_, moduleIndex) => ({
    moduleId: `module-${moduleIndex}`,
    title: `Module ${moduleIndex}`,
    blocks: Array.from({ length: 64 }, (_, blockIndex) => ({
      blockId: `plan-${moduleIndex}-${blockIndex}`,
      title: `Chapitre ${moduleIndex}-${blockIndex}`,
      learningObjective: 'Objectif synthétique.',
      provenance: { kind: 'generated' as const, disclosure: 'generated_without_source' as const },
    })),
  }));
  assert.throws(() => buildS3CourseAdoptionCandidate(oversized, context()), hasCode('STORE_LIMIT_EXCEEDED'));

  const longTitle = result();
  longTitle.modules[0]!.title = 'x'.repeat(161);
  assert.throws(() => buildS3CourseAdoptionCandidate(longTitle, context()), hasCode('STORE_LIMIT_EXCEEDED'));
});

test('accepts exact useful bounds and rejects the first excess', () => {
  const bounded = result();
  bounded.modules = Array.from({ length: 32 }, (_, moduleIndex) => ({
    moduleId: `module-${moduleIndex}`,
    title: `Module ${moduleIndex}`,
    blocks: Array.from({ length: 8 }, (_, blockIndex) => ({
      blockId: `plan-${moduleIndex}-${blockIndex}`,
      title: `Chapitre ${moduleIndex}-${blockIndex}`,
      learningObjective: 'x'.repeat(4_000),
      provenance: { kind: 'generated' as const, disclosure: 'generated_without_source' as const },
    })),
  }));
  bounded.warnings = [];
  assert.equal(buildS3CourseAdoptionCandidate(bounded, context()).modules.length, 32);

  bounded.modules[0]!.blocks.push({
    blockId: 'plan-extra', title: 'Chapitre supplémentaire', learningObjective: 'Objectif.',
    provenance: { kind: 'generated', disclosure: 'generated_without_source' },
  });
  assert.throws(() => buildS3CourseAdoptionCandidate(bounded, context()), hasCode('STORE_LIMIT_EXCEEDED'));

  const tooManyModules = result();
  tooManyModules.modules = Array.from({ length: 33 }, (_, index) => ({
    moduleId: `module-${index}`, title: `Module ${index}`, blocks: [],
  }));
  assert.throws(() => buildS3CourseAdoptionCandidate(tooManyModules, context()), hasCode('STORE_LIMIT_EXCEEDED'));
});

test('enforces the precise-reference bound after accepting 64 distinct pairs', () => {
  const input = result();
  const blockIds = Array.from({ length: 65 }, (_, index) => `b${String(index + 1).padStart(4, '0')}`);
  const evidence = context();
  const withBlocks = {
    ...evidence,
    trustedSources: [{ ...evidence.trustedSources[0]!, blocks: blockIds.map((blockId, index) => ({
      blockId, text: `Titre ${index + 1}`, kind: 'section_title', page: index + 1,
    })) }],
  };
  const provenance = input.modules[0]!.blocks[0]!.provenance;
  assert.equal(provenance.kind, 'source');
  if (provenance.kind !== 'source') return;
  provenance.references = [{ sourceId, blockIds: blockIds.slice(0, 64) }];
  assert.equal(buildS3CourseAdoptionCandidate(input, withBlocks).modules[0]?.chapters[0]?.origin.provenance.refs.length, 64);

  provenance.references = [{ sourceId, blockIds }];
  assert.throws(() => buildS3CourseAdoptionCandidate(input, withBlocks), hasCode('STORE_LIMIT_EXCEEDED'));
});

test('rejects malformed course, corpus and prepared-version evidence', () => {
  const evidence = context();
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...evidence, course: { ...evidence.course, revision: 0 },
  }), hasCode('INVALID_COURSE_CONTEXT'));
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...evidence, corpusSourceIds: [sourceId, sourceId],
  }), hasCode('INVALID_RESOLVED_SOURCE'));
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...evidence, sourceVersions: [{ sourceId, preparedVersion: 'not-a-hash' }],
  }), hasCode('INVALID_RESOLVED_SOURCE'));
  assert.throws(() => buildS3CourseAdoptionCandidate(result(), {
    ...evidence, trustedSources: [...evidence.trustedSources, evidence.trustedSources[0]!],
  }), hasCode('INVALID_RESOLVED_SOURCE'));
});

test('rejects blank and control-bearing store text without truncating it', () => {
  const blank = result();
  blank.title = '   ';
  assert.throws(() => buildS3CourseAdoptionCandidate(blank, context()), hasCode('STORE_LIMIT_EXCEEDED'));

  const newline = result();
  newline.modules[0]!.title = 'Deux\nlignes';
  assert.throws(() => buildS3CourseAdoptionCandidate(newline, context()), hasCode('STORE_LIMIT_EXCEEDED'));

  const control = result();
  control.modules[0]!.blocks[0]!.learningObjective = 'Objectif\u0007invalide';
  assert.throws(() => buildS3CourseAdoptionCandidate(control, context()), hasCode('STORE_LIMIT_EXCEEDED'));
});
