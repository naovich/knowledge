import type { Tag, TagTarget } from './tags.ts';

// Read-only view of the authoritative library stores. Tag associations only keep kind+targetId,
// so the hierarchy (and therefore the exact TagTarget) is resolved from these stores at request time.
export type TagLibrary = {
  domains: { list(): Promise<Array<{ id: string; name: string }>> };
  courses: { list(domainId: string): Promise<Array<{ id: string; name: string }>> };
  structure: { list(domainId: string, courseId: string): Promise<Array<{ id: string; parentId: string; kind: 'module' | 'chapter' | 'section'; name: string; position: number }>> };
  notions: { list(domainId: string, courseId: string, sectionId: string): Promise<Array<{ id: string; name: string }>> };
};
export type TagContentRef = { kind: TagTarget['kind']; targetId: string };
export type TagContextEntry = { kind: TagTarget['kind']; id: string; name: string };
export type TagContentItem = { target: TagTarget; name: string; context: TagContextEntry[] };
export type TagContentsLimitation = { code: 'TAG_CONTENTS_SCAN_LIMIT' | 'TAG_CONTENTS_ITEM_LIMIT'; message: string };
export type TagContents = {
  tag: Tag;
  items: TagContentItem[];
  total: number;
  complete: boolean;
  limitation: TagContentsLimitation | null;
};
export type TagContentsLimits = { maxItems: number; maxStoreReads: number };
export const defaultTagContentsLimits: TagContentsLimits = { maxItems: 500, maxStoreReads: 2000 };

const below: Record<TagTarget['kind'], number> = { domain: 0, course: 1, module: 2, chapter: 2, section: 2, notion: 3 };

class Stop extends Error {
  readonly limitation: TagContentsLimitation;
  constructor(limitation: TagContentsLimitation) { super(limitation.code); this.limitation = limitation; }
}

/**
 * Resolves associations of one tag against the active library, matching by exact kind + ID only
 * (never by label). Associations whose target is no longer in the active library are omitted.
 * Traversal stops as soon as every associated ID has been found, and bounded caps are surfaced
 * through `complete`/`limitation` rather than silently truncating.
 */
export async function resolveTagContents(
  library: TagLibrary,
  tag: Tag,
  refs: TagContentRef[],
  limits: TagContentsLimits = defaultTagContentsLimits,
): Promise<TagContents> {
  const wanted = new Map<TagTarget['kind'], Set<string>>();
  for (const ref of refs) {
    const ids = wanted.get(ref.kind) ?? new Set<string>();
    ids.add(ref.targetId);
    wanted.set(ref.kind, ids);
  }
  let remaining = [...wanted.values()].reduce((sum, ids) => sum + ids.size, 0);
  // Remaining wanted IDs per depth, so a subtree is only read while something below it is still missing.
  const deeper: number[] = [0, 0, 0, 0];
  for (const [kind, ids] of wanted) deeper[below[kind]] += ids.size;
  const needsBelow = (depth: number) => deeper.slice(depth).some(count => count > 0);

  const items: TagContentItem[] = [];
  let reads = 0;
  const read = async <T>(load: () => Promise<T>) => {
    if (reads >= limits.maxStoreReads)
      throw new Stop({ code: 'TAG_CONTENTS_SCAN_LIMIT', message: 'La bibliothèque est trop grande pour un filtrage complet : seuls les premiers contenus trouvés sont affichés.' });
    reads += 1;
    return await load();
  };
  const take = (target: TagTarget, name: string, context: TagContextEntry[]) => {
    const ids = wanted.get(target.kind);
    if (!ids?.delete(target.id)) return;
    remaining -= 1;
    deeper[below[target.kind]] -= 1;
    if (items.length >= limits.maxItems)
      throw new Stop({ code: 'TAG_CONTENTS_ITEM_LIMIT', message: 'Ce tag contient plus de ' + limits.maxItems + ' contenus : seuls les premiers sont affichés.' });
    items.push({ target, name, context });
  };

  let limitation: TagContentsLimitation | null = null;
  try {
    if (remaining > 0) {
      for (const domain of await read(() => library.domains.list())) {
        const domainCtx: TagContextEntry = { kind: 'domain', id: domain.id, name: domain.name };
        take({ kind: 'domain', id: domain.id }, domain.name, []);
        if (remaining === 0) break;
        if (!needsBelow(1)) continue;
        for (const course of await read(() => library.courses.list(domain.id))) {
          const courseCtx: TagContextEntry = { kind: 'course', id: course.id, name: course.name };
          take({ kind: 'course', id: course.id, domainId: domain.id }, course.name, [domainCtx]);
          if (remaining === 0) break;
          if (!needsBelow(2)) continue;
          const nodes = await read(() => library.structure.list(domain.id, course.id));
          const children = new Map<string, typeof nodes>();
          for (const node of nodes) children.set(node.parentId, [...children.get(node.parentId) ?? [], node]);
          for (const list of children.values()) list.sort((a, b) => a.position - b.position);
          const visit = async (parentId: string, path: TagContextEntry[], seen: Set<string>): Promise<void> => {
            for (const node of children.get(parentId) ?? []) {
              if (remaining === 0 || seen.has(node.id)) return;
              seen.add(node.id);
              const context = [domainCtx, courseCtx, ...path];
              take({ kind: node.kind, id: node.id, domainId: domain.id, courseId: course.id }, node.name, context);
              const nodeCtx: TagContextEntry = { kind: node.kind, id: node.id, name: node.name };
              if (node.kind === 'section' && needsBelow(3)) {
                for (const notion of await read(() => library.notions.list(domain.id, course.id, node.id))) {
                  take({ kind: 'notion', id: notion.id, domainId: domain.id, courseId: course.id, sectionId: node.id },
                    notion.name, [...context, nodeCtx]);
                  if (remaining === 0) return;
                }
              }
              await visit(node.id, [...path, nodeCtx], seen);
            }
          };
          await visit(course.id, [], new Set());
          if (remaining === 0) break;
        }
        if (remaining === 0) break;
      }
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    limitation = error.limitation;
  }
  return { tag, items, total: items.length, complete: limitation === null, limitation };
}
