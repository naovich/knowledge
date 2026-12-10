import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';

export type AttachmentRole = 'support' | 'complement' | 'justification' | 'example' | 'deepening' | 'reference';
export type AttachmentTarget =
  | { kind: 'course'; id: string; domainId: string }
  | { kind: 'module' | 'chapter' | 'section'; id: string; domainId: string; courseId: string }
  | { kind: 'notion'; id: string; domainId: string; courseId: string; sectionId: string };
export type SourceReference = { blockId: string; preparedVersion: string; page?: number };
export type SourceAttachment = {
  id: string;
  sourceId: string;
  target: AttachmentTarget;
  role: AttachmentRole;
  references: SourceReference[];
  createdAt: string;
};
export type AttachInput = { sourceId: string; target: AttachmentTarget; role: AttachmentRole; blockIds?: readonly string[] };
export type AttachmentDeps = {
  requireSource: (sourceId: string) => Promise<unknown>;
  requireTarget: (target: AttachmentTarget) => Promise<unknown>;
  preparedReferences: (
    sourceId: string,
    blockIds: readonly string[],
  ) => Promise<{ blocks: ReadonlyArray<{ blockId: string; sourceRef?: {page?: number} }>; preparedVersion: string }>;
};
type Snapshot = { schemaVersion: 1; revision: number; attachments: SourceAttachment[] };

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const blockPattern = /^b[0-9]{4,30}$/u;
const versionPattern = /^[a-f0-9]{64}$/u;
const roles = new Set<AttachmentRole>(['support', 'complement', 'justification', 'example', 'deepening', 'reference']);
const maxSnapshotBytes = 4 * 1024 * 1024;
const maxAttachments = 5000;
const maxReferences = 16;
const maxResults = 200;
const writes = new Map<string, Promise<void>>();

const uuid = (v: unknown): v is string => typeof v === 'string' && idPattern.test(v);
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const invalid = (msg: string) => new ApiError(400, 'INVALID_ATTACHMENT_FIELDS', msg);
const invalidTarget = () => new ApiError(400, 'INVALID_ATTACHMENT_TARGET', 'Le type, l’identifiant ou le contexte de la cible est invalide.');
const invalidRef = () => new ApiError(400, 'INVALID_SOURCE_REFERENCE', 'Une référence de passage est introuvable dans cette source.');
const missing = () => new ApiError(404, 'ATTACHMENT_NOT_FOUND', 'Ce rattachement n’existe pas.');
const duplicate = () => new ApiError(409, 'DUPLICATE_ATTACHMENT', 'Cette source est déjà rattachée à cette cible avec ce rôle.');

export function parseAttachmentTarget(v: unknown): AttachmentTarget {
  if (!record(v) || typeof v.kind !== 'string' || !uuid(v.id) || !uuid(v.domainId)) throw invalidTarget();
  const keys = Object.keys(v);
  if (v.kind === 'course') {
    if (keys.length !== 3) throw invalidTarget();
    return { kind: 'course', id: v.id, domainId: v.domainId };
  }
  if (v.kind === 'module' || v.kind === 'chapter' || v.kind === 'section') {
    if (keys.length !== 4 || !uuid(v.courseId)) throw invalidTarget();
    return { kind: v.kind, id: v.id, domainId: v.domainId, courseId: v.courseId };
  }
  if (v.kind === 'notion') {
    if (keys.length !== 5 || !uuid(v.courseId) || !uuid(v.sectionId)) throw invalidTarget();
    return { kind: 'notion', id: v.id, domainId: v.domainId, courseId: v.courseId, sectionId: v.sectionId };
  }
  throw invalidTarget();
}

function parseRole(v: unknown): AttachmentRole {
  if (typeof v !== 'string' || !roles.has(v as AttachmentRole)) throw invalid('Le rôle du rattachement est invalide.');
  return v as AttachmentRole;
}

function parseBlockIds(v: unknown): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > maxReferences) throw invalid('Les références de passages sont invalides.');
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string' || !blockPattern.test(item) || seen.has(item)) {
      throw invalid('Chaque référence de passage doit être un identifiant valide.');
    }
    seen.add(item);
  }
  return [...seen];
}

function parseLimit(limit: unknown): number {
  if (limit === undefined) return maxResults;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > maxResults) {
    throw invalid('La limite de résultats est invalide.');
  }
  return limit;
}

const targetKey = (t: AttachmentTarget) =>
  `${t.kind}:${t.id}:${t.domainId}:${'courseId' in t ? t.courseId : ''}:${'sectionId' in t ? t.sectionId : ''}`;
const tupleKey = (sourceId: string, target: AttachmentTarget, role: AttachmentRole) =>
  `${sourceId}|${targetKey(target)}|${role}`;

function parseSnapshot(raw: unknown): Snapshot {
  if (!record(raw) || raw.schemaVersion !== 1 || !Number.isInteger(raw.revision) || (raw.revision as number) < 0) {
    throw new Error('Invalid snapshot header');
  }
  if (!Array.isArray(raw.attachments) || raw.attachments.length > maxAttachments) throw new Error('Invalid attachments');
  const ids = new Set<string>();
  const tuples = new Set<string>();
  const attachments: SourceAttachment[] = raw.attachments.map(item => {
    if (!record(item) || !uuid(item.id) || !uuid(item.sourceId) || typeof item.createdAt !== 'string' || Number.isNaN(Date.parse(item.createdAt))) {
      throw new Error('Invalid attachment');
    }
    const target = parseAttachmentTarget(item.target);
    const role = parseRole(item.role);
    if (!Array.isArray(item.references) || item.references.length > maxReferences) throw new Error('Invalid references');
    const references = item.references.map(ref => {
      if (!record(ref) || typeof ref.blockId !== 'string' || !blockPattern.test(ref.blockId) ||
          typeof ref.preparedVersion !== 'string' || !versionPattern.test(ref.preparedVersion) ||
          (ref.page !== undefined && (!Number.isSafeInteger(ref.page) || Number(ref.page) < 1))) throw new Error('Invalid ref');
      return { blockId: ref.blockId, preparedVersion: ref.preparedVersion,
        ...(ref.page === undefined ? {} : { page: Number(ref.page) }) };
    });
    const tuple = tupleKey(item.sourceId, target, role);
    if (ids.has(item.id) || tuples.has(tuple)) throw new Error('Duplicate persisted attachment');
    ids.add(item.id);
    tuples.add(tuple);
    return { id: item.id, sourceId: item.sourceId, target, role, references, createdAt: item.createdAt };
  });
  return { schemaVersion: 1, revision: raw.revision as number, attachments };
}

export async function makeSourceAttachmentStore(dataDir: string, deps: AttachmentDeps) {
  const dir = join(await realpath(dataDir), 'source-attachments');
  await mkdir(dir, { mode: 0o700, recursive: true });
  const dirStat = await lstat(dir);
  if (!dirStat.isDirectory() || (dirStat.mode & 0o077) !== 0 || (process.getuid && dirStat.uid !== process.getuid())) {
    throw new Error('Choisis un dossier privé pour les rattachements Knowledge.');
  }
  const snapshot = join(dir, 'attachments.json');

  async function read(): Promise<Snapshot> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const st = await file.stat();
        if (!st.isFile() || st.size > maxSnapshotBytes || (st.mode & 0o077) !== 0 || (process.getuid && st.uid !== process.getuid())) {
          throw new Error('Invalid attachment store file');
        }
        return parseSnapshot(JSON.parse(await file.readFile('utf8')));
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return { schemaVersion: 1, revision: 0, attachments: [] };
      throw new ApiError(422, 'ATTACHMENTS_UNREADABLE', 'Les données locales des rattachements sont illisibles.');
    }
  }

  async function persist(value: Snapshot) {
    const body = JSON.stringify(value);
    if (Buffer.byteLength(body, 'utf8') > maxSnapshotBytes) {
      throw new ApiError(507, 'ATTACHMENT_STORAGE_LIMIT', 'Le stockage local des rattachements a atteint sa limite.');
    }
    const temp = join(dir, `.attachments-${randomUUID()}`);
    try {
      const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { await file.writeFile(body, 'utf8'); await file.sync(); } finally { await file.close(); }
      await rename(temp, snapshot);
    } finally { await rm(temp, { force: true }); }
  }

  async function write<T>(mutate: (data: Snapshot) => Promise<{ value: T; changed: boolean }>): Promise<T> {
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const data = await read();
      const { value, changed } = await mutate(data);
      if (changed) await persist(data);
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; } finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  return {
    async attach(input: unknown) {
      if (!record(input) || !uuid(input.sourceId) || Object.keys(input).some(key=>!['sourceId','target','role','blockIds'].includes(key))) throw invalid('La source à rattacher est invalide.');
      const sourceId = input.sourceId;
      const target = parseAttachmentTarget(input.target);
      const role = parseRole(input.role);
      const blockIds = parseBlockIds(input.blockIds);
      return write(async data => {
        const resolved = await deps.requireSource(sourceId);
        if (record(resolved) && 'id' in resolved && resolved.id !== sourceId) throw invalid('La source résolue ne correspond pas.');
        await deps.requireTarget(target);
        const key = tupleKey(sourceId, target, role);
        if (data.attachments.some(a => tupleKey(a.sourceId, a.target, a.role) === key)) throw duplicate();
        let references: SourceReference[] = [];
        if (blockIds.length > 0) {
          const { blocks, preparedVersion } = await deps.preparedReferences(sourceId, blockIds);
          if (!versionPattern.test(preparedVersion)) throw invalidRef();
          const found = new Map(blocks.map(block => [block.blockId, block]));
          if (blocks.length !== blockIds.length || found.size !== blocks.length) throw invalidRef();
          references = blockIds.map(blockId => {
            const block=found.get(blockId);
            if(!block) throw invalidRef();
            const page=block.sourceRef?.page;
            return {blockId, preparedVersion, ...(typeof page==='number'&&Number.isSafeInteger(page)&&page>0?{page}:{})};
          });
        }
        if (data.attachments.length >= maxAttachments) {
          throw new ApiError(507, 'ATTACHMENT_STORAGE_LIMIT', 'Le stockage local des rattachements a atteint sa limite.');
        }
        const attachment: SourceAttachment = { id: randomUUID(), sourceId, target, role, references, createdAt: new Date().toISOString() };
        data.attachments.push(attachment);
        data.revision += 1;
        return { value: { attachment, revision: data.revision }, changed: true };
      });
    },
    /** `reachable` (E1-US08) hides attachments whose target was deleted from the active library. */
    async listBySource(sourceId: string, limit?: number, reachable?: (target: AttachmentTarget) => Promise<boolean>) {
      if (!uuid(sourceId)) throw invalid('L’identifiant de source est invalide.');
      const max = parseLimit(limit);
      const data = await read();
      let matches = data.attachments.filter(a => a.sourceId === sourceId);
      if (reachable) {
        // Sequential: a source has few attachments, and this keeps lookups from piling up in parallel.
        const kept: typeof matches = [];
        for (const attachment of matches) if (await reachable(attachment.target)) kept.push(attachment);
        matches = kept;
      }
      return { items: matches.slice(0, max), total: matches.length, revision: data.revision };
    },
    async listByTarget(target: AttachmentTarget, limit?: number) {
      const parsed = parseAttachmentTarget(target);
      const max = parseLimit(limit);
      const key = targetKey(parsed);
      const data = await read();
      const matches = data.attachments.filter(a => targetKey(a.target) === key);
      return { items: matches.slice(0, max), total: matches.length, revision: data.revision };
    },
    async get(id: string) {
      if (!uuid(id)) throw invalid('L’identifiant de rattachement est invalide.');
      const data = await read();
      const attachment = data.attachments.find(a => a.id === id);
      if (!attachment) throw missing();
      return { attachment, revision: data.revision };
    },
    /**
     * E1-US07: after a notion move (within its course or to another course or domain), retargets its attachments to
     * the new place. Attachment IDs, roles, references and creation dates are kept; idempotent for crash recovery.
     */
    async rebindNotion(from: AttachmentTarget, place: { domainId: string; courseId: string; sectionId: string }) {
      const source = parseAttachmentTarget(from);
      if (source.kind !== 'notion') throw invalidTarget();
      const destination = parseAttachmentTarget({ kind: 'notion', id: source.id, domainId: place.domainId,
        courseId: place.courseId, sectionId: place.sectionId });
      const key = targetKey(source);
      return write(async data => {
        let count = 0;
        for (const attachment of data.attachments) if (targetKey(attachment.target) === key) {
          attachment.target = destination;
          count++;
        }
        if (new Set(data.attachments.map(a => tupleKey(a.sourceId, a.target, a.role))).size !== data.attachments.length)
          throw new ApiError(422, 'ATTACHMENTS_UNREADABLE', 'Les données locales des rattachements sont illisibles.');
        if (count) data.revision += 1;
        return { value: count, changed: count > 0 };
      });
    },
    /**
     * E1-US08: drops the attachments of elements removed from the active library (`ids` are element UUIDs, unique
     * across kinds). Imported sources are never touched. Idempotent.
     */
    async dropTargets(ids: readonly string[]) {
      if (!ids.every(uuid)) throw invalidTarget();
      const removed = new Set(ids);
      return write(async data => {
        const before = data.attachments.length;
        data.attachments = data.attachments.filter(attachment => !removed.has(attachment.target.id));
        const count = before - data.attachments.length;
        if (count) data.revision += 1;
        return { value: count, changed: count > 0 };
      });
    },
    /**
     * E1-US07: after a module, chapter or section moved to another course, retargets the attachments of the moved
     * structure items and notions (`ids`) from the old course to the new one. Section IDs are kept, so a notion target
     * only changes domain and course. Idempotent for crash recovery.
     */
    async relocateTargets(ids: readonly string[], from: { domainId: string; courseId: string }, to: { domainId: string; courseId: string }) {
      if (![from.domainId, from.courseId, to.domainId, to.courseId, ...ids].every(uuid)) throw invalidTarget();
      const moved = new Set(ids);
      return write(async data => {
        let count = 0;
        for (const attachment of data.attachments) {
          const target = attachment.target;
          if (!moved.has(target.id) || target.domainId !== from.domainId) continue;
          if (target.kind === 'course') {
            // Only a course moving to another domain (same course ID) retargets the course itself.
            if (target.id !== from.courseId || from.courseId !== to.courseId) continue;
            attachment.target = parseAttachmentTarget({ ...target, domainId: to.domainId });
          } else {
            if (target.courseId !== from.courseId) continue;
            attachment.target = parseAttachmentTarget({ ...target, domainId: to.domainId, courseId: to.courseId });
          }
          count++;
        }
        if (new Set(data.attachments.map(a => tupleKey(a.sourceId, a.target, a.role))).size !== data.attachments.length)
          throw new ApiError(422, 'ATTACHMENTS_UNREADABLE', 'Les données locales des rattachements sont illisibles.');
        if (count) data.revision += 1;
        return { value: count, changed: count > 0 };
      });
    },
    async remove(id: string) {
      if (!uuid(id)) throw invalid('L’identifiant de rattachement est invalide.');
      return write(async data => {
        const index = data.attachments.findIndex(a => a.id === id);
        if (index === -1) throw missing();
        data.attachments.splice(index, 1);
        data.revision += 1;
        return { value: { id, revision: data.revision }, changed: true };
      });
    },
  };
}
