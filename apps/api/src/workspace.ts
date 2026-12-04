import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { courseLevels, type CourseLevel } from './courses.ts';
import { ApiError } from './model.ts';

const goals = ['exam', 'work', 'project', 'culture', 'maintenance'] as const;
const formats = ['text', 'audio', 'video', 'exercises'] as const;
const paces = ['flexible', 'gentle', 'regular', 'intensive'] as const;
const languages = ['fr', 'en', 'es', 'de', 'ar', 'pt', 'it'] as const;
const details = ['concise', 'balanced', 'detailed'] as const;
const feedbacks = ['immediate', 'summary', 'on_request'] as const;

type WorkspaceSettings = {
  name: string;
  onboardingCompleted: boolean;
  startingLevel: CourseLevel | null;
  goals: typeof goals[number][];
  formats: typeof formats[number][];
  pace: typeof paces[number];
  language: typeof languages[number];
  detail: typeof details[number];
  feedback: typeof feedbacks[number];
  initialDomainIds: string[];
};
export type Workspace = WorkspaceSettings & { revision: number; createdAt: string | null; updatedAt: string | null };
type Suggestion = { kind: 'create_domain' | 'select_domain' | 'choose_goal' | 'plan_session'; message: string };

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const domainId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && domainId.test(value);
const invalid = (message: string) => new ApiError(400, 'INVALID_WORKSPACE_FIELDS', message);
const stale = () => new ApiError(409, 'STALE_REVISION', 'Cet espace a changé. Recharge les réglages avant de les modifier.');
const oversize = () => new ApiError(413, 'WORKSPACE_BODY_TOO_LARGE', 'Les réglages dépassent la taille maximale.');
const limit = 16 * 1024;
const writes = new Map<string, Promise<void>>();

function initial(): Workspace {
  return {
    name: 'Mon espace', onboardingCompleted: false, startingLevel: null, goals: [], formats: [],
    pace: 'flexible', language: 'fr', detail: 'balanced', feedback: 'immediate', initialDomainIds: [],
    revision: 0, createdAt: null, updatedAt: null,
  };
}

function choice<T extends string>(value: unknown, options: readonly T[], label: string): T {
  const match = options.find(option => option === value);
  if (!match) throw invalid('Choisis une valeur autorisée pour ' + label + '.');
  return match;
}

function choices<T extends string>(value: unknown, options: readonly T[], label: string): T[] {
  if (!Array.isArray(value) || value.length > options.length || new Set(value).size !== value.length)
    throw invalid('Les choix pour ' + label + ' doivent être distincts.');
  return value.map(value => choice(value, options, label));
}

function name(value: unknown) {
  if (typeof value !== 'string') throw invalid('Renseigne un nom pour cet espace.');
  const result = value.normalize('NFC').trim();
  if (!result || result.length > 120 || /[\u0000-\u001f\u007f]/u.test(result))
    throw invalid('Renseigne un nom sur une ligne (120 caractères maximum).');
  return result;
}

function decodeSettings(input: unknown, patch: boolean) {
  if (!record(input)) throw invalid('Les réglages doivent former un objet.');
  const settings: Partial<WorkspaceSettings> = {};
  for (const [k, value] of Object.entries(input)) {
    switch (k) {
      case 'name': settings.name = name(value); break;
      case 'onboardingCompleted':
        if (typeof value !== 'boolean') throw invalid('L’état de démarrage doit être vrai ou faux.');
        settings.onboardingCompleted = value; break;
      case 'startingLevel':
        settings.startingLevel = value === null ? null : choice(value, courseLevels, 'le niveau de départ'); break;
      case 'goals': settings.goals = choices(value, goals, 'les objectifs'); break;
      case 'formats': settings.formats = choices(value, formats, 'les formats'); break;
      case 'pace': settings.pace = choice(value, paces, 'le rythme'); break;
      case 'language': settings.language = choice(value, languages, 'la langue'); break;
      case 'detail': settings.detail = choice(value, details, 'le niveau de détail'); break;
      case 'feedback': settings.feedback = choice(value, feedbacks, 'le retour'); break;
      case 'initialDomainIds':
        if (!Array.isArray(value) || value.length > 20 || !value.every(uuid) || new Set(value).size !== value.length)
          throw invalid('Choisis jusqu’à 20 premiers domaines distincts.');
        settings.initialDomainIds = value; break;
      case 'expectedRevision': if (patch) break; // falls through for persisted fields
      default: throw invalid('Un réglage n’est pas reconnu.');
    }
  }
  if (patch && (!Object.keys(settings).length || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 0))
    throw invalid('Une révision connue et au moins un réglage sont nécessaires.');
  return { settings, expectedRevision: input.expectedRevision };
}

async function ensurePrivateDir(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid()))
    throw new Error('Choisis un dossier réservé aux données Knowledge (répertoire privé, mode 0700, sans lien symbolique).');
}

const actionForGoal: Record<typeof goals[number], string> = {
  exam: 'Prépare un exercice type examen pour identifier les points à retravailler.',
  work: 'Choisis une situation de travail et liste les notions nécessaires pour la traiter.',
  project: 'Découpe ton projet en une première réalisation et identifie la notion à approfondir.',
  culture: 'Pars d’une question qui t’intéresse et collecte une source de référence.',
  maintenance: 'Reprends une notion connue et reformule-la de mémoire avant de relire tes notes.',
};
const formatHint: Record<typeof formats[number], string> = {
  text: ' Commence par quelques notes écrites.',
  audio: ' Essaie de reformuler à voix haute.',
  video: ' Repère un passage vidéo pertinent.',
  exercises: ' Mets ensuite la notion en pratique.',
};

function suggestion(workspace: Workspace, available: Set<string>): Suggestion {
  if (available.size === 0)
    return { kind: 'create_domain', message: 'Crée un premier domaine pour rassembler tes cours et tes sources.' };
  if (!workspace.initialDomainIds.some(id => available.has(id)))
    return { kind: 'select_domain', message: 'Choisis un domaine dans ta bibliothèque pour démarrer.' };
  const goal = workspace.goals[0];
  if (!goal)
    return { kind: 'choose_goal', message: 'Indique ton premier objectif pour orienter la prochaine séance.' };
  const format = workspace.formats[0];
  const pace = workspace.pace === 'gentle' ? ' Garde la séance courte.' :
    workspace.pace === 'intensive' ? ' Prévois deux étapes dans cette séance.' :
      workspace.pace === 'regular' ? ' Prévois un créneau régulier.' : '';
  const levelHint: Record<CourseLevel,string> = {
    beginner: ' Pars d’une notion de base.',
    intermediate: ' Applique les bases à un exemple différent.',
    advanced: ' Essaie un cas concret avec plusieurs contraintes.',
    expert: ' Choisis un cas qui demande d’aller au-delà des bases.',
  };
  const level = workspace.startingLevel ? levelHint[workspace.startingLevel] : '';
  return { kind: 'plan_session', message: actionForGoal[goal] + (format ? formatHint[format] : '') + pace + level };
}

export async function makeWorkspaceStore(dataDir: string, listDomains: () => Promise<readonly { id: string }[]>) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'workspace');
  await ensurePrivateDir(dir);
  const snapshot = join(dir, 'settings.json');
  const currentDomains = async () => new Set((await listDomains()).map(domain => domain.id));

  async function get(): Promise<Workspace> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier de réglages Knowledge doit être privé.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.schemaVersion !== 1 || !record(value.workspace))
          throw new Error('Les réglages Knowledge sont invalides.');
        const {revision, createdAt, updatedAt, ...fields} = value.workspace;
        if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 ||
          typeof createdAt !== 'string' || typeof updatedAt !== 'string')
          throw new Error('Les réglages Knowledge sont invalides.');
        // Decode persisted settings independently of API metadata and fail safely on corrupt data.
        try { return { ...initial(), ...decodeSettings(fields, false).settings, revision, createdAt, updatedAt }; }
        catch { throw new Error('Les réglages Knowledge sont invalides.'); }
      } finally { await file.close(); }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return initial();
      throw error;
    }
  }

  async function save(workspace: Workspace) {
    const temp = join(dir, '.settings-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ schemaVersion: 1, workspace })); await file.sync(); }
      finally { await file.close(); }
      await rename(temp, snapshot);
    } finally { await rm(temp, { force: true }); }
  }

  return {
    async read() {
      const [workspace, available] = await Promise.all([get(), currentDomains()]);
      return { workspace, suggestion: suggestion(workspace, available) };
    },
    async update(input: unknown) {
      const { settings: fields, expectedRevision } = decodeSettings(input, true);
      // The private pilot serves one workspace from one API process.
      const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
        const [current, available] = await Promise.all([get(), currentDomains()]);
        if (current.revision !== expectedRevision) throw stale();
        if (fields.initialDomainIds?.some(id => !available.has(id)))
          throw new ApiError(400, 'UNKNOWN_WORKSPACE_DOMAIN', 'Un des domaines sélectionnés n’est pas dans cette bibliothèque.');
        const differs = (Object.keys(fields) as (keyof WorkspaceSettings)[])
          .some(k => JSON.stringify(fields[k]) !== JSON.stringify(current[k]));
        if (current.revision && !differs) return { workspace: current, suggestion: suggestion(current, available) };
        const now = new Date().toISOString();
        const workspace = { ...current, ...fields, revision: current.revision + 1, createdAt: current.createdAt ?? now, updatedAt: now };
        await save(workspace);
        return { workspace, suggestion: suggestion(workspace, available) };
      });
      const tail = pending.then(() => undefined, () => undefined);
      writes.set(snapshot, tail);
      try { return await pending; }
      finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
    },
  };
}

export type WorkspaceStore = Awaited<ReturnType<typeof makeWorkspaceStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les réglages au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw oversize();
  const body = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => { req.off('data', add); req.off('end', finish); req.off('error', abort); req.off('aborted', abort); };
    const add = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) { req.pause(); clean(); reject(oversize()); }
      else chunks.push(chunk);
    };
    const finish = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const abort = () => { clean(); reject(invalid('Le transfert des réglages a été interrompu.')); };
    req.on('end', finish); req.on('error', abort); req.on('aborted', abort); req.on('data', add);
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown; }
  catch { throw invalid('Les réglages ne sont pas un JSON valide.'); }
}

export async function handleWorkspaceRequest(req: IncomingMessage, res: ServerResponse, store: WorkspaceStore): Promise<boolean> {
  if (req.url !== '/api/workspace' || (req.method !== 'GET' && req.method !== 'PATCH')) return false;
  const data = req.method === 'GET' ? await store.read() : await store.update(await json(req));
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store' });
  res.end(body);
  return true;
}
