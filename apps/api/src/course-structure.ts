import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { LibraryReadBudgetError,makeLibraryReadBudget } from './library-read-budget.ts';
import type { LibraryStructuralClock } from './library-structural-clock.ts';
import { ApiError } from './model.ts';

type ReadBudget = {readUtf8(file:FileHandle):Promise<string>};

export type StructureKind = 'module' | 'chapter' | 'section';
export type StructureNode = {
  id: string;
  parentId: string;
  kind: StructureKind;
  name: string;
  description: string;
  goal: string;
  position: number;
  revision: number;
};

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
const required = () => new ApiError(400, 'STRUCTURE_NAME_REQUIRED', 'Renseigne un nom pour cet élément.');
const tooLarge = () => new ApiError(413, 'STRUCTURE_BODY_TOO_LARGE', 'Les informations de structure dépassent la taille maximale.');
const limit = 64 * 1024;
type StoredNode=Omit<StructureNode,'revision'>&{revision?:number};
const withRevision=(node:StoredNode):StructureNode=>({...node,revision:node.revision??1});
const moveBodyLimit=4096, maxMoveNodes=500;
const moveBudget=()=>makeLibraryReadBudget({maxSnapshotBytes:4*1024*1024,maxTotalBytes:12*1024*1024});
const staleMove=()=>new ApiError(409,'STALE_STRUCTURE_MOVE','La structure a changé. Vérifie le nouvel aperçu avant de confirmer.');
const moveCapacity=()=>new ApiError(413,'STRUCTURE_MOVE_CAPACITY','La structure dépasse la limite de taille pour un déplacement.');
const renameRequired=()=>new ApiError(409,'STRUCTURE_MOVE_RENAME_REQUIRED','Un élément porte ce nom dans le parent choisi. Choisis un autre nom.');
const invalidMove=()=>new ApiError(400,'INVALID_STRUCTURE_MOVE','Choisis un chapitre ou une section et un parent compatible dans le même cours.');
type MoveChoice={nodeId:string;destinationParentId:string;rename?:string};
type MovePreview={status:'ready'|'rename_required'|'no_op';fingerprint:string;beforePath:string[];afterPath:string[];conflicts?:string[]};

function readMove(input:unknown,confirm:boolean):MoveChoice&{expectedFingerprint?:string}{
  if(!record(input)||Object.keys(input).some(key=>!['nodeId','destinationParentId','rename',...(confirm?['expectedFingerprint']:[])].includes(key))||
    !uuid(input.nodeId)||!uuid(input.destinationParentId)||
    (confirm&&(typeof input.expectedFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(input.expectedFingerprint))))
    throw invalidMove();
  let rename:string|undefined;
  if(Object.hasOwn(input,'rename')){
    if(typeof input.rename!=='string'||!input.rename.isWellFormed()||input.rename.length>160||
      /[\u0000-\u001f\u007f-\u009f]/u.test(input.rename)||!input.rename.trim())throw invalidMove();
    rename=input.rename.normalize('NFC').trim();
    if(rename.length>160)throw invalidMove();
  }
  return {nodeId:input.nodeId,destinationParentId:input.destinationParentId,
    ...(rename===undefined?{}:{rename}),...(confirm?{expectedFingerprint:input.expectedFingerprint as string}:{})};
}

function fingerprintMove(domainId:string,courseId:string,nodes:StoredNode[],choice:MoveChoice){
  if(nodes.length>maxMoveNodes)throw moveCapacity();
  return createHash('sha256').update(JSON.stringify([
    'knowledge-same-course-move-v1',domainId,courseId,choice.nodeId,choice.destinationParentId,choice.rename??null,
    nodes.map(n=>[n.id,n.kind,n.parentId,n.position,n.name,n.revision??null]),
  ])).digest('hex');
}

function planMove(courseId:string,nodes:StoredNode[],choice:MoveChoice,fingerprint:string):{
  preview:MovePreview;source:StoredNode;destination:StoredNode;nextName:string;
}{
  const catalog=new Map(nodes.map(node=>[node.id,node]));
  const source=catalog.get(choice.nodeId),destination=catalog.get(choice.destinationParentId);
  if(!source||!destination)throw nodeMissing();
  if(!((source.kind==='chapter'&&destination.kind==='module')||(source.kind==='section'&&destination.kind==='chapter')))
    throw invalidMove();
  function ancestry(node:StoredNode){
    const chain=[node.name];
    for(let edge=node.parentId;edge!==courseId;){
      const parent=catalog.get(edge)!;chain.unshift(parent.name);edge=parent.parentId;
    }
    return chain;
  }
  const beforePath=ancestry(source);
  if(source.parentId===destination.id){
    if(choice.rename!==undefined)throw invalidMove();
    return {preview:{status:'no_op',fingerprint,beforePath,afterPath:[...beforePath]},source,destination,nextName:source.name};
  }
  const nameKey=(name:string)=>name.normalize('NFC').trim().toLocaleLowerCase('fr').replace(/\s+/gu,' ');
  const siblings=nodes.filter(node=>node.parentId===destination.id);
  const originalConflicts=siblings.filter(node=>nameKey(node.name)===nameKey(source.name));
  if(!originalConflicts.length&&choice.rename!==undefined)throw invalidMove();
  const nextName=choice.rename??source.name;
  const conflicts=originalConflicts.length?siblings.filter(node=>nameKey(node.name)===nameKey(nextName)).map(node=>node.name):[];
  return {preview:{status:conflicts.length?'rename_required':'ready',fingerprint,beforePath,
    afterPath:[...ancestry(destination),nextName],...(conflicts.length?{conflicts}:{})},source,destination,nextName};
}
async function boundedMove<T>(run:()=>Promise<T>):Promise<T>{
  try{return await run();}
  catch(error){
    if(error instanceof LibraryReadBudgetError){
      if(error.code==='snapshot_changed')throw staleMove();
      if(error.code==='snapshot_byte_limit'||error.code==='total_byte_limit')throw moveCapacity();
      throw new ApiError(422,'STRUCTURE_MOVE_UNAVAILABLE','Impossible de vérifier la structure de ce cours.');
    }
    if(error instanceof ApiError)throw error;
    throw new ApiError(422,'STRUCTURE_MOVE_UNAVAILABLE','Impossible de vérifier la structure de ce cours.');
  }
}
const writes = new Map<string, Promise<void>>();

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

function typeForParent(courseId: string, parentId: string, nodes: StructureNode[]): StructureKind | undefined {
  if (parentId === courseId) return 'module';
  const parent = nodes.find(node => node.id === parentId);
  return parent?.kind === 'module' ? 'chapter' : parent?.kind === 'chapter' ? 'section' : undefined;
}

function decodeNode(node: unknown): node is StoredNode {
  return record(node) && uuid(node.id) && uuid(node.parentId) && kind(node.kind) &&
    typeof node.name === 'string' && Boolean(node.name.trim()) && typeof node.description === 'string' &&
    typeof node.goal === 'string' && (node.kind !== 'section' || node.goal === '') &&
    Number.isSafeInteger(node.position) && Number(node.position) >= 0 &&
    (node.revision === undefined || (Number.isSafeInteger(node.revision) && Number(node.revision) >= 1));
}

function flatten<T extends StoredNode>(nodes:T[],courseId:string):T[] {
  const groups = new Map<string,T[]>();
  for (const node of nodes) {
    const group = groups.get(node.parentId) ?? [];
    group.push(node);
    groups.set(node.parentId, group);
  }
  for (const group of groups.values()) group.sort((a, b) => a.position - b.position);
  const out:T[] = [];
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
  dataDir: string, requireCourse: (domainId: string, courseId: string, budget?:ReadBudget) => Promise<unknown>,
  structuralClock?: Pick<LibraryStructuralClock,'withWrite'> & Partial<Pick<LibraryStructuralClock,'observeIdle'>>,
) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'course-structure');
  await ensurePrivateDir(dir);

  async function scope(domainId: string, courseId: string, budget?:ReadBudget) {
    if (!uuid(domainId) || !uuid(courseId)) throw missing();
    await requireCourse(domainId, courseId, budget);
    return join(dir, domainId + '-' + courseId + '.json');
  }

  async function readStored(snapshot: string, courseId: string, budget?:ReadBudget): Promise<StoredNode[]> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW | (budget ? constants.O_NONBLOCK : 0));
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier de structure Knowledge doit être privé.');
        const value: unknown = JSON.parse(budget ? await budget.readUtf8(file) : await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.nodes) || !value.nodes.every(decodeNode))
          throw new Error('Le fichier de structure Knowledge est invalide.');
        return flatten(value.nodes,courseId);
      } finally {
        await file.close();
      }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function read(snapshot:string,courseId:string,budget?:ReadBudget){
    return (await readStored(snapshot,courseId,budget)).map(withRevision);
  }

  async function persist(snapshot: string, nodes: StoredNode[]) {
    const temp = join(dir, '.structure-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify({ schemaVersion: 1, nodes }));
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
    mutate: (nodes: StructureNode[]) => { value: T; changed: boolean },
  ): Promise<T> {
    return await writeStored(domainId,courseId,rows=>{
      const nodes=rows.map(withRevision),result=mutate(nodes);
      if(result.changed){rows.length=0;for(const node of nodes)rows.push(node);}
      return result;
    });
  }

  async function writeStored<T>(domainId:string,courseId:string,
    mutate:(nodes:StoredNode[])=>{value:T;changed:boolean},budget?:ReadBudget,
  ):Promise<T>{
    const commit = async () => {
      const snapshot = await scope(domainId, courseId,budget);
      // Share the single pilot process's queue between stores for the same course.
      const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
        const nodes = await readStored(snapshot, courseId,budget);
        const { value, changed } = mutate(nodes);
        if (changed) await persist(snapshot, nodes);
        return value;
      });
      const tail = pending.then(() => undefined, () => undefined);
      writes.set(snapshot, tail);
      try { return await pending; }
      finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
    };
    return structuralClock ? await structuralClock.withWrite(commit) : await commit();
  }

  function find(nodes: StructureNode[], id: string) {
    const index = uuid(id) ? nodes.findIndex(node => node.id === id) : -1;
    const node = nodes[index];
    if (!node) throw nodeMissing();
    return { node, index };
  }

  return {
    async list(domainId: string, courseId: string, budget?:ReadBudget) {
      return await read(await scope(domainId, courseId, budget), courseId, budget);
    },
    async create(domainId: string, courseId: string, input: unknown) {
      const fields = readNew(input);
      return await write(domainId, courseId, nodes => {
        if (typeForParent(courseId, fields.parentId, nodes) !== fields.kind) throw invalidParent();
        const position = nodes.filter(node => node.parentId === fields.parentId).length;
        const node: StructureNode = { id: randomUUID(), ...fields, position, revision: 1 };
        nodes.push(node);
        return { value: node, changed: true };
      });
    },
    async get(domainId: string, courseId: string, id: string, budget?:ReadBudget) {
      return find(await read(await scope(domainId, courseId, budget), courseId, budget), id).node;
    },
    async update(domainId: string, courseId: string, id: string, input: unknown) {
      const { fields, expectedRevision } = readPatch(input);
      return await write(domainId, courseId, nodes => {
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
    async previewMove(domainId:string,courseId:string,input:unknown){
      const choice=readMove(input,false);
      return await boundedMove(async()=>{
        const before=structuralClock?.observeIdle?.();
        if(before===null)throw staleMove();
        const budget=moveBudget(),nodes=await readStored(await scope(domainId,courseId,budget),courseId,budget);
        if(before!==undefined&&structuralClock?.observeIdle?.()!==before)throw staleMove();
        return planMove(courseId,nodes,choice,fingerprintMove(domainId,courseId,nodes,choice)).preview;
      });
    },
    async move(domainId:string,courseId:string,input:unknown){
      const choice=readMove(input,true);
      return await boundedMove(()=>writeStored(domainId,courseId,nodes=>{
        const current=fingerprintMove(domainId,courseId,nodes,choice);
        if(current!==choice.expectedFingerprint)throw staleMove();
        const {preview,source,destination,nextName}=planMove(courseId,nodes,choice,current);
        if(preview.status==='rename_required')throw renameRequired();
        if(preview.status==='no_op')return {value:nodes.map(withRevision),changed:false};
        // Only this course snapshot changes. Related section/notion identities remain intact.
        const oldParent=source.parentId;
        const oldSiblings=nodes.filter(n=>n.parentId===oldParent&&n.id!==source.id);
        const destinationSiblings=nodes.filter(n=>n.parentId===destination.id);
        const revision=(source.revision??1)+1;
        if(!Number.isSafeInteger(revision))throw invalidMove();
        source.parentId=destination.id;
        source.position=destinationSiblings.length;
        source.name=nextName;
        source.revision=revision;
        oldSiblings.forEach((sibling,position)=>{sibling.position=position;});
        const ordered=flatten(nodes,courseId);
        nodes.splice(0,nodes.length,...ordered);
        return {value:nodes.map(withRevision),changed:true};
      },moveBudget()));
    },
    async reorder(domainId: string, courseId: string, input: unknown) {
      const { parentId, order, expectedOrder } = readOrder(input);
      return await write(domainId, courseId, nodes => {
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
  };
}

export type CourseStructureStore = Awaited<ReturnType<typeof makeCourseStructureStore>>;

async function json(req: IncomingMessage, move=false): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (move?(!/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/i.test(type)||
    (req.headers['content-encoding']!==undefined&&req.headers['content-encoding']!=='identity')):!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations de structure au format JSON.');
  const length = req.headers['content-length'];
  const cap=move?moveBodyLimit:limit;
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > cap)) throw tooLarge();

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
      if (size > cap) { req.pause(); clean(); reject(tooLarge()); }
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
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/structure(?:\/(order|move-preview|move|[a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId) return false;
  if(action==='move-preview'||action==='move'){
    if(req.method!=='POST')return false;
    const input=await json(req,true);
    if(action==='move-preview')reply(res,200,await store.previewMove(domainId,courseId,input));
    else reply(res,200,{nodes:await store.move(domainId,courseId,input)});
    return true;
  }
  if (!action && req.method === 'GET') {
    reply(res, 200, { nodes: await store.list(domainId, courseId) });
    return true;
  }
  if (!action && req.method === 'POST') {
    reply(res, 201, { node: await store.create(domainId, courseId, await json(req)) });
    return true;
  }
  if (action && action !== 'order' && req.method === 'GET') {
    reply(res, 200, { node: await store.get(domainId, courseId, action) });
    return true;
  }
  if (action && action !== 'order' && req.method === 'PATCH') {
    reply(res, 200, { node: await store.update(domainId, courseId, action, await json(req)) });
    return true;
  }
  if (action === 'order' && req.method === 'PATCH') {
    reply(res, 200, { nodes: await store.reorder(domainId, courseId, await json(req)) });
    return true;
  }
  return false;
}
