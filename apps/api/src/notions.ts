import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { syncDirectory } from './durable.ts';
import { ApiError } from './model.ts';
import { readPracticalCaseMaterial, type PracticalCaseMaterial } from './revision-practical-case.ts';

const paragraphKinds = ['paragraph', 'heading', 'subheading', 'example', 'caution', 'quote'] as const;
const sourceKinds = ['document', 'book', 'web', 'video', 'audio', 'excerpt', 'ai'] as const;
export type NotionBlock =
  | { kind: typeof paragraphKinds[number]; text: string }
  | { kind: 'list'; items: string[] };
export type NotionSource = {
  kind: typeof sourceKinds[number]; label: string; url?: string; locator?: string;
};
type NotionContent = {
  name: string; title: string; definition: string; explanation: string; example: string; caution: string;
  blocks: NotionBlock[]; sources: NotionSource[];
  practicalCase?: PracticalCaseMaterial | null;
};
export type NotionDetectionOrigin = {
  kind: 's2-detection';
  mode: 'mock' | 'llm';
  sourceId: string;
  preparedVersion: string;
  candidateKey: string;
  blockIds: string[];
  /** E11-US07: the book chapter whose notions were compared, when it was not the whole source. */
  partId?: string;
};
export type NotionPlanOrigin = Readonly<{
  kind: 's3-model-plan';
  adoptionKey: string;
  refs: readonly Readonly<{sourceId: string; blockId: string; preparedVersion: string}>[];
}>;
export type Notion = NotionContent & {
  detectionOrigin?: NotionDetectionOrigin;
  planOrigin?: NotionPlanOrigin;
  id: string; sectionId: string; revision: number; createdAt: string; updatedAt: string;
};

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message: string) => new ApiError(400, 'INVALID_NOTION_FIELDS', message);
const nameRequired = () => new ApiError(400, 'NOTION_NAME_REQUIRED', 'Renseigne un nom pour cette notion.');
const duplicate = () => new ApiError(409, 'DUPLICATE_NOTION', 'Une notion porte déjà ce nom dans cette section. Choisis un autre nom.');
const missing = () => new ApiError(404, 'NOTION_NOT_FOUND', 'Cette notion n’existe pas dans cette section.');
const missingSection = () => new ApiError(404, 'SECTION_NOT_FOUND', 'Cette section n’existe pas dans ce cours.');
const stale = () => new ApiError(409, 'STALE_REVISION', 'Cette notion a changé. Recharge-la avant de reprendre la modification.');
const sameSection = () => new ApiError(400, 'INVALID_NOTION_DESTINATION', 'Choisis une autre section de ce cours comme destination.');
const deleteChanged = () => new ApiError(409, 'NOTION_DELETE_CHANGED', 'Cette notion a changé. Vérifie-la de nouveau avant de confirmer la suppression.');
const moveChanged = () => new ApiError(409, 'NOTION_MOVE_CHANGED', 'Cette notion a changé. Vérifie de nouveau le déplacement avant de confirmer.');
const moveDuplicate = () => new ApiError(409, 'NOTION_MOVE_DUPLICATE', 'Une notion porte déjà ce nom dans la section de destination. Choisis un nom distinct.');
const tooLarge = () => new ApiError(413, 'NOTION_BODY_TOO_LARGE', 'Le contenu de la notion dépasse la taille maximale.');
const limit = 512 * 1024;
const writes = new Map<string, Promise<void>>();
const nameKey = (name: string) => name.normalize('NFC').trim().toLocaleLowerCase('fr');
export type SectionScope = { domainId: string; courseId: string; sectionId: string };
const textFields = { name: 160, title: 160, definition: 4000, explanation: 12000, example: 4000, caution: 4000 } as const;

function text(value: unknown, max: number, multiline = true, trim = true) {
  if (typeof value !== 'string') throw invalid('Ce champ doit être du texte.');
  const normalized = value.normalize('NFC');
  const result = trim ? normalized.trim() : normalized;
  if (result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result) ||
    (!multiline && /[\r\n\t]/u.test(result)))
    throw invalid('Un champ dépasse sa taille maximale ou contient des caractères non autorisés.');
  return result;
}

function readBlocks(value: unknown): NotionBlock[] {
  if (!Array.isArray(value) || value.length > 100)
    throw invalid('Ajoute au plus 100 blocs dans la notion.');
  return value.map(block => {
    if (!record(block)) throw invalid('Un bloc n’est pas valide.');
    if (block.kind === 'list') {
      if (Object.keys(block).some(key => key !== 'kind' && key !== 'items') ||
        !Array.isArray(block.items) || block.items.length > 40)
        throw invalid('Une liste accepte jusqu’à 40 éléments de texte.');
      return { kind: 'list', items: block.items.map(item => text(item, 1000, true, false)) };
    }
    const kind = paragraphKinds.find(kind => kind === block.kind);
    if (!kind || Object.keys(block).some(key => key !== 'kind' && key !== 'text'))
      throw invalid('Ce type de bloc n’est pas pris en charge.');
    return { kind, text: text(block.text, 4000, true, false) };
  });
}

function sourceUrl(value: unknown) {
  const raw = text(value, 2048, false);
  let url: URL;
  try { url = new URL(raw); }
  catch { throw invalid('Renseigne une adresse HTTP ou HTTPS valide.'); }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password)
    throw invalid('Les sources acceptent uniquement des liens HTTP ou HTTPS sans identifiants.');
  if (url.href.length > 2048) throw invalid('L’adresse de cette source est trop longue.');
  return url.href;
}

export function readSources(value: unknown): NotionSource[] {
  if (!Array.isArray(value) || value.length > 30)
    throw invalid('Ajoute au plus 30 sources à la notion.');
  return value.map(source => {
    if (!record(source) || Object.keys(source).some(key => !['kind', 'label', 'url', 'locator'].includes(key)))
      throw invalid('Une référence de source n’est pas valide.');
    const kind = sourceKinds.find(kind => kind === source.kind);
    if (!kind) throw invalid('Indique le type de source, y compris les informations issues d’une IA.');
    const label = text(source.label, 160, false);
    if (!label) throw invalid('Indique un titre ou une origine pour cette source.');
    return { kind, label,
      ...(source.url === undefined ? {} : { url: sourceUrl(source.url) }),
      ...(source.locator === undefined ? {} : { locator: text(source.locator, 500) }),
    };
  });
}

function readFields(input: unknown, patch: boolean) {
  const fields: Partial<NotionContent> = {};
  if (!record(input) || Object.keys(input).some(key =>
    !Object.hasOwn(textFields, key) && key !== 'blocks' && key !== 'sources' && key !== 'practicalCase' && !(patch && key === 'expectedRevision')))
    throw invalid('Les informations ne correspondent pas aux champs autorisés.');
  for (const [k, max] of Object.entries(textFields)) {
    const key = k as keyof typeof textFields;
    if (Object.hasOwn(input, key)) {
      fields[key] = text(input[key], max, key !== 'name' && key !== 'title');
      if (key === 'name' && !fields.name) throw nameRequired();
    }
  }
  if (!patch && fields.name === undefined) throw nameRequired();
  if (Object.hasOwn(input, 'blocks')) fields.blocks = readBlocks(input.blocks);
  if (Object.hasOwn(input, 'sources')) fields.sources = readSources(input.sources);
  if (Object.hasOwn(input, 'practicalCase')) {
    if (input.practicalCase === null) fields.practicalCase = null;
    else {
      const exercise = readPracticalCaseMaterial(input.practicalCase);
      if (!exercise) throw invalid('Le cas pratique doit contenir un contexte, une consigne, des critères distincts et un corrigé séparé.');
      fields.practicalCase = exercise;
    }
  }
  if (patch && (!Object.keys(fields).length || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1))
    throw invalid('Une révision connue et au moins un champ à enregistrer sont nécessaires.');
  return { fields, expectedRevision: input.expectedRevision };
}

const hexKey = (value:unknown):value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
function validDetectionOrigin(value: unknown):value is NotionDetectionOrigin {
  return record(value) && Object.keys(value).length === (Object.hasOwn(value, 'partId') ? 7 : 6) && value.kind === 's2-detection' &&
    (!Object.hasOwn(value, 'partId') || (typeof value.partId === 'string' && /^[a-z]+-\d{1,6}$/u.test(value.partId))) &&
    (value.mode === 'mock' || value.mode === 'llm') && uuid(value.sourceId) &&
    hexKey(value.preparedVersion) && hexKey(value.candidateKey) &&
    Array.isArray(value.blockIds) && value.blockIds.length > 0 && value.blockIds.length <= 8 &&
    value.blockIds.every(id=>typeof id==='string' && id.length>0 && id.length<=160 && !/[\u0000-\u001f\u007f]/u.test(id)) &&
    new Set(value.blockIds).size===value.blockIds.length;
}

function readPlanOrigin(value: unknown): NotionPlanOrigin | undefined {
  if (!record(value) || Object.keys(value).length !== 3 || value.kind !== 's3-model-plan' ||
    !hexKey(value.adoptionKey) || !Array.isArray(value.refs) || !value.refs.length || value.refs.length > 30) return;
  const refs: NotionPlanOrigin['refs'][number][] = [];
  const seen = new Set<string>();
  const versions = new Map<string,string>();
  for (const ref of value.refs) {
    if (!record(ref) || Object.keys(ref).length !== 3 || !uuid(ref.sourceId) ||
      typeof ref.blockId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(ref.blockId) ||
      !hexKey(ref.preparedVersion)) return;
    const key = ref.sourceId + ':' + ref.blockId;
    if (seen.has(key) || (versions.has(ref.sourceId) && versions.get(ref.sourceId) !== ref.preparedVersion)) return;
    seen.add(key);
    versions.set(ref.sourceId,ref.preparedVersion);
    refs.push(Object.freeze({sourceId:ref.sourceId,blockId:ref.blockId,preparedVersion:ref.preparedVersion}));
  }
  return Object.freeze({kind:'s3-model-plan',adoptionKey:value.adoptionKey,refs:Object.freeze(refs)});
}

function decodeNotion(data: unknown, sectionId: string): data is Notion {
  if (!record(data) || !uuid(data.id) || data.sectionId !== sectionId || !Number.isSafeInteger(data.revision) ||
    Number(data.revision) < 1 || typeof data.createdAt !== 'string' || typeof data.updatedAt !== 'string')
    return false;
  if (data.detectionOrigin !== undefined && !validDetectionOrigin(data.detectionOrigin)) return false;
  if (data.planOrigin !== undefined && (data.detectionOrigin !== undefined || !readPlanOrigin(data.planOrigin))) return false;
  try {
    const content = Object.fromEntries([...Object.keys(textFields), 'blocks', 'sources'].map(key => [key, data[key]]));
    if (Object.hasOwn(data, 'practicalCase')) content.practicalCase = data.practicalCase;
    const { fields } = readFields(content, false);
    return JSON.stringify(fields) === JSON.stringify(content);
  } catch { return false; }
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

/** requireSection resolves with the known section or throws the suitable not-found error. */
export async function makeNotionStore(
  dataDir: string, requireSection: (domainId: string, courseId: string, sectionId: string) => Promise<unknown>,
) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'notions');
  await ensurePrivateDir(dir);

  const sectionFile = (domainId: string, courseId: string, sectionId: string) =>
    join(dir, domainId + '-' + courseId + '-' + sectionId + '.json');
  async function scope(domainId: string, courseId: string, sectionId: string) {
    if (!uuid(domainId) || !uuid(courseId) || !uuid(sectionId)) throw missingSection();
    await requireSection(domainId, courseId, sectionId);
    return sectionFile(domainId, courseId, sectionId);
  }

  async function read(snapshot: string, sectionId: string): Promise<Notion[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier des notions Knowledge doit être privé.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.notions) ||
          !value.notions.every(notion => decodeNotion(notion, sectionId)) ||
          new Set(value.notions.map(notion => notion.id)).size !== value.notions.length ||
          new Set(value.notions.map(notion => nameKey(notion.name))).size !== value.notions.length)
          throw new Error('Le fichier des notions Knowledge est invalide.');
        // Reading order: oldest first. Files written before 24 Dec 2026 stored the newest notion first.
        return (value.notions as Notion[]).toSorted((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function persist(snapshot: string, notions: Notion[]) {
    const temp = join(dir, '.notions-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ schemaVersion: 1, notions })); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, snapshot);
    } finally { await rm(temp, { force: true }); }
  }

  async function write<T>(domainId: string, courseId: string, sectionId: string,
    mutate: (notions: Notion[]) => { value: T; changed: boolean } | Promise<{ value: T; changed: boolean }>,
  ): Promise<T> {
    const snapshot = await scope(domainId, courseId, sectionId);
    // Compare revisions and replace the snapshot in the same slot of this single-process pilot's queue.
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const notions = await read(snapshot, sectionId);
      const { value, changed } = await mutate(notions);
      if (changed) await persist(snapshot, notions);
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; }
    finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  /** Serialises a mutation behind the queues of several section snapshots (sorted to avoid lock-order inversions). */
  async function locked<T>(snapshots: string[], run: () => Promise<T>): Promise<T> {
    const keys = [...new Set(snapshots)].sort();
    const pending = Promise.all(keys.map(key => writes.get(key) ?? Promise.resolve())).then(run);
    const tail = pending.then(() => undefined, () => undefined);
    for (const key of keys) writes.set(key, tail);
    try { return await pending; }
    finally { for (const key of keys) if (writes.get(key) === tail) writes.delete(key); }
  }

  const find = (notions: Notion[], id: string) => {
    const index = uuid(id) ? notions.findIndex(notion => notion.id === id) : -1;
    const notion = notions[index];
    if (!notion) throw missing();
    return { notion, index };
  };

  async function create(domainId:string,courseId:string,sectionId:string,input:unknown,detectionOrigin?:NotionDetectionOrigin){
    const { fields } = readFields(input, false);
    const name = fields.name!;
    if (detectionOrigin && !validDetectionOrigin(detectionOrigin)) throw invalid('Origine de détection invalide.');
    return await write<{notion:Notion;replayed:boolean}>(domainId,courseId,sectionId,notions=>{
      if (detectionOrigin) {
        const previous=notions.find(n=>n.detectionOrigin?.candidateKey===detectionOrigin.candidateKey);
        if(previous)return {value:{notion:previous,replayed:true},changed:false};
      }
      if(notions.some(other=>nameKey(other.name)===nameKey(name)))throw duplicate();
      const now=new Date().toISOString();
      const notion:Notion={id:randomUUID(),sectionId,name,
        title:fields.title??'',definition:fields.definition??'',explanation:fields.explanation??'',
        example:fields.example??'',caution:fields.caution??'',blocks:fields.blocks??[],
        sources:fields.sources??[],revision:1,createdAt:now,updatedAt:now,
        ...(fields.practicalCase!==undefined?{practicalCase:fields.practicalCase}:{}),
        ...(detectionOrigin?{detectionOrigin}:{}),
      };
      notions.push(notion);
      return {value:{notion,replayed:false},changed:true};
    });
  }

  return {
    async list(domainId: string, courseId: string, sectionId: string) {
      return await read(await scope(domainId, courseId, sectionId), sectionId);
    },
    async get(domainId: string, courseId: string, sectionId: string, id: string) {
      return find(await read(await scope(domainId, courseId, sectionId), sectionId), id).notion;
    },
    async create(domainId:string,courseId:string,sectionId:string,input:unknown){
      return (await create(domainId,courseId,sectionId,input)).notion;
    },
    createFromDetection(domainId:string,courseId:string,sectionId:string,input:unknown,origin:NotionDetectionOrigin){
      return create(domainId,courseId,sectionId,input,origin);
    },
    /** Internal only. The guard checks current authoritative scope and passages inside the section write queue. */
    async createFromModelPlan(domainId: string, courseId: string, sectionId: string,
      input: unknown, origin: NotionPlanOrigin, beforeWrite: () => Promise<void>) {
      const planOrigin = readPlanOrigin(origin);
      if (!planOrigin) throw invalid('Origine du plan IA invalide.');
      const {fields}=readFields(input,false);
      const name=fields.name!;
      return await write<{notion:Notion;replayed:boolean}>(domainId,courseId,sectionId,async notions=>{
        await beforeWrite();
        const previous=notions.find(n=>n.planOrigin?.adoptionKey===planOrigin.adoptionKey);
        if(previous){
          if(JSON.stringify(previous.planOrigin)!==JSON.stringify(planOrigin))
            throw new ApiError(409,'PLAN_NOTION_CHANGED','La proposition de notion a changé.');
          return {value:{notion:previous,replayed:true},changed:false};
        }
        if(notions.some(n=>nameKey(n.name)===nameKey(name)))throw duplicate();
        const now=new Date().toISOString();
        const notion:Notion={id:randomUUID(),sectionId,name,title:fields.title??'',definition:fields.definition??'',
          explanation:fields.explanation??'',example:fields.example??'',caution:fields.caution??'',
          blocks:fields.blocks??[],sources:fields.sources??[],revision:1,createdAt:now,updatedAt:now,planOrigin,
          ...(fields.practicalCase!==undefined?{practicalCase:fields.practicalCase}:{})};
        notions.push(notion);
        return {value:{notion,replayed:false},changed:true};
      });
    },
    async update(domainId: string, courseId: string, sectionId: string, id: string, input: unknown) {
      const { fields, expectedRevision } = readFields(input, true);
      return await write(domainId, courseId, sectionId, notions => {
        const { notion, index } = find(notions, id);
        if (notion.revision !== expectedRevision) throw stale();
        const name = fields.name;
        if (name !== undefined && notions.some(other => other.id !== id && nameKey(other.name) === nameKey(name)))
          throw duplicate();
        const changed = (Object.keys(fields) as (keyof NotionContent)[])
          .some(key => JSON.stringify(fields[key]) !== JSON.stringify(notion[key]));
        if (!changed) return { value: notion, changed: false };
        const value = { ...notion, ...fields, revision: notion.revision + 1, updatedAt: new Date().toISOString() };
        notions[index] = value;
        return { value, changed: true };
      });
    },
    /**
     * E1-US08: removes a notion from its section, the active library. Callers hold the move gate exclusively, so no
     * move journal can still refer to it. Revision history, notes, links and attachments keyed by its ID stay on disk
     * but are no longer reachable: every view walks the active library.
     */
    async remove(domainId: string, courseId: string, sectionId: string, id: string, expectedRevision: number) {
      return await write(domainId, courseId, sectionId, notions => {
        const { notion, index } = find(notions, id);
        if (notion.revision !== expectedRevision) throw deleteChanged();
        notions.splice(index, 1);
        return { value: notion, changed: true };
      });
    },
    /**
     * E1-US07: moves one notion to another section of the same course, keeping its ID, content and createdAt.
     * The destination snapshot is written before the source one, so an interruption can only leave a duplicate
     * that `recover` finishes; it never loses the notion. Callers journal the move before calling this.
     */
    /**
     * E1-US07: after a section moved to another course (keeping its ID), carries its notions file to the new course
     * key. The section is no longer checked against either structure: the move journal is the authority. The new
     * file is written and synced before the old one is removed; idempotent for crash recovery.
     */
    async relocateSection(from: { domainId: string; courseId: string }, sectionId: string, to: { domainId: string; courseId: string }) {
      if (![from.domainId, from.courseId, to.domainId, to.courseId, sectionId].every(uuid)) throw missingSection();
      const source = sectionFile(from.domainId, from.courseId, sectionId), target = sectionFile(to.domainId, to.courseId, sectionId);
      if (source === target) return 0;
      return await locked([source, target], async () => {
        const origin = await read(source, sectionId), destination = await read(target, sectionId);
        if (origin.length) {
          if (!destination.length) {
            await persist(target, origin);
            await syncDirectory(dir);
          } else if (JSON.stringify(destination) !== JSON.stringify(origin))
            throw new Error('Les notions d’une section déplacée existent à deux emplacements différents.');
        }
        await rm(source, { force: true });
        return origin.length;
      });
    },
    /**
     * E1-US07: moves a notion to another section, possibly of another course or domain. The destination snapshot is
     * written (and its directory synced) before the origin entry is removed, so a crash leaves at worst a duplicate
     * that `recover` resolves in favour of the destination.
     */
    async relocate(from: SectionScope, id: string, to: SectionScope,
      options: { expectedRevision?: number; name?: string; recover?: boolean }) {
      if (from.domainId === to.domainId && from.courseId === to.courseId && from.sectionId === to.sectionId) throw sameSection();
      const source = await scope(from.domainId, from.courseId, from.sectionId);
      const target = await scope(to.domainId, to.courseId, to.sectionId);
      return await locked([source, target], async () => {
        const origin = await read(source, from.sectionId), destination = await read(target, to.sectionId);
        const atOrigin = uuid(id) ? origin.findIndex(notion => notion.id === id) : -1;
        const already = destination.find(notion => notion.id === id);
        if (already && options.recover) {
          if (atOrigin >= 0) { origin.splice(atOrigin, 1); await persist(source, origin); }
          return already;
        }
        const notion = origin[atOrigin];
        if (!notion || already) throw missing();
        if (!options.recover && notion.revision !== options.expectedRevision) throw moveChanged();
        const name = options.name ?? notion.name;
        if (destination.some(other => nameKey(other.name) === nameKey(name))) throw moveDuplicate();
        const moved: Notion = { ...notion, sectionId: to.sectionId, name, revision: notion.revision + 1,
          updatedAt: new Date().toISOString() };
        destination.push(moved);
        await persist(target, destination);
        // The destination entry must be recorded before the source entry can disappear.
        await syncDirectory(dir);
        origin.splice(atOrigin, 1);
        await persist(source, origin);
        return moved;
      });
    },
  };
}

/** Validates a destination name with the same rules as a created notion name. */
export function readNotionName(value: unknown) {
  const name = text(value, textFields.name, false);
  if (!name) throw nameRequired();
  return name;
}

export type NotionStore = Awaited<ReturnType<typeof makeNotionStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le contenu de la notion au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw tooLarge();
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => {
      req.off('data', add); req.off('end', finish); req.off('error', abort); req.off('aborted', abort);
    };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) { req.pause(); clean(); reject(tooLarge()); }
      else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert de la notion a été interrompu.')); };
    req.on('end', finish); req.on('error', abort); req.on('aborted', abort); req.on('data', add);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw invalid('Les informations de la notion ne sont pas un JSON valide.'); }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store' });
  res.end(buffer);
}

/** Mount after the shared loopback Origin/Host check. References are kept as data, never fetched here. */
export async function handleNotionRequest(req: IncomingMessage, res: ServerResponse, store: NotionStore): Promise<boolean> {
  const [, domainId, courseId, sectionId, id] =
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/sections\/([a-f0-9-]+)\/notions(?:\/([a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId || !sectionId) return false;
  if (!id && req.method === 'GET') {
    reply(res, 200, { notions: await store.list(domainId, courseId, sectionId) });
    return true;
  }
  if (!id && req.method === 'POST') {
    reply(res, 201, { notion: await store.create(domainId, courseId, sectionId, await json(req)) });
    return true;
  }
  if (id && req.method === 'GET') {
    reply(res, 200, { notion: await store.get(domainId, courseId, sectionId, id) });
    return true;
  }
  if (id && req.method === 'PATCH') {
    reply(res, 200, { notion: await store.update(domainId, courseId, sectionId, id, await json(req)) });
    return true;
  }
  return false;
}
