import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { ApiError } from './model.ts';

export type StructureKind = 'module' | 'chapter' | 'section';
export type StructureOriginRef = { sourceId: string; sourceName: string; blockId: string; preparedVersion?: string; page?: number };
export type TrustedStructureOriginRef = Required<Pick<StructureOriginRef, 'sourceId' | 'sourceName' | 'blockId' | 'preparedVersion'>> &
  Pick<StructureOriginRef, 'page'>;
export type StructureOrigin = {
  kind: 'course-plan-draft';
  draftId: string;
  proposalKind: 'deterministic-preview';
  targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  basis: 's2-mock' | 'deterministic' | 's1-outline' | 's1-block';
  refs: StructureOriginRef[];
};
export type StructureNode = {
  id: string;
  parentId: string;
  kind: StructureKind;
  name: string;
  description: string;
  goal: string;
  position: number;
  revision: number;
  origin?: StructureOrigin;
};
type AppliedDraft = { requestHash: string; draftTitle: string; structureRevision: number; nodeIds: string[] };
type StructureSnapshot = { structureRevision: number; nodes: StructureNode[]; appliedDrafts: Record<string, AppliedDraft> };

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const kind = (value: unknown): value is StructureKind =>
  value === 'module' || value === 'chapter' || value === 'section';
const invalid = (message: string) => new ApiError(400, 'INVALID_STRUCTURE_FIELDS', message);
const invalidParent = () => new ApiError(400, 'INVALID_STRUCTURE_PARENT', 'Le parent n’appartient pas à ce cours ou ne peut pas contenir cet élément.');
const missing = () => new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
const nodeMissing = () => new ApiError(404, 'STRUCTURE_NODE_NOT_FOUND', 'Cet élément n’existe pas dans la structure de ce cours.');
const staleRevision = () => new ApiError(409, 'STALE_REVISION', 'Cet élément a changé. Recharge-le avant de reprendre la modification.');
const stale = () => new ApiError(409, 'STALE_ORDER', 'Cet ordre a changé. Recharge la structure du cours avant de le modifier.');
const staleStructure = () => new ApiError(409, 'STALE_STRUCTURE_REVISION', 'La structure du cours a changé. Vérifie de nouveau l’intégration avant de l’appliquer.');
const duplicateApplication = () => new ApiError(409, 'DRAFT_APPLICATION_MISMATCH', 'Cet identifiant de brouillon a déjà servi pour une autre intégration.');
const unavailableReference = () => new ApiError(409, 'DRAFT_SOURCE_UNAVAILABLE', 'Une source préparée du brouillon n’est plus disponible. Regénère le brouillon avant de l’intégrer.');
const mismatchedReference = () => new ApiError(409, 'DRAFT_SOURCE_MISMATCH', 'Un bloc du brouillon ne correspond plus à sa source préparée. Regénère le brouillon avant de l’intégrer.');
const required = () => new ApiError(400, 'STRUCTURE_NAME_REQUIRED', 'Renseigne un nom pour cet élément.');
const tooLarge = () => new ApiError(413, 'STRUCTURE_BODY_TOO_LARGE', 'Les informations de structure dépassent la taille maximale.');
const limit = 64 * 1024;
const writes = new Map<string, Promise<void>>();
const targetLevels = new Set(['beginner', 'intermediate', 'advanced', 'expert']);
const moduleBases = new Set(['s2-mock', 'deterministic']);
const itemBases = new Set(['s2-mock', 's1-outline', 's1-block']);
const originBases = new Set([...moduleBases, ...itemBases]);
const enumString = (value: unknown, values: ReadonlySet<string>): value is string => typeof value === 'string' && values.has(value);

function text(value: unknown, key: 'name' | 'description' | 'goal') {
  if (typeof value !== 'string') throw invalid('Le nom, la description et l’objectif doivent être du texte.');
  const result = value.normalize('NFC').trim();
  if (key === 'name' && !result) throw required();
  if (result.length > (key === 'name' ? 160 : 4000) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result) ||
    (key === 'name' && /[\r\n\t]/u.test(result)))
    throw invalid('Le nom doit tenir sur une ligne (160 caractères). La description et l’objectif sont limités à 4 000 caractères chacun.');
  return result;
}

function readNew(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => !['kind', 'parentId', 'name', 'description', 'goal'].includes(key)))
    throw invalid('Les informations ne correspondent pas aux champs de structure autorisés.');
  if (!kind(input.kind)) throw invalid('Choisis un module, un chapitre ou une section.');
  if (!uuid(input.parentId)) throw invalidParent();
  if (input.name === undefined) throw required();
  if (input.kind === 'section' && Object.hasOwn(input, 'goal'))
    throw invalid('Seuls les modules et chapitres peuvent avoir un objectif.');
  return {
    kind: input.kind, parentId: input.parentId, name: text(input.name, 'name'),
    description: input.description === undefined ? '' : text(input.description, 'description'),
    goal: input.goal === undefined ? '' : text(input.goal, 'goal'),
  };
}

function readPatch(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => !['name', 'description', 'goal', 'expectedRevision'].includes(key)))
    throw invalid('Les informations ne correspondent pas aux champs de structure autorisés.');
  const fields: Partial<Pick<StructureNode, 'name' | 'description' | 'goal'>> = {};
  for (const key of ['name', 'description', 'goal'] as const) {
    if (Object.hasOwn(input, key)) fields[key] = text(input[key], key);
  }
  if (!Object.keys(fields).length || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1)
    throw invalid('Une révision connue et au moins un champ à enregistrer sont nécessaires.');
  return { fields, expectedRevision: input.expectedRevision };
}

function readOrder(input: unknown) {
  if (!record(input) || Object.keys(input).some(key => !['parentId', 'order', 'expectedOrder'].includes(key)))
    throw invalid('Les informations de réorganisation ne sont pas valides.');
  if (!uuid(input.parentId)) throw invalidParent();
  const ids = (value: unknown): string[] => {
    if (!Array.isArray(value) || !value.every(uuid) || new Set(value).size !== value.length)
      throw invalid('La liste des éléments à réorganiser doit contenir des identifiants distincts.');
    return value;
  };
  return { parentId: input.parentId, order: ids(input.order), expectedOrder: ids(input.expectedOrder) };
}

function readApplication(input: unknown) {
  if (!record(input) || Object.keys(input).some(key =>
    !['applicationId', 'expectedStructureRevision', 'draft'].includes(key)))
    throw invalid('La demande d’intégration ne correspond pas au contrat attendu.');
  if (!uuid(input.applicationId) || !Number.isSafeInteger(input.expectedStructureRevision) || Number(input.expectedStructureRevision) < 0 || !record(input.draft))
    throw invalid('Un identifiant de brouillon et une révision de structure valides sont nécessaires.');
  const draft = input.draft;
  if (Object.keys(draft).some(key => !['schemaVersion', 'courseId', 'title', 'targetLevel', 'sourceIds', 'modules', 'createdAt', 'updatedAt', 'proposalKind', 'draftId'].includes(key)) ||
    draft.schemaVersion !== 1 || draft.draftId !== input.applicationId || !uuid(draft.courseId) ||
    typeof draft.title !== 'string' || typeof draft.createdAt !== 'string' || draft.createdAt.length > 40 || !Number.isFinite(Date.parse(draft.createdAt)) ||
    typeof draft.updatedAt !== 'string' || draft.updatedAt.length > 40 || !Number.isFinite(Date.parse(draft.updatedAt)) || Date.parse(draft.updatedAt) < Date.parse(draft.createdAt) ||
    draft.proposalKind !== 'deterministic-preview' || !enumString(draft.targetLevel, targetLevels) ||
    !Array.isArray(draft.sourceIds) || !draft.sourceIds.length || draft.sourceIds.length > 64 || !draft.sourceIds.every(uuid) || new Set(draft.sourceIds).size !== draft.sourceIds.length ||
    !Array.isArray(draft.modules) || !draft.modules.length || draft.modules.length > 32)
    throw invalid('Le brouillon local est incomplet ou incompatible avec cette intégration.');
  const title = text(draft.title, 'name');
  const sourceIds = new Set(draft.sourceIds as string[]);
  const readRefs = (value: unknown): StructureOriginRef[] => {
    if (!Array.isArray(value) || value.length > 64) throw invalid('Les références de provenance du brouillon sont invalides.');
    return value.map(value => {
      if (!record(value) || Object.keys(value).some(key => !['sourceId', 'sourceName', 'blockId', 'page'].includes(key)) ||
        !uuid(value.sourceId) || !sourceIds.has(value.sourceId) || typeof value.sourceName !== 'string' || !value.sourceName.trim() || value.sourceName.length > 180 ||
        typeof value.blockId !== 'string' || !/^b\d{4,}$/.test(value.blockId) || value.blockId.length > 160 ||
        (value.page !== undefined && (!Number.isSafeInteger(value.page) || Number(value.page) < 1)))
        throw invalid('Une référence de provenance du brouillon est invalide.');
      return { sourceId: value.sourceId, sourceName: value.sourceName.normalize('NFC').trim(), blockId: value.blockId,
        ...(value.page === undefined ? {} : { page: Number(value.page) }) };
    });
  };
  let itemCount = 0;
  const modules = draft.modules.map(module => {
    if (!record(module) || Object.keys(module).some(key => !['id', 'title', 'description', 'items', 'refs', 'basis'].includes(key)) ||
      typeof module.id !== 'string' || !module.id || module.id.length > 160 || /[\u0000-\u001f\u007f]/u.test(module.id) ||
      !enumString(module.basis, moduleBases) || !Array.isArray(module.items) || !module.items.length || module.items.length > 256)
      throw invalid('Chaque module à intégrer doit contenir au moins une partie traçable.');
    const items = module.items.map(item => {
      itemCount++;
      if (!record(item) || Object.keys(item).some(key => !['id', 'title', 'description', 'refs', 'basis'].includes(key)) ||
        typeof item.id !== 'string' || !item.id || item.id.length > 160 || /[\u0000-\u001f\u007f]/u.test(item.id) || !enumString(item.basis, itemBases))
        throw invalid('Une partie du brouillon est invalide.');
      const refs = readRefs(item.refs);
      if (!refs.length) throw invalid('Chaque partie doit conserver au moins une référence source vérifiée.');
      return { title: text(item.title, 'name'), description: text(item.description, 'description'), basis: item.basis as StructureOrigin['basis'], refs };
    });
    return { title: text(module.title, 'name'), description: text(module.description, 'description'),
      basis: module.basis as StructureOrigin['basis'], refs: readRefs(module.refs), items };
  });
  if (itemCount > 256) throw invalid('Le brouillon contient trop de parties pour une intégration unique.');
  const normalized = { applicationId: input.applicationId, expectedStructureRevision: input.expectedStructureRevision,
    draft: { schemaVersion: 1, courseId: draft.courseId, draftId: draft.draftId, title, targetLevel: draft.targetLevel,
      sourceIds: [...sourceIds], modules, createdAt: draft.createdAt, updatedAt: draft.updatedAt, proposalKind: draft.proposalKind } };
  return { ...normalized, requestHash: createHash('sha256').update(JSON.stringify(normalized)).digest('hex') };
}

function typeForParent(courseId: string, parentId: string, nodes: StructureNode[]): StructureKind | undefined {
  if (parentId === courseId) return 'module';
  const parent = nodes.find(node => node.id === parentId);
  return parent?.kind === 'module' ? 'chapter' : parent?.kind === 'chapter' ? 'section' : undefined;
}

function decodeNode(node: unknown): node is Omit<StructureNode, 'revision'> & { revision?: number } {
  return record(node) && uuid(node.id) && uuid(node.parentId) && kind(node.kind) &&
    typeof node.name === 'string' && Boolean(node.name.trim()) && typeof node.description === 'string' &&
    typeof node.goal === 'string' && (node.kind !== 'section' || node.goal === '') &&
    Number.isSafeInteger(node.position) && Number(node.position) >= 0 &&
    (node.revision === undefined || (Number.isSafeInteger(node.revision) && Number(node.revision) >= 1)) &&
    (node.origin === undefined || decodeOrigin(node.origin));
}

function decodeOrigin(value: unknown): value is StructureOrigin {
  return record(value) && value.kind === 'course-plan-draft' && uuid(value.draftId) && value.proposalKind === 'deterministic-preview' &&
    enumString(value.targetLevel, targetLevels) && enumString(value.basis, originBases) && Array.isArray(value.refs) && value.refs.every(ref =>
      record(ref) && uuid(ref.sourceId) && typeof ref.sourceName === 'string' && typeof ref.blockId === 'string' &&
      (ref.preparedVersion === undefined || (typeof ref.preparedVersion === 'string' && /^[a-f0-9]{64}$/.test(ref.preparedVersion))) &&
      (ref.page === undefined || (Number.isSafeInteger(ref.page) && Number(ref.page) > 0)));
}

function decodeAppliedDraft(value: unknown): value is AppliedDraft {
  return record(value) && typeof value.requestHash === 'string' && /^[a-f0-9]{64}$/.test(value.requestHash) &&
    typeof value.draftTitle === 'string' && Number.isSafeInteger(value.structureRevision) && Number(value.structureRevision) >= 1 &&
    Array.isArray(value.nodeIds) && value.nodeIds.every(uuid);
}

function flatten(nodes: StructureNode[], courseId: string) {
  const groups = new Map<string, StructureNode[]>();
  for (const node of nodes) {
    const group = groups.get(node.parentId) ?? [];
    group.push(node);
    groups.set(node.parentId, group);
  }
  for (const group of groups.values()) group.sort((a, b) => a.position - b.position);
  const out: StructureNode[] = [];
  function descend(parentId: string, expected: StructureKind) {
    for (const [position, node] of (groups.get(parentId) ?? []).entries()) {
      if (node.kind !== expected || node.position !== position || node.id === courseId)
        throw new Error('La structure du cours Knowledge est incohérente.');
      out.push(node);
      if (expected !== 'section') descend(node.id, expected === 'module' ? 'chapter' : 'section');
    }
  }
  descend(courseId, 'module');
  if (out.length !== nodes.length || new Set(out.map(node => node.id)).size !== nodes.length)
    throw new Error('La structure du cours Knowledge est incohérente.');
  return out;
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

/** requireCourse resolves with the known course or throws the suitable DOMAIN_NOT_FOUND / COURSE_NOT_FOUND. */
export async function makeCourseStructureStore(
  dataDir: string, requireCourse: (domainId: string, courseId: string) => Promise<unknown>,
  resolveReferences: (sourceId: string, blockIds: readonly string[]) => Promise<TrustedStructureOriginRef[]>,
) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'course-structure');
  await ensurePrivateDir(dir);

  async function scope(domainId: string, courseId: string) {
    if (!uuid(domainId) || !uuid(courseId)) throw missing();
    await requireCourse(domainId, courseId);
    return join(dir, domainId + '-' + courseId + '.json');
  }

  async function read(snapshot: string, courseId: string): Promise<StructureSnapshot> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier de structure Knowledge doit être privé.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || ![1, 2].includes(Number(value.schemaVersion)) || !Array.isArray(value.nodes) || !value.nodes.every(decodeNode))
          throw new Error('Le fichier de structure Knowledge est invalide.');
        const nodes = flatten(value.nodes.map(node => ({ ...node, revision: node.revision ?? 1 })), courseId);
        if (value.schemaVersion === 1) return { structureRevision: 0, nodes, appliedDrafts: {} };
        if (!Number.isSafeInteger(value.structureRevision) || Number(value.structureRevision) < 0 || !record(value.appliedDrafts) ||
          Object.entries(value.appliedDrafts).some(([key, application]) => !uuid(key) || !decodeAppliedDraft(application)))
          throw new Error('Le fichier de structure Knowledge est invalide.');
        return { structureRevision: Number(value.structureRevision), nodes, appliedDrafts: value.appliedDrafts as Record<string, AppliedDraft> };
      } finally {
        await file.close();
      }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return { structureRevision: 0, nodes: [], appliedDrafts: {} };
      throw error;
    }
  }

  async function persist(snapshot: string, state: StructureSnapshot) {
    const temp = join(dir, '.structure-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify({ schemaVersion: 2, ...state }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, snapshot);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function write<T>(domainId: string, courseId: string,
    mutate: (state: StructureSnapshot) => Promise<{ value: T; changed: boolean }> | { value: T; changed: boolean },
  ): Promise<T> {
    const snapshot = await scope(domainId, courseId);
    // Share the single pilot process's queue between stores for the same course.
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const state = await read(snapshot, courseId);
      const { value, changed } = await mutate(state);
      if (changed) { state.structureRevision++; await persist(snapshot, state); }
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; }
    finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  function find(nodes: StructureNode[], id: string) {
    const index = uuid(id) ? nodes.findIndex(node => node.id === id) : -1;
    const node = nodes[index];
    if (!node) throw nodeMissing();
    return { node, index };
  }

  return {
    async list(domainId: string, courseId: string) {
      return (await read(await scope(domainId, courseId), courseId)).nodes;
    },
    async snapshot(domainId: string, courseId: string) {
      const state = await read(await scope(domainId, courseId), courseId);
      return { nodes: state.nodes, structureRevision: state.structureRevision };
    },
    async create(domainId: string, courseId: string, input: unknown) {
      const fields = readNew(input);
      return await write(domainId, courseId, ({ nodes }) => {
        if (typeForParent(courseId, fields.parentId, nodes) !== fields.kind) throw invalidParent();
        const position = nodes.filter(node => node.parentId === fields.parentId).length;
        const node: StructureNode = { id: randomUUID(), ...fields, position, revision: 1 };
        nodes.push(node);
        return { value: node, changed: true };
      });
    },
    async get(domainId: string, courseId: string, id: string) {
      return find((await read(await scope(domainId, courseId), courseId)).nodes, id).node;
    },
    async update(domainId: string, courseId: string, id: string, input: unknown) {
      const { fields, expectedRevision } = readPatch(input);
      return await write(domainId, courseId, ({ nodes }) => {
        const { node, index } = find(nodes, id);
        if (node.revision !== expectedRevision) throw staleRevision();
        if (node.kind === 'section' && Object.hasOwn(fields, 'goal'))
          throw invalid('Seuls les modules et chapitres peuvent avoir un objectif.');
        const next = { ...node, ...fields };
        if (node.name === next.name && node.description === next.description && node.goal === next.goal)
          return { value: node, changed: false };
        const value = { ...next, revision: node.revision + 1 };
        nodes[index] = value;
        return { value, changed: true };
      });
    },
    async reorder(domainId: string, courseId: string, input: unknown) {
      const { parentId, order, expectedOrder } = readOrder(input);
      return await write(domainId, courseId, ({ nodes }) => {
        if (!typeForParent(courseId, parentId, nodes)) throw invalidParent();
        const siblings = nodes.filter(node => node.parentId === parentId);
        if (siblings.length !== expectedOrder.length || siblings.some((node, pos) => node.id !== expectedOrder[pos]))
          throw stale();
        const positions = new Map(order.map((id, position) => [id, position]));
        if (order.length !== siblings.length || siblings.some(node => !positions.has(node.id)))
          throw invalid('L’ordre proposé doit reprendre tous et seulement les éléments de ce parent.');
        const changed = order.some((id, position) => expectedOrder[position] !== id);
        if (changed) for (const sibling of siblings) sibling.position = positions.get(sibling.id)!;
        return { value: flatten(nodes, courseId), changed };
      });
    },
    async applyDraft(domainId: string, courseId: string, input: unknown) {
      const application = readApplication(input);
      if (application.draft.courseId !== courseId) throw invalid('Ce brouillon appartient à un autre cours.');
      return await write(domainId, courseId, async state => {
        const previous = state.appliedDrafts[application.applicationId];
        if (previous) {
          if (previous.requestHash !== application.requestHash) throw duplicateApplication();
          const nodes = previous.nodeIds.map(id => state.nodes.find(node => node.id === id));
          if (nodes.some(node => !node)) throw new Error('La trace d’intégration du brouillon est incohérente.');
          return { value: { nodes: nodes as StructureNode[], structureRevision: previous.structureRevision, replayed: true }, changed: false };
        }
        if (state.structureRevision !== application.expectedStructureRevision) throw staleStructure();
        const submittedRefs = application.draft.modules.flatMap(module => [...module.refs, ...module.items.flatMap(item => item.refs)]);
        const requestedBySource = new Map<string, Set<string>>();
        for (const ref of submittedRefs) {
          const blockIds = requestedBySource.get(ref.sourceId) ?? new Set<string>();
          blockIds.add(ref.blockId);
          requestedBySource.set(ref.sourceId, blockIds);
        }
        const trusted = new Map<string, TrustedStructureOriginRef>();
        for (const [sourceId, blockIds] of requestedBySource) {
          let resolved: TrustedStructureOriginRef[];
          try { resolved = await resolveReferences(sourceId, [...blockIds]); }
          catch { throw unavailableReference(); }
          if (!Array.isArray(resolved) || resolved.length !== blockIds.size) throw mismatchedReference();
          let preparedVersion: string | undefined;
          for (const reference of resolved) {
            if (reference.sourceId !== sourceId || !blockIds.has(reference.blockId) || trusted.has(sourceId + '\u0000' + reference.blockId) ||
              typeof reference.sourceName !== 'string' || !reference.sourceName.trim() || reference.sourceName.length > 180 ||
              !/^[a-f0-9]{64}$/.test(reference.preparedVersion) ||
              (reference.page !== undefined && (!Number.isSafeInteger(reference.page) || reference.page < 1)) ||
              (preparedVersion !== undefined && preparedVersion !== reference.preparedVersion)) throw mismatchedReference();
            preparedVersion = reference.preparedVersion;
            trusted.set(sourceId + '\u0000' + reference.blockId, {
              sourceId, sourceName: reference.sourceName.normalize('NFC').trim(), blockId: reference.blockId,
              preparedVersion: reference.preparedVersion, ...(reference.page === undefined ? {} : { page: reference.page }),
            });
          }
        }
        const canonical = (refs: StructureOriginRef[]) => {
          const seen = new Set<string>();
          return refs.flatMap(ref => {
            const key = ref.sourceId + '\u0000' + ref.blockId;
            if (seen.has(key)) return [];
            seen.add(key);
            const reference = trusted.get(key);
            if (!reference) throw mismatchedReference();
            return [reference];
          });
        };
        const created: StructureNode[] = [];
        const targetLevel = application.draft.targetLevel as StructureOrigin['targetLevel'];
        for (const module of application.draft.modules) {
          const moduleId = randomUUID();
          const inheritedRefs = canonical(module.refs.length ? module.refs : module.items.flatMap(item => item.refs));
          const moduleNode: StructureNode = { id: moduleId, parentId: courseId, kind: 'module', name: module.title,
            description: module.description, goal: '', position: state.nodes.filter(node => node.parentId === courseId).length, revision: 1,
            origin: { kind: 'course-plan-draft', draftId: application.applicationId, proposalKind: 'deterministic-preview', targetLevel,
              basis: module.basis, refs: inheritedRefs } };
          state.nodes.push(moduleNode); created.push(moduleNode);
          for (const item of module.items) {
            const chapterNode: StructureNode = { id: randomUUID(), parentId: moduleId, kind: 'chapter', name: item.title,
              description: item.description, goal: '', position: state.nodes.filter(node => node.parentId === moduleId).length, revision: 1,
              origin: { kind: 'course-plan-draft', draftId: application.applicationId, proposalKind: 'deterministic-preview', targetLevel,
                basis: item.basis, refs: canonical(item.refs) } };
            state.nodes.push(chapterNode); created.push(chapterNode);
          }
        }
        const appliedRevision = state.structureRevision + 1;
        state.appliedDrafts[application.applicationId] = { requestHash: application.requestHash, draftTitle: application.draft.title,
          structureRevision: appliedRevision, nodeIds: created.map(node => node.id) };
        return { value: { nodes: created, structureRevision: appliedRevision, replayed: false }, changed: true };
      });
    },
  };
}

export type CourseStructureStore = Awaited<ReturnType<typeof makeCourseStructureStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations de structure au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw tooLarge();

  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => {
      req.off('data', add);
      req.off('end', finish);
      req.off('error', abort);
      req.off('aborted', abort);
    };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) { req.pause(); clean(); reject(tooLarge()); }
      else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert de la structure a été interrompu.')); };
    req.on('end', finish);
    req.on('error', abort);
    req.on('aborted', abort);
    req.on('data', add);
  });

  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw invalid('Les informations de structure ne sont pas un JSON valide.'); }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store' });
  res.end(buffer);
}

/** Mount after the shared loopback Origin/Host check. */
export async function handleCourseStructureRequest(
  req: IncomingMessage, res: ServerResponse, store: CourseStructureStore,
): Promise<boolean> {
  const [, domainId, courseId, action] =
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/structure(?:\/(order|apply-draft|[a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId) return false;
  if (!action && req.method === 'GET') {
    reply(res, 200, await store.snapshot(domainId, courseId));
    return true;
  }
  if (!action && req.method === 'POST') {
    reply(res, 201, { node: await store.create(domainId, courseId, await json(req)) });
    return true;
  }
  if (action === 'apply-draft' && req.method === 'POST') {
    const result = await store.applyDraft(domainId, courseId, await json(req));
    reply(res, result.replayed ? 200 : 201, result);
    return true;
  }
  if (action && action !== 'order' && action !== 'apply-draft' && req.method === 'GET') {
    reply(res, 200, { node: await store.get(domainId, courseId, action) });
    return true;
  }
  if (action && action !== 'order' && action !== 'apply-draft' && req.method === 'PATCH') {
    reply(res, 200, { node: await store.update(domainId, courseId, action, await json(req)) });
    return true;
  }
  if (action === 'order' && req.method === 'PATCH') {
    reply(res, 200, { nodes: await store.reorder(domainId, courseId, await json(req)) });
    return true;
  }
  return false;
}
