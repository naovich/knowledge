import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { historyWindow } from './history-window.ts';
import type { CourseStructureStore } from './course-structure.ts';
import type { CourseStore } from './courses.ts';
import { ApiError } from './model.ts';
import type { NotionStore } from './notions.ts';

const studyKinds = ['course', 'chapter', 'section', 'notion'] as const;
const availableModes = ['reading', 'note'] as const;
export type StudyTarget = {
  kind: typeof studyKinds[number]; domainId: string; courseId: string; id: string; sectionId?: string;
};
export type StudyNote = {
  id: string; target: StudyTarget; mode: typeof availableModes[number];
  text: string; revision: number; createdAt: string; updatedAt: string;
};

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const known = <T extends string>(choices: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (choices as readonly string[]).includes(value);
const textField = (value: unknown): value is string => typeof value === 'string' && value.length <= 12_000 && value.isWellFormed() &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const invalidScope = () => new ApiError(400, 'INVALID_STUDY_SCOPE', 'Choisis le cours, le chapitre, la section ou la notion réellement consultés.');
const missingScope = () => new ApiError(404, 'STUDY_TARGET_NOT_FOUND', 'Ce contenu n’existe plus dans ce contexte.');
const missing = () => new ApiError(404, 'STUDY_NOTE_NOT_FOUND', 'Cette note n’existe pas pour ce contenu.');
const invalid = (message: string) => new ApiError(400, 'INVALID_STUDY_NOTE', message);
const stale = () => new ApiError(409, 'STALE_REVISION', 'Cette note a changé. Recharge-la avant de reprendre la modification.');
const corrupt = () => new ApiError(422, 'STUDY_NOTES_UNREADABLE', 'Les notes enregistrées pour ce contenu sont illisibles.');
const tooLarge = () => new ApiError(413, 'STUDY_NOTE_BODY_TOO_LARGE', 'Les informations de la note dépassent la taille maximale.');
const bodyLimit = 96 * 1024;
const snapshotLimit = 16 * 1024 * 1024;
const writes = new Map<string, Promise<void>>();

function isTarget(value: unknown): value is StudyTarget {
  return record(value) && keys(value, ['kind', 'domainId', 'courseId', 'id', 'sectionId']) &&
    known(studyKinds, value.kind) && uuid(value.domainId) && uuid(value.courseId) && uuid(value.id) &&
    (value.kind !== 'course' || value.id === value.courseId) &&
    (value.kind === 'notion' ? uuid(value.sectionId) : value.sectionId === undefined);
}
const scopeKey = (target: StudyTarget) => [target.kind,target.domainId,target.courseId,target.id,target.sectionId??''].join('/');

function isNote(value: unknown, target?: StudyTarget): value is StudyNote {
  return record(value) && keys(value, ['id', 'target', 'mode', 'text', 'revision', 'createdAt', 'updatedAt']) &&
    uuid(value.id) && isTarget(value.target) && (target===undefined||scopeKey(value.target)===scopeKey(target)) &&
    known(availableModes, value.mode) && textField(value.text) && integer(value.revision) &&
    instant(value.createdAt) && instant(value.updatedAt);
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory,{recursive:true,mode:0o700});
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier privé Knowledge (mode 0700, sans lien symbolique).');
}

type Library = {
  courses: Pick<CourseStore, 'get'>; structure: Pick<CourseStructureStore, 'get'>; notions: Pick<NotionStore, 'get'>;
};

export async function makeStudyNoteStore(dataDir: string, library: Library) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir),'study-notes');
  await ensurePrivateDir(dir);

  const snapshotName=(target:StudyTarget)=>createHash('sha256').update(scopeKey(target)).digest('hex')+'.json';
  async function describeTarget(target: StudyTarget) {
    if (!isTarget(target)) throw invalidScope();
    const { domainId,courseId,kind,id } = target;
    try {
      if (kind === 'course') return (await library.courses.get(domainId,courseId)).name;
      if (kind === 'notion') return (await library.notions.get(domainId,courseId,target.sectionId!,id)).name;
      const node=await library.structure.get(domainId,courseId,id);
      if(node.kind!==kind)throw missingScope();
      return node.name;
    } catch (error) {
      if (error instanceof ApiError && error.status===404) throw missingScope();
      throw error;
    }
  }

  async function scope(target:StudyTarget){
    await describeTarget(target);
    return join(dir,snapshotName(target));
  }

  async function read(snapshot: string, target?: StudyTarget, budget?:{bytes:number}): Promise<StudyNote[]> {
    try {
      const file = await open(snapshot,constants.O_RDONLY|constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > snapshotLimit || (stat.mode & 0o077) !== 0 ||
          (process.getuid && stat.uid !== process.getuid())) throw corrupt();
        if(budget){
          if(stat.size>budget.bytes){budget.bytes=0;throw corrupt();}
          budget.bytes-=stat.size;
        }
        const value:unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.notes) ||
          !value.notes.every(note=>isNote(note,target)) ||
          new Set(value.notes.map(note=>note.id)).size !== value.notes.length) throw corrupt();
        return value.notes;
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code==='ENOENT') return [];
      if (error instanceof SyntaxError || (record(error)&&error.code==='ELOOP')) throw corrupt();
      throw error;
    }
  }

  async function persist(snapshot: string, notes: StudyNote[]) {
    const data = JSON.stringify({schemaVersion:1,notes});
    if (Buffer.byteLength(data) > snapshotLimit)
      throw new ApiError(409,'STUDY_NOTE_CAPACITY','Le stockage local des notes pour ce contenu a atteint sa limite.');
    const temp = join(dir,'.notes-'+randomUUID());
    try {
      const file = await open(temp,'wx',0o600);
      try { await file.writeFile(data); await file.sync(); }
      finally { await file.close(); }
      await rename(temp,snapshot);
    } finally { await rm(temp,{force:true}); }
  }

  async function write<T>(target: StudyTarget, mutate: (notes: StudyNote[])=>{ value:T; changed:boolean }): Promise<T> {
    const snapshot = await scope(target);
    const pending = (writes.get(snapshot)??Promise.resolve()).then(async()=>{
      const notes = await read(snapshot,target);
      const { value,changed } = mutate(notes);
      if (changed) await persist(snapshot,notes);
      return value;
    });
    const tail = pending.then(()=>undefined,()=>undefined);
    writes.set(snapshot,tail);
    try { return await pending; }
    finally { if (writes.get(snapshot)===tail) writes.delete(snapshot); }
  }

  return {
    describeTarget,
    async history(limit:number) {
      const window=historyWindow<{id:string;target:StudyTarget;mode:StudyNote['mode'];occurredAt:string}>(limit);
      const budget={bytes:48*1024*1024};
      let scanned=0,partial=false;
      for await(const entry of await opendir(dir)){
        if(!/^[a-f0-9]{64}\.json$/.test(entry.name))continue;
        if(++scanned>300||budget.bytes<=0){partial=true;break;}
        if(!entry.isFile()){partial=true;continue;}
        try{
          const notes=await read(join(dir,entry.name),undefined,budget);
          if(notes.some(note=>snapshotName(note.target)!==entry.name)){partial=true;continue;}
          for(const note of notes)window.add({id:note.id,target:note.target,mode:note.mode,occurredAt:note.createdAt});
        }catch(error){
          if(error instanceof ApiError&&error.code==='STUDY_NOTES_UNREADABLE'){partial=true;continue;}
          throw error;
        }
      }
      return {events:window.values,partial};
    },
    async list(target: StudyTarget) { return await read(await scope(target),target); },
    async create(target: StudyTarget, input: unknown) {
      if (!record(input) || !keys(input,['text','mode']) || !textField(input.text) || !known(availableModes,input.mode))
        throw invalid('Renseigne le mode et un texte de 12 000 caractères maximum.');
      const { text,mode } = input;
      if (!text.trim()) throw invalid('Écris un texte avant de créer une note.');
      return await write(target,notes=>{
        const now = new Date().toISOString();
        const note:StudyNote = {id:randomUUID(),target,mode,text,revision:1,createdAt:now,updatedAt:now};
        notes.unshift(note);
        return {value:note,changed:true};
      });
    },
    async update(target: StudyTarget, id: string, input: unknown) {
      if (!record(input) || !keys(input,['text','expectedRevision']) || !textField(input.text) || !integer(input.expectedRevision))
        throw invalid('Renseigne la révision actuelle et un texte de 12 000 caractères maximum.');
      const { text,expectedRevision } = input;
      return await write(target,notes=>{
        const index = uuid(id) ? notes.findIndex(note=>note.id===id) : -1;
        const note = notes[index];
        if (!note) throw missing();
        if (note.revision!==expectedRevision) throw stale();
        if (note.text===text) return {value:note,changed:false};
        const updated = {...note,text,revision:note.revision+1,updatedAt:new Date().toISOString()};
        notes[index]=updated;
        return {value:updated,changed:true};
      });
    },
  };
}

export type StudyNoteStore = Awaited<ReturnType<typeof makeStudyNoteStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415,'JSON_REQUIRED','Envoie les informations de la note au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > bodyLimit)) throw tooLarge();
  const body = await new Promise<Buffer>((resolve,reject)=>{
    const chunks:Buffer[] = [];
    let size = 0;
    const clean = ()=>{req.off('data',add);req.off('end',finish);req.off('error',abort);req.off('aborted',abort);};
    const add = (chunk:Buffer)=>{
      size += chunk.length;
      if (size > bodyLimit) { req.pause();clean();reject(tooLarge()); }
      else chunks.push(chunk);
    };
    const finish = ()=>{clean();resolve(Buffer.concat(chunks,size));};
    const abort = ()=>{clean();reject(invalid('Le transfert de la note a été interrompu.'));};
    req.on('end',finish);req.on('error',abort);req.on('aborted',abort);req.on('data',add);
  });
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)) as unknown; }
  catch { throw invalid('La note ne contient pas un JSON valide.'); }
}

function reply(res: ServerResponse,status:number,body:unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':buffer.length,'cache-control':'no-store'});
  res.end(buffer);
}

/** Mount after loopback validation. All writes live in the independent
 * personal note store, never in the authored learning material. */
export async function handleStudyNoteRequest(req: IncomingMessage,res: ServerResponse,store: StudyNoteStore): Promise<boolean> {
  const url = req.url ?? '';
  const route = /^\/api\/study-notes(?:\/([a-f0-9-]+))?(?:\?([^#]*))?$/.exec(url);
  if (!route) return false;
  const [,id,rawQuery=''] = route;
  if (id ? req.method!=='PATCH' : req.method!=='GET'&&req.method!=='POST') return false;
  const query = new URLSearchParams(rawQuery);
  const fields = [...query.keys()];
  if (new Set(fields).size!==fields.length) throw invalidScope();
  const target = Object.fromEntries(query.entries());
  if (!isTarget(target)) throw invalidScope();
  if (id) reply(res,200,{note:await store.update(target,id,await json(req))});
  else if (req.method==='POST') reply(res,201,{note:await store.create(target,await json(req))});
  else reply(res,200,{notes:await store.list(target)});
  return true;
}
