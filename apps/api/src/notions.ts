import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { LibraryStructuralClock } from './library-structural-clock.ts';
import { ApiError } from './model.ts';

type ReadBudget = {readUtf8(file:FileHandle):Promise<string>};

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
};
export type BookOrigin = {sourceId:string;version:string;segmentId:string;label:string;page?:number};
export type Notion = NotionContent & {
  id: string; sectionId: string; revision: number; createdAt: string; updatedAt: string; bookOrigin?:BookOrigin;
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
const tooLarge = () => new ApiError(413, 'NOTION_BODY_TOO_LARGE', 'Le contenu de la notion dépasse la taille maximale.');
const limit = 512 * 1024;
const orderBodyLimit = 48 * 1024;
const maxNotionOrder = 500;
const invalidOrder=()=>new ApiError(400,'INVALID_NOTION_ORDER','L’ordre doit reprendre chaque notion de cette section une seule fois.');
const staleOrder=()=>new ApiError(409,'STALE_NOTION_ORDER','L’ordre ou le contenu de cette section a changé. Recharge les notions avant de réessayer.');
const orderCapacity=()=>new ApiError(409,'NOTION_ORDER_CAPACITY','Cette section dépasse la limite de 500 notions pour le réordonnancement.');
const orderTooLarge=()=>new ApiError(413,'NOTION_ORDER_BODY_TOO_LARGE','La demande de réordonnancement dépasse 48 Kio.');

function readNotionOrder(input:unknown){
  if(!record(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'expectedOrder')||!Object.hasOwn(input,'orderedIds'))
    throw invalidOrder();
  function ids(value:unknown){
    if(!Array.isArray(value)||value.length>maxNotionOrder)throw invalidOrder();
    const seen=new Set<string>();
    for(const id of value){
      if(!uuid(id)||seen.has(id))throw invalidOrder();
      seen.add(id);
    }
    return {ordered:[...seen],seen};
  }
  const expected=ids(input.expectedOrder),proposed=ids(input.orderedIds);
  if(expected.ordered.length!==proposed.ordered.length||proposed.ordered.some(id=>!expected.seen.has(id)))throw invalidOrder();
  return {expectedOrder:expected.ordered,orderedIds:proposed.ordered};
}
const writes = new Map<string, Promise<void>>();
const nameKey = (name: string) => name.normalize('NFC').trim().toLocaleLowerCase('fr');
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

function readSources(value: unknown): NotionSource[] {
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
    !Object.hasOwn(textFields, key) && key !== 'blocks' && key !== 'sources' && !(patch && key === 'expectedRevision')))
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
  if (patch && (!Object.keys(fields).length || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1))
    throw invalid('Une révision connue et au moins un champ à enregistrer sont nécessaires.');
  return { fields, expectedRevision: input.expectedRevision };
}

function decodeBookOrigin(value:unknown):value is BookOrigin {
  return record(value)&&Object.keys(value).every(key=>['sourceId','version','segmentId','label','page'].includes(key))&&
    uuid(value.sourceId)&&typeof value.version==='string'&&/^[a-f0-9]{64}$/.test(value.version)&&
    typeof value.segmentId==='string'&&/^(?:p[1-9]\d{0,15}|s\d{1,8})$/.test(value.segmentId)&&
    typeof value.label==='string'&&value.label.isWellFormed()&&value.label.trim()===value.label&&value.label.length>0&&
    value.label.length<=520&&!/[\u0000-\u001f\u007f]/u.test(value.label)&&
    (value.page===undefined||(typeof value.page==='number'&&Number.isSafeInteger(value.page)&&value.page>0));
}

function decodeNotion(data: unknown, sectionId: string): data is Notion {
  if (!record(data) || !uuid(data.id) || data.sectionId !== sectionId || !Number.isSafeInteger(data.revision) ||
    Number(data.revision) < 1 || typeof data.createdAt !== 'string' || typeof data.updatedAt !== 'string' ||
    (data.bookOrigin!==undefined&&!decodeBookOrigin(data.bookOrigin)))
    return false;
  try {
    const content = Object.fromEntries([...Object.keys(textFields), 'blocks', 'sources'].map(key => [key, data[key]]));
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
  dataDir: string, requireSection: (domainId: string, courseId: string, sectionId: string, budget?:ReadBudget) => Promise<unknown>,
  structuralClock?: Pick<LibraryStructuralClock,'withWrite'>,
) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'notions');
  await ensurePrivateDir(dir);

  async function scope(domainId: string, courseId: string, sectionId: string, budget?:ReadBudget) {
    if (!uuid(domainId) || !uuid(courseId) || !uuid(sectionId)) throw missingSection();
    await requireSection(domainId, courseId, sectionId, budget);
    return join(dir, domainId + '-' + courseId + '-' + sectionId + '.json');
  }

  async function read(snapshot: string, sectionId: string, budget?:ReadBudget): Promise<Notion[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW | (budget ? constants.O_NONBLOCK : 0));
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier des notions Knowledge doit être privé.');
        const value: unknown = JSON.parse(budget ? await budget.readUtf8(file) : await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.notions) ||
          !value.notions.every(notion => decodeNotion(notion, sectionId)) ||
          new Set(value.notions.map(notion => notion.id)).size !== value.notions.length ||
          new Set(value.notions.map(notion => nameKey(notion.name))).size !== value.notions.length)
          throw new Error('Le fichier des notions Knowledge est invalide.');
        return value.notions;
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
    mutate: (notions: Notion[]) => { value: T; changed: boolean }|Promise<{value:T;changed:boolean}>,
  ): Promise<T> {
    const commit = async () => {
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
    };
    return structuralClock ? await structuralClock.withWrite(commit) : await commit();
  }

  const find = (notions: Notion[], id: string) => {
    const index = uuid(id) ? notions.findIndex(notion => notion.id === id) : -1;
    const notion = notions[index];
    if (!notion) throw missing();
    return { notion, index };
  };

  async function create(domainId:string,courseId:string,sectionId:string,input:unknown,resolveOrigin?:()=>Promise<BookOrigin>){
    const {fields}=readFields(input,false);
    const name=fields.name!;
    return await write(domainId,courseId,sectionId,async notions=>{
      const bookOrigin=await resolveOrigin?.();
      if(resolveOrigin){
        // Reconfirm the exact destination when a queued passage import actually commits.
        await requireSection(domainId,courseId,sectionId);
        if(!decodeBookOrigin(bookOrigin))throw invalid('L’origine du passage sélectionné est invalide.');
      }
      if(notions.some(other=>nameKey(other.name)===nameKey(name)))throw duplicate();
      const now=new Date().toISOString();
      const value:Notion={id:randomUUID(),sectionId,name,title:fields.title??'',definition:fields.definition??'',
        explanation:fields.explanation??'',example:fields.example??'',caution:fields.caution??'',
        blocks:fields.blocks??[],sources:fields.sources??[],revision:1,createdAt:now,updatedAt:now,
        ...(bookOrigin?{bookOrigin}:{})};
      notions.unshift(value);
      return {value,changed:true};
    });
  }

  return {
    async list(domainId: string, courseId: string, sectionId: string, budget?:ReadBudget) {
      return await read(await scope(domainId, courseId, sectionId, budget), sectionId, budget);
    },
    async get(domainId: string, courseId: string, sectionId: string, id: string, budget?:ReadBudget) {
      return find(await read(await scope(domainId, courseId, sectionId, budget), sectionId, budget), id).notion;
    },
    create:(domainId:string,courseId:string,sectionId:string,input:unknown)=>create(domainId,courseId,sectionId,input),
    async createFromBook(domainId:string,courseId:string,sectionId:string,input:unknown,resolveOrigin:()=>Promise<BookOrigin>){
      return await create(domainId,courseId,sectionId,input,resolveOrigin);
    },
    async reorder(domainId:string,courseId:string,sectionId:string,input:unknown){
      const {expectedOrder,orderedIds}=readNotionOrder(input);
      return await write(domainId,courseId,sectionId,notions=>{
        if(notions.length>maxNotionOrder)throw orderCapacity();
        if(notions.length!==expectedOrder.length||notions.some((item,index)=>item.id!==expectedOrder[index]))
          throw staleOrder();
        if(orderedIds.every((id,index)=>id===expectedOrder[index]))return {value:notions,changed:false};
        // Membership is the exact current section and records themselves never change.
        const byId=new Map(notions.map(notion=>[notion.id,notion]));
        notions.splice(0,notions.length,...orderedIds.map(id=>byId.get(id)!));
        return {value:notions,changed:true};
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
  };
}

export type NotionStore = Awaited<ReturnType<typeof makeNotionStore>>;

async function json(req: IncomingMessage, order=false): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  const validContentType=order
    ?/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/i.test(type)
      &&(req.headers['content-encoding']===undefined||req.headers['content-encoding']==='identity')
    :/^application\/json(?:\s*;|$)/i.test(type);
  if(!validContentType)throw new ApiError(415,'JSON_REQUIRED',order?
    'Envoie l’ordre des notions au format JSON UTF-8.':'Envoie le contenu de la notion au format JSON.');
  const length = req.headers['content-length'];
  const cap=order?orderBodyLimit:limit,oversize=order?orderTooLarge:tooLarge;
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > cap)) throw oversize();
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => {
      req.off('data', add); req.off('end', finish); req.off('error', abort); req.off('aborted', abort);
    };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > cap) { req.pause(); clean(); reject(oversize()); }
      else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(order?invalidOrder():invalid('Le transfert de la notion a été interrompu.')); };
    req.on('end', finish); req.on('error', abort); req.on('aborted', abort); req.on('data', add);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw order?invalidOrder():invalid('Les informations de la notion ne sont pas un JSON valide.'); }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buffer.length, 'cache-control': 'no-store' });
  res.end(buffer);
}

/** Mount after the shared loopback Origin/Host check. References are kept as data, never fetched here. */
export async function handleNotionRequest(req: IncomingMessage, res: ServerResponse, store: NotionStore): Promise<boolean> {
  const [, domainId, courseId, sectionId, id] =
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/sections\/([a-f0-9-]+)\/notions(?:\/(order|[a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId || !sectionId) return false;
  if(id==='order'){
    if(req.method!=='PATCH')return false;
    reply(res,200,{notions:await store.reorder(domainId,courseId,sectionId,await json(req,true))});
    return true;
  }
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
