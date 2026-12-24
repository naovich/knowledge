import assert from 'node:assert/strict';
import test from 'node:test';

import type { S3CourseAdoptionCandidate } from '../src/s3-course-adoption-plan.ts';
import {
  MAX_S3_PROPOSAL_CAPACITY,
  MAX_S3_PROPOSAL_TTL_MS,
  makeS3CourseProposalRegistry,
  S3CourseProposalRegistryError,
} from '../src/s3-course-proposal-registry.ts';

const DOMAIN_A = '11111111-1111-4111-8111-111111111111';
const DOMAIN_B = '22222222-2222-4222-8222-222222222222';
const COURSE_1 = '33333333-3333-4333-8333-333333333333';
const COURSE_2 = '44444444-4444-4444-8444-444444444444';
const SOURCE_1 = '55555555-5555-4555-8555-555555555555';
const HASH_1 = 'a'.repeat(64);

type MutableCandidate = {
  schemaVersion: 1;
  candidateKind: 's3-course-adoption';
  automatic: false;
  requiresExplicitApplication: true;
  preview: {
    proposalKind: 's3-mock-preview';
    executionMode: 'mock';
    disclosure: 'S3 mock — pas une IA';
  };
  course: {
    id: string;
    expectedRevision: number;
    expectedStructureRevision: number;
    currentLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
    targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
    levelAction: 'preserve';
  };
  title: string;
  corpusSourceIds: string[];
  sourceVersions: Array<{ sourceId: string; preparedVersion: string }>;
  citedSourceIds: string[];
  modules: Array<{
    kind: 'module';
    name: string;
    description: '';
    goal: '';
    chapters: Array<{
      kind: 'chapter';
      name: string;
      description: string;
      goal: '';
      sections: Array<{
        kind: 'section';
        name: string;
        description: '';
        origin: {
          kind: 's3-learning-plan';
          proposalKind: 's3-mock-preview';
          executionMode: 'mock';
          disclosure: 'S3 mock — pas une IA';
          targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
          planModuleId: string;
          planBlockId: string;
          provenance: {
            kind: 'source';
            refs: Array<{
              sourceId: string;
              sourceName: string;
              blockId: string;
              preparedVersion: string;
              page?: number;
            }>;
          };
        };
      }>;
      origin: {
        kind: 's3-learning-plan';
        proposalKind: 's3-mock-preview';
        executionMode: 'mock';
        disclosure: 'S3 mock — pas une IA';
        targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
        planModuleId: string;
        planBlockId: string;
        provenance: {
          kind: 'source';
          refs: Array<{
            sourceId: string;
            sourceName: string;
            blockId: string;
            preparedVersion: string;
            page?: number;
          }>;
        };
      };
    }>;
    origin: {
      kind: 's3-learning-plan';
      proposalKind: 's3-mock-preview';
      executionMode: 'mock';
      disclosure: 'S3 mock — pas une IA';
      targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
      planModuleId: string;
    };
  }>;
  notions: [];
  tags: [];
  links: [];
  notices: Array<{
    code:
      | 'COURSE_LEVEL_PRESERVED'
      | 'SECTIONS_PARTIAL'
      | 'NO_NOTIONS_PROPOSED'
      | 'NO_TAGS_PROPOSED'
      | 'NO_LINKS_PROPOSED'
      | 'S3_WARNING'
      | 'S3_UNUSABLE_SOURCE';
    message: string;
    sourceId?: string;
    s3Code?: string;
  }>;
};

function makeMutableCandidate(overrides?: {
  courseId?: string;
  expectedRevision?: number;
  expectedStructureRevision?: number;
  title?: string;
  moduleName?: string;
  chapterName?: string;
  chapterDescription?: string;
  sectionName?: string;
  sourceName?: string;
  noticeMessage?: string;
}): MutableCandidate {
  const courseId = overrides?.courseId ?? COURSE_1;
  const expectedRevision = overrides?.expectedRevision ?? 3;
  const expectedStructureRevision = overrides?.expectedStructureRevision ?? 1;
  const sourceName = overrides?.sourceName ?? 'Cours-reference.pdf';
  const ref = {
    sourceId: SOURCE_1,
    sourceName,
    blockId: 'b0001',
    preparedVersion: HASH_1,
    page: 2,
  };

  return {
    schemaVersion: 1,
    candidateKind: 's3-course-adoption',
    automatic: false,
    requiresExplicitApplication: true,
    preview: {
      proposalKind: 's3-mock-preview',
      executionMode: 'mock',
      disclosure: 'S3 mock — pas une IA',
    },
    course: {
      id: courseId,
      expectedRevision,
      expectedStructureRevision,
      currentLevel: 'beginner',
      targetLevel: 'intermediate',
      levelAction: 'preserve',
    },
    title: overrides?.title ?? 'Plan synthétique de cours',
    corpusSourceIds: [SOURCE_1],
    sourceVersions: [{ sourceId: SOURCE_1, preparedVersion: HASH_1 }],
    citedSourceIds: [SOURCE_1],
    modules: [
      {
        kind: 'module',
        name: overrides?.moduleName ?? 'Module 1',
        description: '',
        goal: '',
        chapters: [
          {
            kind: 'chapter',
            name: overrides?.chapterName ?? 'Chapitre 1',
            description: overrides?.chapterDescription ?? 'Objectif pédagogique du chapitre.',
            goal: '',
            sections: [
              {
                kind: 'section',
                name: overrides?.sectionName ?? 'Section 1',
                description: '',
                origin: {
                  kind: 's3-learning-plan',
                  proposalKind: 's3-mock-preview',
                  executionMode: 'mock',
                  disclosure: 'S3 mock — pas une IA',
                  targetLevel: 'intermediate',
                  planModuleId: 'mod-1',
                  planBlockId: 'blk-1',
                  provenance: { kind: 'source', refs: [{ ...ref }] },
                },
              },
            ],
            origin: {
              kind: 's3-learning-plan',
              proposalKind: 's3-mock-preview',
              executionMode: 'mock',
              disclosure: 'S3 mock — pas une IA',
              targetLevel: 'intermediate',
              planModuleId: 'mod-1',
              planBlockId: 'blk-1',
              provenance: { kind: 'source', refs: [{ ...ref }] },
            },
          },
        ],
        origin: {
          kind: 's3-learning-plan',
          proposalKind: 's3-mock-preview',
          executionMode: 'mock',
          disclosure: 'S3 mock — pas une IA',
          targetLevel: 'intermediate',
          planModuleId: 'mod-1',
        },
      },
    ],
    notions: [],
    tags: [],
    links: [],
    notices: [
      {
        code: 'NO_NOTIONS_PROPOSED',
        message: overrides?.noticeMessage ?? 'Aucune notion proposée.',
      },
    ],
  };
}

function assertRegistryError(
  fn: () => unknown,
  expectedCode: S3CourseProposalRegistryError['code'],
  canaries: readonly string[] = [],
): S3CourseProposalRegistryError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof S3CourseProposalRegistryError);
  assert.equal(caught.code, expectedCode);
  assert.deepEqual(Object.keys(caught), ['code']);
  for (const canary of canaries) {
    assert.equal(caught.message.includes(canary), false);
    assert.equal((caught.stack ?? '').includes(canary), false);
  }
  return caught;
}

test('registers opaque server-side proposal IDs and supports single-use consume', () => {
  const clock = 1_000_000;
  const registry = makeS3CourseProposalRegistry({ now: () => clock });
  const candidate = makeMutableCandidate({ title: 'CANARY_OPAQUE_TITLE' });

  const first = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: candidate as unknown as S3CourseAdoptionCandidate,
  });
  const second = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: candidate as unknown as S3CourseAdoptionCandidate,
  });

  assert.notEqual(first.proposalId, second.proposalId);
  assert.match(first.proposalId, /^[A-Za-z0-9_-]{32,}$/u);
  assert.equal(first.proposalId.includes(DOMAIN_A), false);
  assert.equal(first.proposalId.includes(COURSE_1), false);
  assert.equal(first.proposalId.includes('CANARY_OPAQUE_TITLE'), false);
  assert.equal(first.issuedAt, 1_000_000);
  assert.equal(registry.size(), 2);

  const peeked = registry.get({
    proposalId: first.proposalId,
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    courseRevision: 3,
    structureRevision: 1,
  });
  assert.equal(peeked.proposalId, first.proposalId);
  assert.equal(peeked.candidate.title, 'CANARY_OPAQUE_TITLE');
  assert.equal(registry.size(), 2);

  const consumed = registry.consume({
    proposalId: first.proposalId,
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    courseRevision: 3,
    structureRevision: 1,
  });
  assert.equal(consumed.proposalId, first.proposalId);
  assert.equal(registry.size(), 1);

  assertRegistryError(
    () =>
      registry.consume({
        proposalId: first.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_NOT_FOUND',
  );
});

test('enforces domain, course, and revision scope without cross-course reuse or collateral deletion', () => {
  const registry = makeS3CourseProposalRegistry({ now: () => 5_000 });
  const candidate = makeMutableCandidate({ courseId: COURSE_1, expectedRevision: 4, expectedStructureRevision: 2 });

  const registered = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: candidate as unknown as S3CourseAdoptionCandidate,
  });

  // Wrong course
  assertRegistryError(
    () =>
      registry.consume({
        proposalId: registered.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_2,
        courseRevision: 4,
        structureRevision: 2,
      }),
    'PROPOSAL_SCOPE_MISMATCH',
  );

  // Wrong domain
  assertRegistryError(
    () =>
      registry.get({
        proposalId: registered.proposalId,
        domainId: DOMAIN_B,
        courseId: COURSE_1,
        courseRevision: 4,
        structureRevision: 2,
      }),
    'PROPOSAL_SCOPE_MISMATCH',
  );

  // Wrong courseRevision
  assertRegistryError(
    () =>
      registry.consume({
        proposalId: registered.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 5,
        structureRevision: 2,
      }),
    'PROPOSAL_REVISION_MISMATCH',
  );

  // Wrong structureRevision
  assertRegistryError(
    () =>
      registry.consume({
        proposalId: registered.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 4,
        structureRevision: 3,
      }),
    'PROPOSAL_REVISION_MISMATCH',
  );

  // Legitimate scope and revision still intact and consumable
  const resolved = registry.consume({
    proposalId: registered.proposalId,
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    courseRevision: 4,
    structureRevision: 2,
  });
  assert.equal(resolved.courseId, COURSE_1);
  assert.equal(registry.size(), 0);

  // Candidate belonging to COURSE_2 cannot be registered under COURSE_1
  assertRegistryError(
    () =>
      registry.register({
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        candidate: makeMutableCandidate({ courseId: COURSE_2 }) as unknown as S3CourseAdoptionCandidate,
      }),
    'INVALID_SCOPE',
  );
});

test('expires proposals strictly at TTL and prunes stale entries', () => {
  let clock = 10_000;
  const registry = makeS3CourseProposalRegistry({ ttlMs: 5_000, now: () => clock });
  const registered = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: makeMutableCandidate() as unknown as S3CourseAdoptionCandidate,
  });

  clock = 14_999;
  const beforeExpiry = registry.get({
    proposalId: registered.proposalId,
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    courseRevision: 3,
    structureRevision: 1,
  });
  assert.equal(beforeExpiry.expiresAt, 15_000);

  clock = 15_000;
  assertRegistryError(
    () =>
      registry.get({
        proposalId: registered.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_EXPIRED',
  );
  assert.equal(registry.size(), 0);

  const another = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: makeMutableCandidate() as unknown as S3CourseAdoptionCandidate,
  });
  clock = 25_000;
  assert.equal(registry.prune(), 1);
  assert.equal(registry.size(), 0);
  assertRegistryError(
    () =>
      registry.consume({
        proposalId: another.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_NOT_FOUND',
  );
});

test('enforces bounded global and per-course capacity after pruning expired entries', () => {
  let clock = 1_000;
  const registry = makeS3CourseProposalRegistry({
    ttlMs: 10_000,
    maxEntries: 3,
    maxEntriesPerCourse: 2,
    now: () => clock,
  });

  const c1a = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: makeMutableCandidate({ courseId: COURSE_1, title: 'C1-A' }) as unknown as S3CourseAdoptionCandidate,
  });
  clock += 10;
  const c2a = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_2,
    candidate: makeMutableCandidate({ courseId: COURSE_2, title: 'C2-A' }) as unknown as S3CourseAdoptionCandidate,
  });
  clock += 10;
  const c1b = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: makeMutableCandidate({ courseId: COURSE_1, title: 'C1-B' }) as unknown as S3CourseAdoptionCandidate,
  });
  assert.equal(registry.size(), 3);

  // Registering a 3rd entry for COURSE_1 evicts COURSE_1's oldest (c1a) while preserving COURSE_2 (c2a)
  clock += 10;
  const c1c = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: makeMutableCandidate({ courseId: COURSE_1, title: 'C1-C' }) as unknown as S3CourseAdoptionCandidate,
  });
  assert.equal(registry.size(), 3);

  assertRegistryError(
    () =>
      registry.get({
        proposalId: c1a.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_NOT_FOUND',
  );
  assert.equal(
    registry.get({
      proposalId: c2a.proposalId,
      domainId: DOMAIN_A,
      courseId: COURSE_2,
      courseRevision: 3,
      structureRevision: 1,
    }).candidate.title,
    'C2-A',
  );

  // Registering a 2nd entry for COURSE_2 exceeds global maxEntries (3) and evicts global oldest live (c2a)
  clock += 10;
  const c2b = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_2,
    candidate: makeMutableCandidate({ courseId: COURSE_2, title: 'C2-B' }) as unknown as S3CourseAdoptionCandidate,
  });
  assert.equal(registry.size(), 3);
  assertRegistryError(
    () =>
      registry.get({
        proposalId: c2a.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_2,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_NOT_FOUND',
  );
  assert.equal(
    registry.get({
      proposalId: c1b.proposalId,
      domainId: DOMAIN_A,
      courseId: COURSE_1,
      courseRevision: 3,
      structureRevision: 1,
    }).candidate.title,
    'C1-B',
  );
  assert.equal(
    registry.get({
      proposalId: c1c.proposalId,
      domainId: DOMAIN_A,
      courseId: COURSE_1,
      courseRevision: 3,
      structureRevision: 1,
    }).candidate.title,
    'C1-C',
  );
  assert.equal(
    registry.get({
      proposalId: c2b.proposalId,
      domainId: DOMAIN_A,
      courseId: COURSE_2,
      courseRevision: 3,
      structureRevision: 1,
    }).candidate.title,
    'C2-B',
  );
});

test('stores and returns independent deeply frozen copies isolated from caller mutations', () => {
  const registry = makeS3CourseProposalRegistry({ now: () => 2_000 });
  const inputCandidate = makeMutableCandidate({ title: 'Titre initial', moduleName: 'Module initial' });

  const registered = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: inputCandidate as unknown as S3CourseAdoptionCandidate,
  });

  // Mutate the caller's original object deeply after registration
  inputCandidate.title = 'Titre piraté';
  inputCandidate.corpusSourceIds.push('66666666-6666-4666-8666-666666666666');
  inputCandidate.modules[0]!.name = 'Module piraté';
  inputCandidate.modules[0]!.chapters[0]!.description = 'Description piratée';
  inputCandidate.modules[0]!.chapters[0]!.sections[0]!.name = 'Section piratée';
  inputCandidate.modules[0]!.chapters[0]!.origin.provenance.refs[0]!.sourceName = 'Source piratée';

  const fetchedA = registry.get({
    proposalId: registered.proposalId,
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    courseRevision: 3,
    structureRevision: 1,
  });
  const fetchedB = registry.get({
    proposalId: registered.proposalId,
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    courseRevision: 3,
    structureRevision: 1,
  });

  assert.notEqual(registered, fetchedA);
  assert.notEqual(fetchedA, fetchedB);
  assert.equal(fetchedA.candidate, fetchedB.candidate, 'the canonical snapshot is deeply frozen');
  assert.notEqual(fetchedA.candidate, inputCandidate as unknown as S3CourseAdoptionCandidate);

  assert.equal(fetchedA.candidate.title, 'Titre initial');
  assert.equal(fetchedA.candidate.corpusSourceIds.length, 1);
  assert.equal(fetchedA.candidate.modules[0]!.name, 'Module initial');
  assert.equal(fetchedA.candidate.modules[0]!.chapters[0]!.description, 'Objectif pédagogique du chapitre.');
  assert.equal(fetchedA.candidate.modules[0]!.chapters[0]!.sections[0]!.name, 'Section 1');

  // Verify deep freeze across nested structures
  assert.equal(Object.isFrozen(fetchedA), true);
  assert.equal(Object.isFrozen(fetchedA.candidate), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.preview), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.course), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.corpusSourceIds), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.sourceVersions), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.sourceVersions[0]), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.modules), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.modules[0]), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.modules[0]!.chapters[0]), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.modules[0]!.chapters[0]!.sections[0]), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.modules[0]!.chapters[0]!.origin.provenance.refs[0]), true);
  assert.equal(Object.isFrozen(fetchedA.candidate.notices[0]), true);

  assert.throws(() => {
    (fetchedA.candidate as { title: string }).title = 'Mutation interdite';
  }, TypeError);
  assert.throws(() => {
    (fetchedA.candidate.modules as unknown[]).push({});
  }, TypeError);
});

test('never leaks candidate text or untrusted payloads in error messages', () => {
  let clock = 1_000;
  const registry = makeS3CourseProposalRegistry({ ttlMs: 500, now: () => clock });
  const canaries = [
    'SECRET_CANARY_TITLE',
    'SECRET_CANARY_MODULE',
    'SECRET_CANARY_CHAPTER',
    'SECRET_CANARY_OBJECTIVE',
    'SECRET_CANARY_SECTION',
    'SECRET_CANARY_SOURCE_NAME',
    'SECRET_CANARY_NOTICE',
    'UNTRUSTED_BAD_PROPOSAL_ID',
  ];

  const candidate = makeMutableCandidate({
    title: 'SECRET_CANARY_TITLE',
    moduleName: 'SECRET_CANARY_MODULE',
    chapterName: 'SECRET_CANARY_CHAPTER',
    chapterDescription: 'SECRET_CANARY_OBJECTIVE',
    sectionName: 'SECRET_CANARY_SECTION',
    sourceName: 'SECRET_CANARY_SOURCE_NAME',
    noticeMessage: 'SECRET_CANARY_NOTICE',
  });

  const registered = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: candidate as unknown as S3CourseAdoptionCandidate,
  });

  assertRegistryError(
    () =>
      registry.register({
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        candidate: {
          ...candidate,
          automatic: true,
        } as unknown as S3CourseAdoptionCandidate,
      }),
    'INVALID_CANDIDATE',
    canaries,
  );

  assertRegistryError(
    () =>
      registry.get({
        proposalId: 'UNTRUSTED_BAD_PROPOSAL_ID',
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'INVALID_PROPOSAL_ID',
    canaries,
  );

  assertRegistryError(
    () =>
      registry.get({
        proposalId: registered.proposalId,
        domainId: DOMAIN_B,
        courseId: COURSE_2,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_SCOPE_MISMATCH',
    canaries,
  );

  assertRegistryError(
    () =>
      registry.get({
        proposalId: registered.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 99,
        structureRevision: 1,
      }),
    'PROPOSAL_REVISION_MISMATCH',
    canaries,
  );

  clock += 500;
  assertRegistryError(
    () =>
      registry.consume({
        proposalId: registered.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_EXPIRED',
    canaries,
  );
});

test('rejects invalid configuration, tampered candidates, and supports course invalidation', () => {
  assertRegistryError(
    () => makeS3CourseProposalRegistry({ ttlMs: 0 }),
    'INVALID_REGISTRY_CONFIG',
  );
  assertRegistryError(
    () => makeS3CourseProposalRegistry({ ttlMs: MAX_S3_PROPOSAL_TTL_MS + 1 }),
    'INVALID_REGISTRY_CONFIG',
  );
  assertRegistryError(
    () => makeS3CourseProposalRegistry({ maxEntries: MAX_S3_PROPOSAL_CAPACITY + 1 }),
    'INVALID_REGISTRY_CONFIG',
  );
  assertRegistryError(
    () => makeS3CourseProposalRegistry({ maxEntries: 2, maxEntriesPerCourse: 3 }),
    'INVALID_REGISTRY_CONFIG',
  );

  const registry = makeS3CourseProposalRegistry();

  const trapCandidate = makeMutableCandidate();
  Object.defineProperty(trapCandidate, 'title', {
    enumerable: true,
    get() {
      return 'Getter non autorisé';
    },
  });
  assertRegistryError(
    () =>
      registry.register({
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        candidate: trapCandidate as unknown as S3CourseAdoptionCandidate,
      }),
    'INVALID_CANDIDATE',
  );

  const invalidNotionsCandidate = makeMutableCandidate();
  (invalidNotionsCandidate.notions as unknown[]).push({ name: 'Notion injectée' });
  assertRegistryError(
    () =>
      registry.register({
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        candidate: invalidNotionsCandidate as unknown as S3CourseAdoptionCandidate,
      }),
    'INVALID_CANDIDATE',
  );

  const p1 = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_1,
    candidate: makeMutableCandidate({ courseId: COURSE_1 }) as unknown as S3CourseAdoptionCandidate,
  });
  const p2 = registry.register({
    domainId: DOMAIN_A,
    courseId: COURSE_2,
    candidate: makeMutableCandidate({ courseId: COURSE_2 }) as unknown as S3CourseAdoptionCandidate,
  });

  assert.equal(registry.invalidateCourse(DOMAIN_A, COURSE_1), 1);
  assert.equal(registry.size(), 1);
  assertRegistryError(
    () =>
      registry.get({
        proposalId: p1.proposalId,
        domainId: DOMAIN_A,
        courseId: COURSE_1,
        courseRevision: 3,
        structureRevision: 1,
      }),
    'PROPOSAL_NOT_FOUND',
  );
  assert.equal(registry.invalidate(DOMAIN_B, COURSE_2, p2.proposalId), false);
  assert.equal(registry.invalidate(DOMAIN_A, COURSE_2, p2.proposalId), true);
  assert.equal(registry.size(), 0);
});

test('accepts shared chapter and section references like the real candidate builder', () => {
  const registry = makeS3CourseProposalRegistry();
  const candidate = makeMutableCandidate();
  const chapter = candidate.modules[0]!.chapters[0]!;
  chapter.sections[0]!.origin.provenance.refs[0] = chapter.origin.provenance.refs[0]!;
  const result = registry.register({ domainId: DOMAIN_A, courseId: COURSE_1, candidate });
  const retained = result.candidate.modules[0]!.chapters[0]!;
  assert.deepEqual(retained.origin.provenance.refs[0], retained.sections[0]!.origin.provenance.refs[0]);
  assertRegistryError(() => registry.register({ domainId: DOMAIN_A, courseId: COURSE_1,
    candidate: { ...candidate, title: 'x'.repeat(512 * 1024 + 1) },
  }), 'INVALID_CANDIDATE');
});
