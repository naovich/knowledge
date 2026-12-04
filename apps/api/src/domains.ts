import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { LibraryStructuralClock } from './library-structural-clock.ts';
import { ApiError } from './model.ts';
import { readLibraryOrder,readLibraryOrderBody,reorderLibraryRows } from './root-course-order.ts';

export type DomainCourseReadBudget = { readUtf8(file: FileHandle): Promise<string> };

export type Domain = {
  id: string;
  name: string;
  description: string;
  goal: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

const domainId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const missing = () => new ApiError(404, 'DOMAIN_NOT_FOUND', 'Ce domaine n’existe pas.');
const invalid = (message: string) => new ApiError(400, 'INVALID_DOMAIN_FIELDS', message);
const stale = () => new ApiError(409, 'STALE_REVISION', 'Ce domaine a changé depuis son dernier chargement.');
const duplicate = () => new ApiError(409, 'DUPLICATE_DOMAIN', 'Un domaine porte déjà ce nom. Confirme pour conserver deux domaines distincts.');
const oversize = () => new ApiError(413, 'DOMAIN_BODY_TOO_LARGE', 'Les informations du domaine dépassent la taille maximale.');
const limit = 64 * 1024;
const writes = new Map<string, Promise<void>>();
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isMissing = (error: unknown) => isRecord(error) && error.code === 'ENOENT';

function nameKey(value: string) {
  return value.normalize('NFC').trim().toLocaleLowerCase('fr');
}

function asString(value: unknown, key: 'name' | 'description' | 'goal') {
  if (typeof value !== 'string') throw invalid('Le nom, la description et l’objectif doivent être du texte.');
  const result = value.normalize('NFC').trim();
  if (key === 'name' && !result)
    throw new ApiError(400, 'DOMAIN_NAME_REQUIRED', 'Renseigne un nom pour ce domaine.');
  if (result.length > (key === 'name' ? 160 : 4000) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result) ||
    (key === 'name' && /[\r\n\t]/u.test(result)))
    throw invalid('Le nom doit tenir sur une ligne (160 caractères). La description et l’objectif sont limités à 4 000 caractères chacun.');
  return result;
}

function readFields(input: unknown, patch: boolean) {
  if (!isRecord(input)) throw invalid('Les informations du domaine doivent former un objet.');
  const allowed = ['name', 'description', 'goal', 'confirmDuplicate', ...(patch ? ['expectedRevision'] : [])];
  if (Object.keys(input).some(key => !allowed.includes(key)) ||
    ('confirmDuplicate' in input && typeof input.confirmDuplicate !== 'boolean'))
    throw invalid('Les informations du domaine ne correspondent pas aux champs autorisés.');
  const fields: Partial<Pick<Domain, 'name' | 'description' | 'goal'>> = {};
  for (const key of ['name', 'description', 'goal'] as const) {
    if (Object.hasOwn(input, key)) fields[key] = asString(input[key], key);
  }
  if (!patch && fields.name === undefined)
    throw new ApiError(400, 'DOMAIN_NAME_REQUIRED', 'Renseigne un nom pour ce domaine.');
  if (patch && Object.keys(fields).length === 0) throw invalid('Aucune modification à enregistrer.');
  if (patch && (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1))
    throw invalid('Recharge le domaine avant de modifier sa révision.');
  return { fields, confirmDuplicate: input.confirmDuplicate === true, expectedRevision: input.expectedRevision };
}

function isDomain(value: unknown): value is Domain {
  return isRecord(value) && typeof value.id === 'string' && domainId.test(value.id) &&
    typeof value.name === 'string' && Boolean(value.name.trim()) && typeof value.description === 'string' &&
    typeof value.goal === 'string' && Number.isSafeInteger(value.revision) && Number(value.revision) > 0 &&
    typeof value.createdAt === 'string' && typeof value.updatedAt === 'string';
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

export async function makeDomainStore(dataDir: string, structuralClock?: Pick<LibraryStructuralClock, 'withWrite'>) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'domains');
  await ensurePrivateDir(dir);
  const snapshot = join(dir, 'index.json');

  async function list(budget?: DomainCourseReadBudget): Promise<Domain[]> {
    let file: FileHandle;
    try {
      file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW | (budget ? constants.O_NONBLOCK : 0));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
        throw new Error('Le fichier des domaines Knowledge doit être privé.');
      const value: unknown = JSON.parse(budget ? await budget.readUtf8(file) : await file.readFile('utf8'));
      if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.domains) ||
        !value.domains.every(isDomain) || new Set(value.domains.map(domain => domain.id)).size !== value.domains.length)
        throw new Error('Le fichier des domaines Knowledge est invalide.');
      return value.domains;
    } finally {
      await file.close();
    }
  }

  async function persist(domains: Domain[]) {
    const temp = join(dir, '.domains-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify({ schemaVersion: 1, domains }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, snapshot);
    } finally {
      await rm(temp, { force: true });
    }
  }

  function write<T>(mutate: (domains: Domain[]) => { value: T; changed: boolean }): Promise<T> {
    const run = () => writeQueued(mutate);
    return structuralClock ? structuralClock.withWrite(run) : run();
  }

  async function writeQueued<T>(mutate: (domains: Domain[]) => { value: T; changed: boolean }): Promise<T> {
    // All handlers/stores for this local API process share the queue for the same private directory.
    // Compare the revision and check duplicate names under the same queue slot as the atomic replacement.
    const pending = (writes.get(dir) ?? Promise.resolve()).then(async () => {
      const domains = await list();
      const { value, changed } = mutate(domains);
      if (changed) await persist(domains);
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(dir, tail);
    try {
      return await pending;
    } finally {
      if (writes.get(dir) === tail) writes.delete(dir);
    }
  }

  const get = (domains: Domain[], id: string) => {
    const index = domainId.test(id) ? domains.findIndex(domain => domain.id === id) : -1;
    const domain = domains[index];
    if (!domain) throw missing();
    return { domain, index };
  };

  return {
    list,
    async get(id: string, budget?: DomainCourseReadBudget) {
      if (!domainId.test(id)) throw missing();
      return get(await list(budget), id).domain;
    },
    async create(input: unknown) {
      const { fields, confirmDuplicate } = readFields(input, false);
      const name = fields.name!;
      return await write(domains => {
        if (!confirmDuplicate && domains.some(domain => nameKey(domain.name) === nameKey(name)))
          throw duplicate();
        const now = new Date().toISOString();
        const domain: Domain = {
          id: randomUUID(), name, description: fields.description ?? '', goal: fields.goal ?? '',
          revision: 1, createdAt: now, updatedAt: now,
        };
        domains.unshift(domain);
        return { value: domain, changed: true };
      });
    },
    async reorder(input:unknown){
      const order=readLibraryOrder(input,'DOMAIN');
      return await write(domains=>({changed:reorderLibraryRows(domains,order,'DOMAIN'),value:domains}));
    },
    async update(id: string, input: unknown) {
      if (!domainId.test(id)) throw missing();
      const { fields, confirmDuplicate, expectedRevision } = readFields(input, true);
      return await write(domains => {
        const { domain, index } = get(domains, id);
        if (domain.revision !== expectedRevision) throw stale();
        const name = fields.name;
        if (name !== undefined && nameKey(domain.name) !== nameKey(name) && !confirmDuplicate &&
          domains.some(other => other.id !== id && nameKey(other.name) === nameKey(name)))
          throw duplicate();
        const updated = { ...domain, ...fields };
        if (domain.name === updated.name && domain.description === updated.description && domain.goal === updated.goal)
          return { value: domain, changed: false };
        const value = { ...updated, revision: domain.revision + 1, updatedAt: new Date().toISOString() };
        domains[index] = value;
        return { value, changed: true };
      });
    },
  };
}

export type DomainStore = Awaited<ReturnType<typeof makeDomainStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations du domaine au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw oversize();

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
      if (size > limit) {
        req.pause();
        clean();
        reject(oversize());
      } else {
        chunks.push(chunk);
      }
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert du domaine a été interrompu.')); };
    req.on('end', finish);
    req.on('error', abort);
    req.on('aborted', abort);
    req.on('data', add);
  });

  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
  } catch {
    throw invalid('Les informations du domaine ne sont pas un JSON valide.');
  }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
  res.end(buf);
}

/** Mount after the shared loopback Origin/Host check and let the API's error handler serialize ApiError. */
export async function handleDomainRequest(req: IncomingMessage, res: ServerResponse, domains: DomainStore): Promise<boolean> {
  const target = req.url ?? '';
  if(target==='/api/domains/order'&&req.method==='PATCH'){
    reply(res,200,{domains:await domains.reorder(await readLibraryOrderBody(req,'DOMAIN'))});
    return true;
  }
  if (target === '/api/domains') {
    if (req.method === 'GET') {
      reply(res, 200, { domains: await domains.list() });
      return true;
    }
    if (req.method === 'POST') {
      reply(res, 201, { domain: await domains.create(await json(req)) });
      return true;
    }
  }
  const match = /^\/api\/domains\/([a-f0-9-]+)$/.exec(target);
  const id = match?.[1];
  if (id && req.method === 'GET') {
    reply(res, 200, { domain: await domains.get(id) });
    return true;
  }
  if (id && req.method === 'PATCH') {
    reply(res, 200, { domain: await domains.update(id, await json(req)) });
    return true;
  }
  return false;
}
