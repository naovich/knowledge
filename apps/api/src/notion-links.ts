import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { CourseStructureStore, StructureNode } from './course-structure.ts';
import type { Course, CourseStore } from './courses.ts';
import type { Domain, DomainStore } from './domains.ts';
import { ApiError } from './model.ts';
import { readSources, type Notion, type NotionSource, type NotionStore } from './notions.ts';
import { isDeepStrictEqual } from 'node:util';

export type NotionRef = { domainId: string; courseId: string; sectionId: string; notionId: string };
export type NotionTarget = NotionRef & {
  name: string; title: string; domainName: string; courseName: string;
  moduleName: string; chapterName: string; sectionName: string; sources: NotionSource[];
};
const reversedRelation={
  related:'related',prerequisite:'prerequisite_for',prerequisite_for:'prerequisite',
  depends_on:'dependency_of',dependency_of:'depends_on',contradicts:'contradicts',
  deepens:'deepened_by',deepened_by:'deepens',based_on:'basis_of',basis_of:'based_on',
} as const;
export type NotionLinkRelation=keyof typeof reversedRelation;
const relationOkay=(value:unknown):value is NotionLinkRelation=>typeof value==='string'&&Object.hasOwn(reversedRelation,value);

type LinkFields = {
  id: string; note: string; revision: number; createdAt: string; updatedAt: string; citation?:NotionSource;
};
type RecordLink = LinkFields & { a: NotionRef; b: NotionRef; relation?:NotionLinkRelation };
export type NotionLink = LinkFields & { target: NotionTarget; relation:NotionLinkRelation };

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isNote = (value: unknown): value is string => typeof value === 'string' && value.isWellFormed() && value.length <= 4000 &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const invalid = (message: string) => new ApiError(400, 'INVALID_NOTION_LINK', message);
const missing = () => new ApiError(404, 'NOTION_LINK_NOT_FOUND', 'Ce lien n’existe pas pour cette notion.');
const stale = () => new ApiError(409, 'STALE_REVISION', 'Ce lien a changé. Recharge les relations avant de réessayer.');
const corrupt = () => new ApiError(422, 'NOTION_LINKS_UNREADABLE', 'Les relations de notions enregistrées sont illisibles.');
const tooLarge = () => new ApiError(413, 'NOTION_LINK_BODY_TOO_LARGE', 'Les informations du lien dépassent la taille maximale.');
const bodyLimit = 32 * 1024;
const snapshotLimit = 32 * 1024 * 1024;
const writes = new Map<string, Promise<void>>();

function isRef(value: unknown): value is NotionRef {
  return record(value) && keys(value, ['domainId', 'courseId', 'sectionId', 'notionId']) &&
    uuid(value.domainId) && uuid(value.courseId) && uuid(value.sectionId) && uuid(value.notionId);
}
const refKey = (ref: NotionRef) => [ref.domainId, ref.courseId, ref.sectionId, ref.notionId].join('/');
const pairKey = (link: RecordLink) => refKey(link.a) + ':' + refKey(link.b);

function checkedCitation(raw:unknown):NotionSource {
  try{
    const source=readSources([raw])[0]!;
    if(!Object.values(source).every(value=>value.isWellFormed()))throw Error();
    return source;
  }catch{throw invalid('Choisis une référence enregistrée parmi les sources des deux notions.');}
}
function validStoredCitation(value:unknown){
  try{return isDeepStrictEqual(value,checkedCitation(value));}
  catch{return false;}
}
function declaredCitation(input:unknown,a:NotionTarget,b:NotionTarget):NotionSource{
  const candidate=checkedCitation(input);
  if(![...a.sources,...b.sources].some(source=>isDeepStrictEqual(source,candidate)))
    throw new ApiError(409,'RELATION_SOURCE_CHANGED','Cette source n’est plus associée aux notions de ce lien. Actualise les sources.');
  return candidate;
}
function isStoredLink(value: unknown): value is RecordLink {
  return record(value) && keys(value, ['id', 'a', 'b', 'note', 'revision', 'createdAt', 'updatedAt', 'relation', 'citation']) &&
    uuid(value.id) && isRef(value.a) && isRef(value.b) && refKey(value.a) < refKey(value.b) &&
    (value.relation===undefined||relationOkay(value.relation)) && (value.citation===undefined||validStoredCitation(value.citation)) && isNote(value.note) && integer(value.revision) && instant(value.createdAt) && instant(value.updatedAt);
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier privé Knowledge (mode 0700, sans lien symbolique).');
}

type Library = {
  domains: Pick<DomainStore, 'list' | 'get'>;
  courses: Pick<CourseStore, 'list'>;
  structure: Pick<CourseStructureStore, 'list'>;
  notions: Pick<NotionStore, 'list' | 'get'>;
};

function sectionChain(nodes: StructureNode[], sectionId: string) {
  const section = nodes.find(item => item.id === sectionId && item.kind === 'section');
  if (!section) throw new ApiError(404, 'SECTION_NOT_FOUND', 'Cette section n’existe pas dans ce cours.');
  const chapter = nodes.find(item => item.id === section.parentId && item.kind === 'chapter');
  const module = chapter && nodes.find(item => item.id === chapter.parentId && item.kind === 'module');
  if (!chapter || !module) throw new ApiError(404, 'SECTION_NOT_FOUND', 'Le contexte de cette section n’existe plus.');
  return { section, chapter, module };
}

function target(ref: NotionRef, notion: Notion, domain: Domain, course: Course,
  chain: ReturnType<typeof sectionChain>): NotionTarget {
  return {
    ...ref, name: notion.name, title: notion.title, domainName: domain.name, courseName: course.name,
    moduleName: chain.module.name, chapterName: chain.chapter.name, sectionName: chain.section.name, sources: notion.sources,
  };
}

export async function makeNotionLinkStore(dataDir: string, library: Library) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'notion-links');
  await ensurePrivateDir(dir);
  const snapshot = join(dir, 'links.json');

  async function resolve(ref: NotionRef) {
    if (!isRef(ref)) throw invalid('Choisis deux notions existantes.');
    const { domainId, courseId, sectionId, notionId } = ref;
    const domain = await library.domains.get(domainId);
    const course = (await library.courses.list(domainId)).find(item => item.id === courseId);
    if (!course) throw new ApiError(404, 'COURSE_NOT_FOUND', 'Ce cours n’existe pas dans ce domaine.');
    const chain = sectionChain(await library.structure.list(domainId, courseId), sectionId);
    return target(ref, await library.notions.get(domainId, courseId, sectionId, notionId), domain, course, chain);
  }

  async function read(): Promise<RecordLink[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > snapshotLimit || (stat.mode & 0o077) !== 0 ||
          (process.getuid && stat.uid !== process.getuid())) throw corrupt();
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.links) || !value.links.every(isStoredLink) ||
          new Set(value.links.map(link => link.id)).size !== value.links.length ||
          new Set(value.links.map(pairKey)).size !== value.links.length) throw corrupt();
        return value.links;
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return [];
      if (error instanceof SyntaxError) throw corrupt();
      throw error;
    }
  }

  async function persist(links: RecordLink[]) {
    const data = JSON.stringify({ schemaVersion: 1, links });
    if (Buffer.byteLength(data) > snapshotLimit)
      throw new ApiError(409, 'NOTION_LINK_CAPACITY', 'Le stockage local des liens a atteint sa limite.');
    const temp = join(dir, '.links-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(data); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, snapshot);
    } finally { await rm(temp, { force: true }); }
  }

  async function write<T>(mutate: (links: RecordLink[]) => Promise<{ value: T; changed: boolean }>): Promise<T> {
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const links = await read();
      const { value, changed } = await mutate(links);
      if (changed) await persist(links);
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; }
    finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  function other(link: RecordLink, current: NotionRef): NotionRef | undefined {
    const currentKey = refKey(current);
    return currentKey === refKey(link.a) ? link.b : currentKey === refKey(link.b) ? link.a : undefined;
  }

  function fromPerspective(link:RecordLink,current:NotionRef):NotionLinkRelation {
    const relation=link.relation??'related';
    return refKey(link.a)===refKey(current)?relation:reversedRelation[relation];
  }

  function view(link: RecordLink, current:NotionRef, target: NotionTarget): NotionLink {
    return { id: link.id, note: link.note, revision: link.revision, createdAt: link.createdAt, updatedAt: link.updatedAt,
      relation:fromPerspective(link,current),target,...(link.citation?{citation:link.citation}:{}) };
  }

  function find(links: RecordLink[], current: NotionRef, id: string) {
    const index = uuid(id) ? links.findIndex(link => link.id === id) : -1;
    const link = links[index];
    const linkedRef = link && other(link, current);
    if (!link || !linkedRef) throw missing();
    return { index, link, linkedRef };
  }

  return {
    async candidates(current: NotionRef) {
      await resolve(current);
      const currentKey = refKey(current);
      const notions: NotionTarget[] = [];
      for (const domain of await library.domains.list()) {
        for (const course of await library.courses.list(domain.id)) {
          const nodes = await library.structure.list(domain.id, course.id);
          for (const section of nodes.filter(item => item.kind === 'section')) {
            const chain = sectionChain(nodes, section.id);
            for (const notion of await library.notions.list(domain.id, course.id, section.id)) {
              const ref = { domainId: domain.id, courseId: course.id, sectionId: section.id, notionId: notion.id };
              if (refKey(ref) !== currentKey) notions.push(target(ref, notion, domain, course, chain));
            }
          }
        }
      }
      return notions;
    },
    async list(current: NotionRef) {
      await resolve(current);
      const visible: NotionLink[] = [];
      for (const link of await read()) {
        const linkedRef = other(link, current);
        if (!linkedRef) continue;
        try { visible.push(view(link,current,await resolve(linkedRef))); }
        catch (error) { if (!(error instanceof ApiError) || error.status !== 404) throw error; }
      }
      return visible;
    },
    async create(current: NotionRef, input: unknown, verify?:()=>Promise<void>) {
      if (!record(input) || !keys(input, ['target', 'note', 'relation', 'citation']) || !isRef(input.target) ||
        (input.note !== undefined && !isNote(input.note)) || (input.relation!==undefined&&!relationOkay(input.relation)))
        throw invalid('Choisis une autre notion, un type de lien valide et une note libre de 4 000 caractères maximum.');
      const linkedRef = input.target;
      const note = input.note ?? '';
      const relation=input.relation??'related';
      if (refKey(linkedRef) === refKey(current)) throw new ApiError(400, 'SELF_NOTION_LINK', 'Une notion ne peut pas être liée à elle-même.');
      return await write(async links => {
        const source = await resolve(current);
        const destination = await resolve(linkedRef);
        const citation=input.citation===undefined?undefined:declaredCitation(input.citation,source,destination);
        const currentFirst=refKey(current)<refKey(linkedRef);
        const [a,b]=currentFirst?[current,linkedRef]:[linkedRef,current];
        if (links.some(link => pairKey(link) === refKey(a) + ':' + refKey(b)))
          throw new ApiError(409, 'DUPLICATE_NOTION_LINK', 'Ces deux notions sont déjà liées.');
        if(verify)await verify();
        const now = new Date().toISOString();
        const link = { id: randomUUID(), a, b, note, ...(citation?{citation}:{}), relation:currentFirst?relation:reversedRelation[relation], revision: 1, createdAt: now, updatedAt: now };
        links.unshift(link);
        return { value: view(link,current,destination), changed: true };
      });
    },
    async update(current: NotionRef, id: string, input: unknown) {
      if (!record(input) || !keys(input, ['note', 'relation','citation','expectedRevision']) || !integer(input.expectedRevision)||
        (input.note===undefined&&input.relation===undefined&&input.citation===undefined)||(input.note!==undefined&&!isNote(input.note))||
        (input.relation!==undefined&&!relationOkay(input.relation)))
        throw invalid('Renseigne la révision actuelle et modifie la note, le type ou la source du lien.');
      const { note, relation, citation, expectedRevision } = input;
      return await write(async links => {
        const source = await resolve(current);
        const { link, index, linkedRef } = find(links, current, id);
        if (link.revision !== expectedRevision) throw stale();
        const destination = await resolve(linkedRef);
        const nextNote=note??link.note;
        const nextRelation=relation??fromPerspective(link,current);
        const nextCitation=citation===undefined?link.citation:citation===null?undefined:declaredCitation(citation,source,destination);
        if(link.note===nextNote&&fromPerspective(link,current)===nextRelation&&isDeepStrictEqual(link.citation,nextCitation))return {value:view(link,current,destination),changed:false};
        const revised={...link,note:nextNote,relation:refKey(link.a)===refKey(current)?nextRelation:reversedRelation[nextRelation],
          revision:link.revision+1,updatedAt:new Date().toISOString()};
        if(nextCitation)revised.citation=nextCitation;else delete revised.citation;
        links[index]=revised;
        return {value:view(revised,current,destination),changed:true};
      });
    },
    /**
     * E1-US07: after a notion move (within its course or to another course or domain), rewrites the stored
     * references of that notion from its old place to its new one. Link IDs, notes, revisions and relation meaning
     * are kept; idempotent for crash recovery.
     */
    async rebindNotion(from: NotionRef, place: Omit<NotionRef, 'notionId'>) {
      const to = { domainId: place.domainId, courseId: place.courseId, sectionId: place.sectionId, notionId: from.notionId };
      if (!isRef(from) || !isRef(to)) throw invalid('Le déplacement de la notion est invalide.');
      return await write(async links => {
        let count = 0;
        for (const [index, link] of links.entries()) {
          const a = refKey(link.a) === refKey(from) ? to : link.a;
          const b = refKey(link.b) === refKey(from) ? to : link.b;
          if (a === link.a && b === link.b) continue;
          const ordered = refKey(a) < refKey(b);
          const relation = link.relation === undefined || ordered ? link.relation : reversedRelation[link.relation];
          links[index] = { ...link, a: ordered ? a : b, b: ordered ? b : a, ...(relation === undefined ? {} : { relation }) };
          count++;
        }
        if (new Set(links.map(pairKey)).size !== links.length) throw corrupt();
        return { value: count, changed: count > 0 };
      });
    },
    /** E1-US08: drops every link with an end among the deleted notions (by notion ID, unique). Idempotent. */
    async dropNotions(notionIds: readonly string[]) {
      if (!notionIds.every(uuid)) throw invalid('La suppression de notion est invalide.');
      const removed = new Set(notionIds);
      return await write(async links => {
        const before = links.length;
        const kept = links.filter(link => !removed.has(link.a.notionId) && !removed.has(link.b.notionId));
        links.splice(0, links.length, ...kept);
        return { value: before - kept.length, changed: before !== kept.length };
      });
    },
    async remove(current: NotionRef, id: string, input: unknown) {
      if (!record(input) || !keys(input, ['expectedRevision']) || !integer(input.expectedRevision))
        throw invalid('Renseigne la révision actuelle du lien.');
      const revision = input.expectedRevision;
      return await write(async links => {
        await resolve(current);
        const { link, index } = find(links, current, id);
        if (link.revision !== revision) throw stale();
        links.splice(index, 1);
        return { value: { deleted: true as const }, changed: true };
      });
    },
  };
}

export type NotionLinkStore = Awaited<ReturnType<typeof makeNotionLinkStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations du lien au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > bodyLimit)) throw tooLarge();
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => { req.off('data', add); req.off('end', finish); req.off('error', abort); req.off('aborted', abort); };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > bodyLimit) { req.pause(); clean(); reject(tooLarge()); }
      else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert du lien a été interrompu.')); };
    req.on('end', finish); req.on('error', abort); req.on('aborted', abort); req.on('data', add);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw invalid('Les informations du lien ne sont pas un JSON valide.'); }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store' });
  res.end(buffer);
}

/** Mount after the loopback Origin/Host check. No external sources are fetched. */
export async function handleNotionLinkRequest(req: IncomingMessage, res: ServerResponse, store: NotionLinkStore): Promise<boolean> {
  const [, domainId, courseId, sectionId, notionId, type, id] =
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/sections\/([a-f0-9-]+)\/notions\/([a-f0-9-]+)\/(links|link-candidates)(?:\/([a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId || !sectionId || !notionId || !type) return false;
  const current = { domainId, courseId, sectionId, notionId };
  if (type === 'link-candidates') {
    if (req.method !== 'GET' || id) return false;
    reply(res, 200, { notions: await store.candidates(current) });
  } else if (!id && req.method === 'GET') {
    reply(res, 200, { links: await store.list(current) });
  } else if (!id && req.method === 'POST') {
    reply(res, 201, { link: await store.create(current, await json(req)) });
  } else if (id && req.method === 'PATCH') {
    reply(res, 200, { link: await store.update(current, id, await json(req)) });
  } else if (id && req.method === 'DELETE') {
    reply(res, 200, await store.remove(current, id, await json(req)));
  } else return false;
  return true;
}
