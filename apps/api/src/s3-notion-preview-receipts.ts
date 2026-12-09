import { randomBytes } from 'node:crypto';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const digest = /^[a-f0-9]{64}$/u;
const receiptPattern = /^[A-Za-z0-9_-]{32}$/u;

type Scope = Readonly<{
  domainId: string;
  courseId: string;
  courseRevision: number;
  structureRevision: number;
}>;

type Passage = Readonly<{ sourceId: string; blockId: string; preparedVersion: string }>;
type Notion = Readonly<{ id: string; label: string; definition?: string; refs: readonly Passage[] }>;
type Receipt = Readonly<{ id: string; expiresAt: number }>;
type Lookup =
  | Readonly<{ ok: true; notion: Notion }>
  | Readonly<{ ok: false; code: 'unavailable' | 'stale' }>;

const text = (value: string, limit: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit;

function validScope(scope: Scope) {
  return uuid.test(scope.domainId) && uuid.test(scope.courseId) &&
    Number.isSafeInteger(scope.courseRevision) && scope.courseRevision >= 1 &&
    Number.isSafeInteger(scope.structureRevision) && scope.structureRevision >= 0;
}

/** Server-only, read-only receipt foundation. A receipt is not authorization to
 * write: a future caller must require explicit confirmation and revalidate the
 * actual course, destination, and source snapshots at the write boundary. */
export function makeS3NotionPreviewReceipts({ now = Date.now, ttlMs = 15 * 60_000, capacity = 32 } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 30 * 60_000 ||
    !Number.isSafeInteger(capacity) || capacity < 1 || capacity > 64)
    throw new TypeError('Invalid S3 notion preview receipt limits.');

  const entries = new Map<string, { scope: Scope; expiresAt: number; notions: Map<string, Notion>; structureProposalId?: string }>();

  function prune(at: number) {
    for (const [id, entry] of entries) if (at >= entry.expiresAt) entries.delete(id);
  }

  return {
    /** Accept only server-built suggestions after the model preview has been validated. */
    register(scope: Scope, notions: readonly Notion[], structureProposalId?: string): Receipt | undefined {
      if (!validScope(scope) || !notions.length || notions.length > 256 ||
        (structureProposalId!==undefined&&!receiptPattern.test(structureProposalId))) return;
      const snapshot = new Map<string, Notion>();
      let size = 0;
      for (const notion of notions) {
        if (!identifier.test(notion.id) || snapshot.has(notion.id) || !text(notion.label, 300) ||
          (notion.definition !== undefined && !text(notion.definition, 4000)) ||
          !notion.refs.length || notion.refs.length > 256) return;
        const refs: Passage[] = [];
        const seen = new Set<string>();
        const versions = new Map<string, string>();
        size += notion.id.length + notion.label.length + (notion.definition?.length ?? 0);
        for (const ref of notion.refs) {
          if (!uuid.test(ref.sourceId) || !identifier.test(ref.blockId) || !digest.test(ref.preparedVersion)) return;
          const refKey = ref.sourceId + ':' + ref.blockId;
          if (seen.has(refKey) || (versions.has(ref.sourceId) && versions.get(ref.sourceId) !== ref.preparedVersion)) return;
          seen.add(refKey);
          versions.set(ref.sourceId, ref.preparedVersion);
          size += ref.sourceId.length + ref.blockId.length + ref.preparedVersion.length;
          if (size > 512_000) return;
          refs.push(Object.freeze({ sourceId: ref.sourceId, blockId: ref.blockId, preparedVersion: ref.preparedVersion }));
        }
        snapshot.set(notion.id, Object.freeze({ id: notion.id, label: notion.label,
          ...(notion.definition === undefined ? {} : { definition: notion.definition }), refs: Object.freeze(refs) }));
      }
      const at = now();
      prune(at);
      if (entries.size >= capacity) return;
      const id = randomBytes(24).toString('base64url');
      const expiresAt = at + ttlMs;
      entries.set(id, { scope: { ...scope }, expiresAt, notions: snapshot, structureProposalId });
      return Object.freeze({ id, expiresAt });
    },
    /** Rotate only the receipt from the exact outline just applied. Do not extend its lifetime. */
    advanceAfterStructureApplication(proposalId: string, scope: Scope, nextStructureRevision: number): Receipt | undefined {
      if (!receiptPattern.test(proposalId) || !validScope(scope) ||
        !Number.isSafeInteger(nextStructureRevision) || nextStructureRevision!==scope.structureRevision+1) return;
      prune(now());
      for (const [id, entry] of entries) {
        if(entry.structureProposalId!==proposalId || entry.scope.domainId!==scope.domainId ||
          entry.scope.courseId!==scope.courseId || entry.scope.courseRevision!==scope.courseRevision ||
          entry.scope.structureRevision!==scope.structureRevision) continue;
        const nextId=randomBytes(24).toString('base64url');
        if(entries.has(nextId))return;
        entries.delete(id);
        entries.set(nextId,{scope:{...scope,structureRevision:nextStructureRevision},expiresAt:entry.expiresAt,notions:entry.notions});
        return Object.freeze({id:nextId,expiresAt:entry.expiresAt});
      }
    },
    resolve(receiptId: string, notionId: string, scope: Scope): Lookup {
      if (!receiptPattern.test(receiptId) || !identifier.test(notionId) || !validScope(scope))
        return { ok: false, code: 'unavailable' };
      prune(now());
      const entry = entries.get(receiptId);
      if (entry?.scope.domainId !== scope.domainId || entry.scope.courseId !== scope.courseId)
        return { ok: false, code: 'unavailable' };
      if (entry.scope.courseRevision !== scope.courseRevision || entry.scope.structureRevision !== scope.structureRevision)
        return { ok: false, code: 'stale' };
      const notion = entry.notions.get(notionId);
      return notion ? { ok: true, notion } : { ok: false, code: 'unavailable' };
    },
  };
}
