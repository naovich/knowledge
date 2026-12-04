import type { CourseStructureStore, StructureNode } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import type { DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';

const kinds = ['domain', 'course', 'module', 'chapter', 'section', 'notion'] as const;
type Kind = typeof kinds[number];
export type ContentIdentity = { kind: Kind; id: string };
export type CanonicalScope = ContentIdentity & {
  name: string;
  domainId: string;
  courseId?: string;
  moduleId?: string;
  chapterId?: string;
  sectionId?: string;
  parentId?: string;
};
type FailureReason = 'scan_limit' | 'store_unavailable' | 'inconsistent_hierarchy' | 'ambiguous_identity';
export type IdentityResolution =
  | { status: 'found'; scope: CanonicalScope }
  | { status: 'not_found' }
  | { status: 'unreliable'; reason: FailureReason };

type Hierarchy = {
  domains: Pick<DomainStore, 'list'>;
  courses: Pick<CourseStore, 'list'>;
  structure: Pick<CourseStructureStore, 'list'>;
  notions: Pick<NotionStore, 'list'>;
};
type Budget = { maxRows?: number; maxCollections?: number };
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const supported = (value: unknown): value is Kind => kinds.some(kind => kind === value);

class Inconclusive extends Error {
  readonly reason: FailureReason;
  constructor(reason: FailureReason) {
    super(reason);
    this.reason = reason;
  }
}

function bound(value: number | undefined, maximum: number) {
  if (value === undefined) return maximum;
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
    throw new RangeError('Bounds must be positive integers within the local resolver limits.');
  return value;
}

function verifyLabel(value: { id: string; name: string }) {
  if (!uuid(value.id) || typeof value.name !== 'string' || !value.name.trim())
    throw new Inconclusive('inconsistent_hierarchy');
}

type Branch = Pick<CanonicalScope, 'moduleId' | 'chapterId' | 'sectionId'>;
function indexBranch(nodes: StructureNode[], courseId: string) {
  const indexed = new Map<string, { node: StructureNode; branch: Branch }>();
  // The core store returns canonical preorder. A child must appear after its real parent.
  for (const node of nodes) {
    verifyLabel(node);
    if (node.id === courseId || indexed.has(node.id)) throw new Inconclusive('inconsistent_hierarchy');
    const parent = indexed.get(node.parentId);
    let branch: Branch;
    if (node.kind === 'module' && node.parentId === courseId) branch = { moduleId: node.id };
    else if (node.kind === 'chapter' && parent?.node.kind === 'module')
      branch = { ...parent.branch, chapterId: node.id };
    else if (node.kind === 'section' && parent?.node.kind === 'chapter')
      branch = { ...parent.branch, sectionId: node.id };
    else throw new Inconclusive('inconsistent_hierarchy');
    indexed.set(node.id, { node, branch });
  }
  return indexed;
}

/**
 * Read-only prerequisite for structural transactions. The current stores do not
 * offer a transactional snapshot; this result is never a mutation precondition
 * on its own. Scan all relevant branches to reject ambiguous identities rather
 * than guessing a first match. Never turn a truncated or failed scan into a 404.
 */
export function makeCanonicalIdentityResolver(hierarchy: Hierarchy, budget: Budget = {}) {
  const maxRows = bound(budget.maxRows, 10_000);
  const maxCollections = bound(budget.maxCollections, 600);
  return async function resolve(identity: ContentIdentity): Promise<IdentityResolution> {
    if (!supported(identity?.kind) || !uuid(identity?.id))
      throw new ApiError(400, 'INVALID_CONTENT_IDENTITY', 'Identifie un type de contenu et son identifiant stable.');

    let rows = 0, collections = 0;
    async function read<T>(list: () => Promise<T[]>): Promise<T[]> {
      if (++collections > maxCollections) throw new Inconclusive('scan_limit');
      let result: T[];
      try { result = await list(); }
      catch (error) {
        // A parent just returned by a collection cannot reliably vanish in this same lookup.
        if (error instanceof ApiError && error.status === 404) throw new Inconclusive('inconsistent_hierarchy');
        throw new Inconclusive('store_unavailable');
      }
      if (!Array.isArray(result)) throw new Inconclusive('inconsistent_hierarchy');
      rows += result.length;
      if (rows > maxRows) throw new Inconclusive('scan_limit');
      return result;
    }

    let match: CanonicalScope | undefined;
    const seen = new Set<string>();
    function observe(kind: Kind, item: { id: string; name: string }, location: Omit<CanonicalScope, keyof ContentIdentity | 'name'>) {
      verifyLabel(item);
      const key = kind + ':' + item.id;
      if (seen.has(key)) throw new Inconclusive('ambiguous_identity');
      seen.add(key);
      if (identity.kind !== kind || identity.id !== item.id) return;
      match = { kind, id: item.id, name: item.name, ...location };
    }

    try {
      const domains = await read(() => hierarchy.domains.list());
      for (const domain of domains) {
        const domainId = domain.id;
        observe('domain', domain, { domainId });
        if (identity.kind === 'domain') continue;

        const courses = await read(() => hierarchy.courses.list(domainId));
        for (const course of courses) {
          if (course.domainId !== domainId) throw new Inconclusive('inconsistent_hierarchy');
          const courseId = course.id;
          observe('course', course, { domainId, courseId, parentId: domainId });
          if (identity.kind === 'course') continue;

          const nodes = await read(() => hierarchy.structure.list(domainId, courseId));
          const indexed = indexBranch(nodes, courseId);
          for (const { node, branch } of indexed.values()) {
            observe(node.kind, node, { domainId, courseId, ...branch, parentId: node.parentId });
            if (identity.kind !== 'notion' || node.kind !== 'section') continue;
            const sectionId = node.id;
            const notions = await read(() => hierarchy.notions.list(domainId, courseId, sectionId));
            for (const notion of notions) {
              if (notion.sectionId !== sectionId) throw new Inconclusive('inconsistent_hierarchy');
              observe('notion', notion, { domainId, courseId, ...branch, parentId: sectionId });
            }
          }
        }
      }
      return match ? { status: 'found', scope: match } : { status: 'not_found' };
    } catch (error) {
      if (error instanceof Inconclusive) return { status: 'unreliable', reason: error.reason };
      throw error;
    }
  };
}
