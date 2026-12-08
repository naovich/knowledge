import { randomBytes } from 'node:crypto';

import type { S3CourseAdoptionCandidate } from './s3-course-adoption-plan.ts';

export const DEFAULT_S3_PROPOSAL_TTL_MS = 15 * 60 * 1000;
export const MAX_S3_PROPOSAL_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_S3_PROPOSAL_CAPACITY = 64;
export const MAX_S3_PROPOSAL_CAPACITY = 1024;
export const DEFAULT_S3_PROPOSAL_PER_COURSE_CAPACITY = 16;

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const proposalIdPattern = /^[A-Za-z0-9_-]{32}$/u;
const maximumCloneDepth = 32;

export type S3CourseProposalRegistryErrorCode =
  | 'INVALID_REGISTRY_CONFIG'
  | 'INVALID_SCOPE'
  | 'INVALID_REVISION'
  | 'INVALID_CANDIDATE'
  | 'INVALID_PROPOSAL_ID'
  | 'PROPOSAL_NOT_FOUND'
  | 'PROPOSAL_EXPIRED'
  | 'PROPOSAL_SCOPE_MISMATCH'
  | 'PROPOSAL_REVISION_MISMATCH';

export class S3CourseProposalRegistryError extends Error {
  readonly code: S3CourseProposalRegistryErrorCode;

  constructor(code: S3CourseProposalRegistryErrorCode, message: string) {
    super(message);
    Object.defineProperty(this, 'name', { value: 'S3CourseProposalRegistryError', configurable: true });
    this.code = code;
  }
}

export type S3CourseProposalRegistryOptions = Readonly<{
  ttlMs?: number;
  maxEntries?: number;
  maxEntriesPerCourse?: number;
  now?: () => number;
}>;

export type RegisterS3CourseProposalInput = Readonly<{
  domainId: string;
  courseId: string;
  courseRevision?: number;
  structureRevision?: number;
  candidate: S3CourseAdoptionCandidate;
}>;

export type ResolveS3CourseProposalInput = Readonly<{
  proposalId: string;
  domainId: string;
  courseId: string;
  courseRevision: number;
  structureRevision: number;
}>;

export type RegisteredS3CourseProposal = Readonly<{
  proposalId: string;
  domainId: string;
  courseId: string;
  courseRevision: number;
  structureRevision: number;
  issuedAt: number;
  expiresAt: number;
  candidate: S3CourseAdoptionCandidate;
}>;

export type S3CourseProposalRegistry = Readonly<{
  register(input: RegisterS3CourseProposalInput): RegisteredS3CourseProposal;
  get(input: ResolveS3CourseProposalInput): RegisteredS3CourseProposal;
  consume(input: ResolveS3CourseProposalInput): RegisteredS3CourseProposal;
  invalidate(domainId: string, courseId: string, proposalId: string): boolean;
  invalidateCourse(domainId: string, courseId: string): number;
  prune(): number;
  size(): number;
}>;

type StoredProposalEntry = Readonly<{
  proposalId: string;
  domainId: string;
  courseId: string;
  courseRevision: number;
  structureRevision: number;
  issuedAt: number;
  expiresAt: number;
  candidate: S3CourseAdoptionCandidate;
}>;

function fail(code: S3CourseProposalRegistryErrorCode, message: string): never {
  throw new S3CourseProposalRegistryError(code, message);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function clonePlainValue<T>(value: T, depth = 0, seen = new WeakSet<object>(), budget = { nodes: 65_536, chars: 512 * 1024 }): T {
  if (--budget.nodes < 0 || depth > maximumCloneDepth || (typeof value === 'string' && (budget.chars -= value.length) < 0)) {
    fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || value === undefined) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
    }
    return value;
  }
  if (typeof value !== 'object') {
    fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
  }
  if (seen.has(value)) {
    fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
  }
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      if (value.length > budget.nodes) fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
      const copy: unknown[] = new Array(value.length);
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor || !('value' in descriptor)) {
          fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
        }
        copy[index] = clonePlainValue(descriptor.value, depth + 1, seen, budget);
      }
      return Object.freeze(copy) as unknown as T;
    }

    if (!isPlainRecord(value)) {
      fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
    }

    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if ((budget.chars -= key.length) < 0) fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !('value' in descriptor)) {
        fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
      }
      Object.defineProperty(copy, key, {
        value: clonePlainValue(descriptor.value, depth + 1, seen, budget),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return Object.freeze(copy) as T;
  } finally { seen.delete(value); }
}

function assertValidScope(domainId: unknown, courseId: unknown): void {
  if (
    typeof domainId !== 'string' ||
    typeof courseId !== 'string' ||
    !uuidPattern.test(domainId) ||
    !uuidPattern.test(courseId)
  ) {
    fail('INVALID_SCOPE', 'The domain and course scope for the S3 proposal is invalid.');
  }
}

function assertValidRevisions(courseRevision: unknown, structureRevision: unknown): void {
  if (
    typeof courseRevision !== 'number' ||
    typeof structureRevision !== 'number' ||
    !Number.isSafeInteger(courseRevision) ||
    courseRevision < 1 ||
    !Number.isSafeInteger(structureRevision) ||
    structureRevision < 0
  ) {
    fail('INVALID_REVISION', 'The course and structure revisions for the S3 proposal are invalid.');
  }
}

function assertValidProposalId(proposalId: unknown): asserts proposalId is string {
  if (typeof proposalId !== 'string' || !proposalIdPattern.test(proposalId)) {
    fail('INVALID_PROPOSAL_ID', 'The S3 course proposal identifier is invalid.');
  }
}

/** Only internally built candidates enter this registry. Full semantic validation
 * belongs to the candidate builder and to the authoritative store before writes. */
function validateCandidate(candidate: unknown, courseId: string): asserts candidate is S3CourseAdoptionCandidate {
  if (!isPlainRecord(candidate) || candidate.schemaVersion !== 1 || candidate.candidateKind !== 's3-course-adoption' ||
      candidate.automatic !== false || candidate.requiresExplicitApplication !== true || !isPlainRecord(candidate.course))
    fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
  for (const field of ['notions', 'tags', 'links'] as const) {
    if (!Array.isArray(candidate[field]) || candidate[field].length !== 0)
      fail('INVALID_CANDIDATE', 'The S3 course adoption candidate is invalid.');
  }
  if (candidate.course.id !== courseId) fail('INVALID_SCOPE', 'The S3 course adoption candidate belongs to a different course.');
  assertValidRevisions(candidate.course.expectedRevision, candidate.course.expectedStructureRevision);
}

function exportProposal(entry: StoredProposalEntry): RegisteredS3CourseProposal {
  return Object.freeze({
    proposalId: entry.proposalId,
    domainId: entry.domainId,
    courseId: entry.courseId,
    courseRevision: entry.courseRevision,
    structureRevision: entry.structureRevision,
    issuedAt: entry.issuedAt,
    expiresAt: entry.expiresAt,
    candidate: entry.candidate,
  });
}

export function makeS3CourseProposalRegistry(
  options: S3CourseProposalRegistryOptions = {},
): S3CourseProposalRegistry {
  const ttlMs = options.ttlMs ?? DEFAULT_S3_PROPOSAL_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_S3_PROPOSAL_CAPACITY;
  const maxEntriesPerCourse =
    options.maxEntriesPerCourse ?? Math.min(DEFAULT_S3_PROPOSAL_PER_COURSE_CAPACITY, maxEntries);
  const now = options.now ?? (() => Date.now());

  if (
    !Number.isSafeInteger(ttlMs) ||
    ttlMs < 1 ||
    ttlMs > MAX_S3_PROPOSAL_TTL_MS ||
    !Number.isSafeInteger(maxEntries) ||
    maxEntries < 1 ||
    maxEntries > MAX_S3_PROPOSAL_CAPACITY ||
    !Number.isSafeInteger(maxEntriesPerCourse) ||
    maxEntriesPerCourse < 1 ||
    maxEntriesPerCourse > maxEntries ||
    typeof now !== 'function'
  ) {
    fail('INVALID_REGISTRY_CONFIG', 'Invalid S3 course proposal registry configuration.');
  }

  const entries = new Map<string, StoredProposalEntry>();

  function readNow(): number {
    const timestamp = now();
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0) {
      fail('INVALID_REGISTRY_CONFIG', 'Invalid S3 course proposal registry configuration.');
    }
    return timestamp;
  }

  function pruneAt(currentNow: number): number {
    let removed = 0;
    for (const [proposalId, entry] of entries) {
      if (currentNow >= entry.expiresAt) {
        entries.delete(proposalId);
        removed += 1;
      }
    }
    return removed;
  }

  function evictCourseExcess(domainId: string, courseId: string): void {
    const matchingIds: string[] = [];
    for (const [proposalId, entry] of entries) {
      if (entry.domainId === domainId && entry.courseId === courseId) {
        matchingIds.push(proposalId);
      }
    }
    let excess = matchingIds.length - (maxEntriesPerCourse - 1);
    let index = 0;
    while (excess > 0 && index < matchingIds.length) {
      entries.delete(matchingIds[index]!);
      index += 1;
      excess -= 1;
    }
  }

  function evictGlobalExcess(): void {
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  }

  function generateProposalId(): string {
    for (;;) {
      const proposalId = randomBytes(24).toString('base64url');
      if (!entries.has(proposalId)) return proposalId;
    }
  }

  function resolveEntry(input: ResolveS3CourseProposalInput): StoredProposalEntry {
    if (!isPlainRecord(input)) {
      fail('INVALID_SCOPE', 'The domain and course scope for the S3 proposal is invalid.');
    }
    assertValidProposalId(input.proposalId);
    assertValidScope(input.domainId, input.courseId);
    assertValidRevisions(input.courseRevision, input.structureRevision);

    const entry = entries.get(input.proposalId);
    if (!entry) {
      fail('PROPOSAL_NOT_FOUND', 'The S3 course proposal was not found.');
    }

    if (entry.domainId !== input.domainId || entry.courseId !== input.courseId) {
      fail('PROPOSAL_SCOPE_MISMATCH', 'The S3 course proposal does not belong to the requested domain or course.');
    }

    if (readNow() >= entry.expiresAt) {
      entries.delete(input.proposalId);
      fail('PROPOSAL_EXPIRED', 'The S3 course proposal has expired.');
    }

    if (
      entry.courseRevision !== input.courseRevision ||
      entry.structureRevision !== input.structureRevision
    ) {
      fail('PROPOSAL_REVISION_MISMATCH', 'The S3 course proposal does not match the current course revision.');
    }

    return entry;
  }

  return Object.freeze({
    register(input: RegisterS3CourseProposalInput): RegisteredS3CourseProposal {
      if (!isPlainRecord(input)) {
        fail('INVALID_SCOPE', 'The domain and course scope for the S3 proposal is invalid.');
      }
      assertValidScope(input.domainId, input.courseId);

      if (input.courseRevision !== undefined || input.structureRevision !== undefined) {
        assertValidRevisions(
          input.courseRevision ?? 1,
          input.structureRevision ?? 0,
        );
      }

      const clonedCandidate = clonePlainValue(input.candidate);
      validateCandidate(clonedCandidate, input.courseId);

      const expectedRevision = clonedCandidate.course.expectedRevision;
      const expectedStructureRevision = clonedCandidate.course.expectedStructureRevision;

      if (
        (input.courseRevision !== undefined && input.courseRevision !== expectedRevision) ||
        (input.structureRevision !== undefined && input.structureRevision !== expectedStructureRevision)
      ) {
        fail('PROPOSAL_REVISION_MISMATCH', 'The S3 course proposal does not match the current course revision.');
      }

      const issuedAt = readNow();
      pruneAt(issuedAt);
      evictCourseExcess(input.domainId, input.courseId);
      evictGlobalExcess();

      const proposalId = generateProposalId();
      const entry: StoredProposalEntry = Object.freeze({
        proposalId,
        domainId: input.domainId,
        courseId: input.courseId,
        courseRevision: expectedRevision,
        structureRevision: expectedStructureRevision,
        issuedAt,
        expiresAt: issuedAt + ttlMs,
        candidate: clonedCandidate,
      });

      entries.set(proposalId, entry);
      return exportProposal(entry);
    },

    get(input: ResolveS3CourseProposalInput): RegisteredS3CourseProposal {
      return exportProposal(resolveEntry(input));
    },

    consume(input: ResolveS3CourseProposalInput): RegisteredS3CourseProposal {
      const entry = resolveEntry(input);
      entries.delete(entry.proposalId);
      return exportProposal(entry);
    },

    invalidate(domainId: string, courseId: string, proposalId: string): boolean {
      assertValidScope(domainId, courseId);
      assertValidProposalId(proposalId);
      const entry = entries.get(proposalId);
      if (!entry || entry.domainId !== domainId || entry.courseId !== courseId) return false;
      return entries.delete(proposalId);
    },

    invalidateCourse(domainId: string, courseId: string): number {
      assertValidScope(domainId, courseId);
      let removed = 0;
      for (const [proposalId, entry] of entries) {
        if (entry.domainId === domainId && entry.courseId === courseId) {
          entries.delete(proposalId);
          removed += 1;
        }
      }
      return removed;
    },

    prune(): number {
      return pruneAt(readNow());
    },

    size(): number {
      return entries.size;
    },
  });
}
