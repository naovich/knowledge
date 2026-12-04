import { createHash,randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { CourseStructureStore, StructureNode } from './course-structure.ts';
import type { Course, CourseStore } from './courses.ts';
import type { Domain, DomainStore } from './domains.ts';
import { ApiError, type Source } from './model.ts';
import type { NotionStore } from './notions.ts';
import type { SourceStore } from './storage.ts';

export const attachmentRoles = ['primary', 'supplementary', 'justification', 'example', 'deeper_dive', 'reference'] as const;
export type AttachmentRole = typeof attachmentRoles[number];
const targetKinds = ['course', 'module', 'chapter', 'section', 'notion'] as const;
type TargetKind = typeof targetKinds[number];
export type AttachmentTargetRef = {
  kind: TargetKind; domainId: string; courseId: string; id: string; sectionId?: string;
};
export type AttachmentTarget = AttachmentTargetRef & {
  name: string; domainName: string; courseName: string; moduleName?: string; chapterName?: string; sectionName?: string;
};
type PassageRef = { blockId?: string; page?: number };
type Descriptor = { id: string; role: AttachmentRole; reference?: PassageRef; createdAt: string };
type StoredAttachment = Descriptor & { sourceId: string; target: AttachmentTargetRef; fingerprint?:string };
export type SourceAttachment = Descriptor & { referenceStale?:true; source: Pick<Source, 'id' | 'filename' | 'title' | 'kind'>; target: AttachmentTarget };

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const block = (value: unknown): value is string => typeof value === 'string' && /^b\d{4,}$/.test(value);
const known = <T extends string>(choices: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (choices as readonly string[]).includes(value);
const invalid = (message: string) => new ApiError(400, 'INVALID_SOURCE_ATTACHMENT', message);
const invalidRef = () => new ApiError(400, 'INVALID_SOURCE_REFERENCE', 'Ce passage ne figure pas dans la préparation S1 de la source.');
const stalePreparation=()=>new ApiError(409,'STALE_SOURCE_ATTACHMENT_PREPARATION',
  'La préparation de la source a changé. Recharge les passages et choisis de nouveau le repère à rattacher.');

const missing = () => new ApiError(404, 'ATTACHMENT_TARGET_NOT_FOUND', 'Cet élément n’existe plus. Choisis une autre cible.');
const sourceMissing = () => new ApiError(404, 'SOURCE_NOT_FOUND', 'Cette source originale n’est plus disponible.');
const corrupt = () => new ApiError(422, 'SOURCE_ATTACHMENTS_UNREADABLE', 'Les rattachements enregistrés sont illisibles.');
const tooLarge = () => new ApiError(413, 'ATTACHMENT_BODY_TOO_LARGE', 'Les informations de rattachement dépassent la taille maximale.');
const bodyLimit = 8 * 1024;
const snapshotLimit = 32 * 1024 * 1024;
const fingerprintPattern=/^[a-f0-9]{64}$/;
// Keep proof work bounded independently of the visible source/target attachment count.
const maxPreparedSources=8,maxUniquePassages=64;
const isPdf=(source:Source)=>source.kind===undefined||source.kind==='pdf';
const emptyProofs=()=>new Map<string,PassageRef>();

/** A presentation token for the exact bounded Prepared snapshot already read
 * or written by the source store. It is never persisted as source metadata. */
function attachmentPreparationVersion(source:Source){
  if(!source.prepared||(source.status!=='ready'&&source.status!=='partial'))return undefined;
  return createHash('sha256').update('knowledge-source-attachment-preparation/v1\0')
    .update(JSON.stringify([source.id,source.kind??null,source.status])).update('\0')
    .update(JSON.stringify(source.prepared)).digest('hex');
}
export function attachPreparationVersionToSource(source:Source):Source&{attachmentPreparationVersion?:string}{
  const version=attachmentPreparationVersion(source);
  return version?{...source,attachmentPreparationVersion:version}:source;
}

const writes = new Map<string, Promise<void>>();
const enoent = (error: unknown) => record(error) && error.code === 'ENOENT';

function isTarget(value: unknown): value is AttachmentTargetRef {
  return record(value) && keys(value, ['kind', 'domainId', 'courseId', 'id', 'sectionId']) &&
    known(targetKinds, value.kind) && uuid(value.domainId) && uuid(value.courseId) && uuid(value.id) &&
    (value.kind !== 'course' || value.id === value.courseId) &&
    (value.kind === 'notion' ? uuid(value.sectionId) : value.sectionId === undefined);
}
function isPassage(value: unknown): value is PassageRef {
  return record(value) && keys(value, ['blockId', 'page']) && (value.blockId !== undefined || value.page !== undefined) &&
    (value.blockId === undefined || block(value.blockId)) && (value.page === undefined || positive(value.page));
}
const targetKey = (target: AttachmentTargetRef) =>
  [target.kind, target.domainId, target.courseId, target.sectionId ?? '', target.id].join('/');
const attachmentKey = (link: Pick<StoredAttachment, 'sourceId' | 'target' | 'role'>) =>
  link.sourceId + '/' + targetKey(link.target) + '/' + link.role;

function isStored(value: unknown): value is StoredAttachment {
  return record(value) && keys(value, ['id', 'sourceId', 'target', 'role', 'reference', 'fingerprint','createdAt']) &&
    uuid(value.id) && uuid(value.sourceId) && isTarget(value.target) && known(attachmentRoles, value.role) &&
    (value.reference === undefined || isPassage(value.reference)) &&
    (value.fingerprint===undefined||(value.reference!==undefined&&typeof value.fingerprint==='string'&&fingerprintPattern.test(value.fingerprint))) &&
    typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt));
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier privé Knowledge (mode 0700, sans lien symbolique).');
}

type Library = {
  domains: Pick<DomainStore, 'list' | 'get'>; courses: Pick<CourseStore, 'list'>;
  structure: Pick<CourseStructureStore, 'list'>; notions: Pick<NotionStore, 'list' | 'get'>;
  sources: Pick<SourceStore, 'metadata' | 'get' | 'file'>;
};

function withNames(ref: AttachmentTargetRef, domain: Domain, course: Course, name: string,
  nodes: Map<string, StructureNode>, node?: StructureNode): AttachmentTarget {
  const section = node?.kind === 'section' ? node : undefined;
  const chapter = node?.kind === 'chapter' ? node : section && nodes.get(section.parentId);
  const module = node?.kind === 'module' ? node : chapter && nodes.get(chapter.parentId);
  return {
    ...ref, name, domainName: domain.name, courseName: course.name,
    ...(module ? { moduleName: module.name } : {}),
    ...(chapter ? { chapterName: chapter.name } : {}),
    ...(section ? { sectionName: section.name } : {}),
  };
}
function projectSource(source: Source): SourceAttachment['source'] {
  return {
    id: source.id, filename: source.filename,
    ...(source.title !== undefined ? { title: source.title } : {}),
    ...(source.kind !== undefined ? { kind: source.kind } : {}),
  };
}
function view(link:StoredAttachment,source:Source,target:AttachmentTarget,proof?:PassageRef):SourceAttachment{
  return {
    id:link.id,role:link.role,createdAt:link.createdAt,
    ...(proof?{reference:proof}:link.reference?{referenceStale:true as const}:{}),
    source:projectSource(source),target,
  };
}
type PassageProof={reference:PassageRef;fingerprint:string};
function resolvePassage(source:Source,requested:PassageRef):PassageProof {
  const prepared=source.prepared;
  if(!prepared||(source.status!=='ready'&&source.status!=='partial')||(!isPdf(source)&&requested.page!==undefined))throw invalidRef();
  const hash=createHash('sha256').update('knowledge-source-attachment-passage/v1\0')
    .update(JSON.stringify([source.id,source.kind??'pdf']));
  if(requested.blockId){
    const matched=prepared.blocks?.find(entry=>entry.blockId===requested.blockId);
    if(!matched||prepared.blocks?.some(entry=>entry!==matched&&entry.blockId===requested.blockId))throw invalidRef();
    const rawPage=matched.sourceRef?.page;
    const page=isPdf(source)&&positive(rawPage)?rawPage:undefined;
    if(requested.page!==undefined&&requested.page!==page)throw invalidRef();
    hash.update(JSON.stringify(['block',matched.blockId,matched.text,matched.kind??null,
      matched.sourceRef??null,matched.fullTextRange??null]));
    return {reference:{blockId:matched.blockId,...(page!==undefined?{page}:{})},fingerprint:hash.digest('hex')};
  }
  const page=requested.page!;
  if(!isPdf(source)||!positive(page))throw invalidRef();
  hash.update(JSON.stringify(['page',page]));
  let found=false;
  for(const rows of [prepared.blocks,prepared.tableOfContents,prepared.processingLimits]){
    hash.update('\0');
    for(const entry of rows??[]){
      if(entry.sourceRef?.page!==page)continue;
      found=true;hash.update(JSON.stringify(entry)).update('\0');
    }
  }
  if(!found)throw invalidRef();
  return {reference:{page},fingerprint:hash.digest('hex')};
}

export async function makeSourceAttachmentStore(dataDir: string, library: Library) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'source-attachments');
  await ensurePrivateDir(dir);
  const snapshot = join(dir, 'attachments.json');

  async function resolveTarget(ref: AttachmentTargetRef) {
    if (!isTarget(ref)) throw invalid('Choisis un élément cible valide.');
    const { domainId, courseId, kind, id } = ref;
    try {
      const domain = await library.domains.get(domainId);
      const course = (await library.courses.list(domainId)).find(item => item.id === courseId);
      if (!course) throw missing();
      if (kind === 'course') return withNames(ref, domain, course, course.name, new Map());
      const nodes = new Map((await library.structure.list(domainId, courseId)).map(node => [node.id, node]));
      const node = nodes.get(kind === 'notion' ? ref.sectionId! : id);
      if (!node || node.kind !== (kind === 'notion' ? 'section' : kind)) throw missing();
      const name = kind === 'notion' ? (await library.notions.get(domainId, courseId, node.id, id)).name : node.name;
      return withNames(ref, domain, course, name, nodes, node);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw missing();
      throw error;
    }
  }

  async function read(): Promise<StoredAttachment[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > snapshotLimit || (stat.mode & 0o077) !== 0 ||
          (process.getuid && stat.uid !== process.getuid())) throw corrupt();
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.attachments) || !value.attachments.every(isStored) ||
          new Set(value.attachments.map(item => item.id)).size !== value.attachments.length ||
          new Set(value.attachments.map(attachmentKey)).size !== value.attachments.length) throw corrupt();
        return value.attachments;
      } finally { await file.close(); }
    } catch (error) {
      if (enoent(error)) return [];
      if (error instanceof SyntaxError) throw corrupt();
      throw error;
    }
  }

  async function persist(attachments: StoredAttachment[]) {
    const data = JSON.stringify({ schemaVersion: 1, attachments });
    if (Buffer.byteLength(data) > snapshotLimit)
      throw new ApiError(409, 'SOURCE_ATTACHMENT_CAPACITY', 'Le stockage local des rattachements a atteint sa limite.');
    const temp = join(dir, '.attachments-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(data); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, snapshot);
    } finally { await rm(temp, { force: true }); }
  }

  async function write<T>(mutate: (attachments: StoredAttachment[]) => Promise<T>): Promise<T> {
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const attachments = await read();
      const value = await mutate(attachments);
      await persist(attachments);
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; }
    finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  async function availableSource(id: string) {
    if (!uuid(id)) throw sourceMissing();
    const source = await library.sources.metadata(id);
    try {
      const original = await library.sources.file(source);
      try { if (!(await original.stat()).isFile()) throw sourceMissing(); }
      finally { await original.close(); }
    } catch (error) {
      if (enoent(error)) throw sourceMissing();
      throw error;
    }
    return source;
  }

  async function currentProofs(source:Source,links:readonly StoredAttachment[],budget:{remaining:number}){
    const proofs=emptyProofs();
    if(budget.remaining<=0||(source.status!=='ready'&&source.status!=='partial'))return proofs;
    const eligible=links.filter(link=>link.fingerprint&&link.reference&&(isPdf(source)||link.reference.page===undefined));
    if(!eligible.length)return proofs;
    budget.remaining--;
    let current:Source;
    try{current=await library.sources.get(source.id);}
    catch{ return proofs; } // Do not hide a still-present original if preparation is missing or unreadable.
    if(current.kind!==source.kind||(current.status!=='ready'&&current.status!=='partial'))return proofs;
    const cache=new Map<string,PassageProof|null>();
    for(const link of eligible){
      const key=JSON.stringify([link.reference!.blockId??null,link.reference!.page??null]);
      if(!cache.has(key)){
        if(cache.size>=maxUniquePassages)continue;
        let proof:PassageProof|null=null;
        try{proof=resolvePassage(current,link.reference!);}
        catch(error){if(!(error instanceof ApiError)||error.code!=='INVALID_SOURCE_REFERENCE')throw error;}
        cache.set(key,proof);
      }
      const proof=cache.get(key);
      if(proof&&proof.fingerprint===link.fingerprint)proofs.set(link.id,proof.reference);
    }
    return proofs;
  }

  return {
    async candidates(sourceId: string) {
      await availableSource(sourceId);
      const targets: AttachmentTarget[] = [];
      for (const domain of await library.domains.list()) {
        for (const course of await library.courses.list(domain.id)) {
          const scope = { domainId: domain.id, courseId: course.id };
          const nodes = new Map((await library.structure.list(domain.id, course.id)).map(node => [node.id, node]));
          targets.push(withNames({ ...scope, kind:'course', id:course.id }, domain, course, course.name, nodes));
          for (const node of nodes.values()) {
            targets.push(withNames({ ...scope, kind:node.kind, id:node.id }, domain, course, node.name, nodes, node));
            if (node.kind !== 'section') continue;
            for (const notion of await library.notions.list(domain.id, course.id, node.id))
              targets.push(withNames({ ...scope, kind:'notion', id:notion.id, sectionId:node.id }, domain, course, notion.name, nodes, node));
          }
        }
      }
      return targets;
    },
    async forSource(sourceId:string){
      const source=await availableSource(sourceId);
      const active:{link:StoredAttachment;target:AttachmentTarget}[]=[];
      for(const link of await read()){
        if(link.sourceId!==sourceId)continue;
        try{active.push({link,target:await resolveTarget(link.target)});}
        catch(error){if(!(error instanceof ApiError)||error.status!==404)throw error;}
      }
      const proofs=await currentProofs(source,active.map(item=>item.link),{remaining:maxPreparedSources});
      return active.map(({link,target})=>view(link,source,target,proofs.get(link.id)));
    },
    async forTarget(ref:AttachmentTargetRef){
      const target=await resolveTarget(ref),expected=targetKey(ref);
      const links=(await read()).filter(link=>targetKey(link.target)===expected);
      const bySource=new Map<string,StoredAttachment[]>();
      for(const link of links){
        const group=bySource.get(link.sourceId)??[];
        group.push(link);bySource.set(link.sourceId,group);
      }
      const active=new Map<string,{source:Source;proofs:Map<string,PassageRef>}>();
      const budget={remaining:maxPreparedSources};
      for(const [id,group] of bySource){
        try{
          const source=await availableSource(id);
          active.set(id,{source,proofs:await currentProofs(source,group,budget)});
        }catch(error){
          if(!(error instanceof ApiError)||(error.status!==404&&error.code!=='SOURCE_UNREADABLE'))throw error;
        }
      }
      return links.flatMap(link=>{
        const item=active.get(link.sourceId);
        return item?[view(link,item.source,target,item.proofs.get(link.id))]:[];
      });
    },
    async create(sourceId: string, input: unknown) {
      if (!record(input) || !keys(input, ['target','role','reference','expectedPreparationVersion']) || !isTarget(input.target) ||
        !known(attachmentRoles, input.role) || (input.reference !== undefined && !isPassage(input.reference))||
        (input.expectedPreparationVersion!==undefined&&(input.reference===undefined||typeof input.expectedPreparationVersion!=='string'||
          !fingerprintPattern.test(input.expectedPreparationVersion))))
        throw invalid('Choisis un élément cible, un rôle explicite et, si nécessaire, un passage de la source.');
      const { target: ref, role, reference: requested,expectedPreparationVersion } = input;
      const {link,source,target}=await write(async attachments => {
        const source = await availableSource(sourceId);
        const target = await resolveTarget(ref);
        const base = { sourceId, target: ref, role };
        // One source load serves both checks: never resolve the locator
        // from a newer generation than the token that authorized this write.
        const verified=expectedPreparationVersion===undefined?undefined:await library.sources.get(sourceId);
        if(verified&&expectedPreparationVersion!==attachmentPreparationVersion(verified))throw stalePreparation();
        if (attachments.some(item => attachmentKey(item) === attachmentKey(base)))
          throw new ApiError(409, 'DUPLICATE_SOURCE_ATTACHMENT', 'Cette source est déjà rattachée à cet élément avec ce rôle.');
        if(requested?.page!==undefined&&!isPdf(source))throw invalidRef();
        const proof=requested?resolvePassage(verified??await library.sources.get(sourceId),requested):undefined;
        const link:StoredAttachment={...base,id:randomUUID(),createdAt:new Date().toISOString(),...proof};
        attachments.unshift(link);
        return {link,source,target};
      });
      const proofs=await currentProofs(source,[link],{remaining:1});
      return view(link,source,target,proofs.get(link.id));
    },
  };
}

type SourceAttachmentStore = Awaited<ReturnType<typeof makeSourceAttachmentStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie le rattachement au format JSON.');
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
    const abort = () => { clean(); reject(invalid('Le transfert du rattachement a été interrompu.')); };
    req.on('end', finish); req.on('error', abort); req.on('aborted', abort); req.on('data', add);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw invalid('Le rattachement ne contient pas un JSON valide.'); }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store' });
  res.end(buffer);
}

/** Mount after loopback request validation. References never result in outbound network access. */
export async function handleSourceAttachmentRequest(req: IncomingMessage, res: ServerResponse, store: SourceAttachmentStore): Promise<boolean> {
  const pathname = req.url ?? '';
  if (req.method === 'GET' && (pathname === '/api/source-attachments' || pathname.startsWith('/api/source-attachments?'))) {
    const query = new URLSearchParams(pathname.split('?').slice(1).join('?'));
    const fields = [...query.keys()];
    if (new Set(fields).size !== fields.length) throw invalid('Renseigne une cible unique.');
    const target = Object.fromEntries(query.entries());
    if (!isTarget(target)) throw invalid('Renseigne une cible valide pour lire ses sources.');
    reply(res, 200, { attachments: await store.forTarget(target) });
    return true;
  }
  const [, id, type] = /^\/api\/sources\/([a-f0-9-]+)\/(attachment-candidates|attachments)$/.exec(pathname) ?? [];
  if (!id || !type) return false;
  if (type === 'attachment-candidates' && req.method === 'GET')
    reply(res, 200, { targets: await store.candidates(id) });
  else if (type === 'attachments' && req.method === 'GET')
    reply(res, 200, { attachments: await store.forSource(id) });
  else if (type === 'attachments' && req.method === 'POST')
    reply(res, 201, { attachment: await store.create(id, await json(req)) });
  else return false;
  return true;
}
