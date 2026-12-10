import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from './model.ts';
import {
  analyzeWithS2, maxS2RequestBytes, maxS2ResponseBytes, projectS2Input, S2ProviderNotConfiguredError,
  type S2Citation, type S2ExecutionMode, type S2Input,
} from './s2.ts';
import { sourceIdPattern, type SourceStore } from './storage.ts';
import { bookPartPrepared, bookParts } from './book-study.ts';
import { createHash } from 'node:crypto';

type ResultStatus = 'ready' | 'partial' | 'empty';
export type SourceSummary = {
  status: ResultStatus;
  text: string;
  citations: S2Citation[];
  warnings: string[];
  generatedAt: string;
  executionMode: Exclude<S2ExecutionMode, 'off'>;
  requestedLength?: SummaryLength;
};
export type SummaryLength = {
  unit: 'source_percent' | 'characters' | 'words';
  value: number;
  tolerancePercent: number;
};
export type ConceptCandidate = {
  title: string;
  description?: string;
  citations: S2Citation[];
};
export type ConceptAnalysis = {
  status: ResultStatus;
  candidates: ConceptCandidate[];
  warnings: string[];
  generatedAt: string;
  executionMode: Exclude<S2ExecutionMode, 'off'>;
};
type Cache = {
  schemaVersion: 2;
  fingerprint: string;
  executionMode: Exclude<S2ExecutionMode, 'off'>;
  summary?: SourceSummary;
  concepts?: ConceptAnalysis;
};
type Capability = 'summary' | 'concepts';

const invalidRefs = 'Certaines références S2 ne correspondent pas aux blocs de la préparation S1 et ont été ignorées.';
const partialInput = 'La préparation S1 est partielle ; le résultat S2 peut être incomplet.';
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));
const clean = (value: unknown, maximum: number) => {
  if (typeof value !== 'string' || value.length > maximum || !value.isWellFormed() ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) return undefined;
  const text = value.trim();
  return text || undefined;
};
const providerNotConfigured = () => new ApiError(503, 'S2_PROVIDER_NOT_CONFIGURED', 'S2 n’a pas de clé API pour son fournisseur actif. Ajoute la clé dans le fichier .env de S2 ou choisis un fournisseur configuré. Les derniers résultats sont conservés.');
const failed = () => new ApiError(502, 'S2_ANALYSIS_FAILED', 'S2 est indisponible ou a renvoyé un résultat invalide. La source et les derniers résultats sont conservés.');
const tooLarge = () => new ApiError(413, 'S2_INPUT_TOO_LARGE', 'Le contenu préparé dépasse la taille acceptée par S2.');

function summaryLength(value: unknown): SummaryLength {
  if (!record(value) || Object.keys(value).some(key => !['unit', 'value', 'tolerancePercent'].includes(key)) ||
    typeof value.unit !== 'string' || !['source_percent', 'characters', 'words'].includes(value.unit) ||
    typeof value.value !== 'number' || !Number.isFinite(value.value) || value.value <= 0 ||
    (value.unit === 'source_percent' && value.value > 100) ||
    (value.tolerancePercent !== undefined && (typeof value.tolerancePercent !== 'number' ||
      !Number.isFinite(value.tolerancePercent) || value.tolerancePercent < 0 || value.tolerancePercent > 100))) {
    throw new ApiError(400, 'INVALID_S2_OPTIONS', 'La longueur de résumé demandée est invalide.');
  }
  return {
    unit: value.unit as SummaryLength['unit'], value: value.value,
    tolerancePercent: value.tolerancePercent === undefined ? 10 : value.tolerancePercent,
  };
}

function s2Warnings(payload: Record<string, unknown>, input: S2Input): string[] {
  if (payload.processingLimits === undefined) return [];
  if (!Array.isArray(payload.processingLimits) || payload.processingLimits.length > 100) throw failed();
  const inherited = new Set(input.document.processingLimits.map(limit => limit.code + '\0' + limit.message));
  const warnings = new Set<string>();
  for (const raw of payload.processingLimits) {
    if (!record(raw)) throw failed();
    const code = clean(raw.code, 160);
    const message = clean(raw.message, 2_000);
    if (!code || !message) throw failed();
    if (!inherited.has(code + '\0' + message)) warnings.add('S2 signale : ' + message);
  }
  return [...warnings];
}

function references(value: unknown, input: S2Input): { citations: S2Citation[]; invalid: boolean } {
  if (value === undefined) return { citations: [], invalid: false };
  if (!Array.isArray(value)) throw failed();
  const found = new Map<string, S2Citation>();
  let invalid = false;
  for (const raw of value) {
    const blockId = record(raw) && typeof raw.blockId === 'string' ? raw.blockId : undefined;
    const citation = blockId ? input.citations.get(blockId) : undefined;
    if (!citation) invalid = true;
    else found.set(blockId!, citation);
  }
  return { citations: [...found.values()], invalid };
}

function sourceBlockReferences(value: unknown, input: S2Input) {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string')) throw failed();
  return references(value.map(blockId => ({ blockId })), input);
}

function summaryFrom(payload: unknown, input: S2Input, executionMode: Exclude<S2ExecutionMode, 'off'>, requestedLength?: SummaryLength): SourceSummary {
  if (!record(payload) || payload.documentId !== input.document.documentId) throw failed();
  const reported = s2Warnings(payload, input);
  const value = payload.summary;
  if (value === undefined) return {
    status: 'empty', text: '', citations: [], warnings: [...(input.partial ? [partialInput] : []), ...reported], generatedAt: new Date().toISOString(), executionMode,
    ...(requestedLength ? { requestedLength } : {}),
  };
  if (!record(value)) throw failed();
  const text = clean(value.text, 240_000);
  if (!text && value.text !== '') throw failed();
  const refs = sourceBlockReferences(value.sourceBlockIds, input);
  const warnings = [...(input.partial ? [partialInput] : []), ...(refs.invalid ? [invalidRefs] : []), ...reported];
  return {
    status: !text ? 'empty' : warnings.length ? 'partial' : 'ready',
    text: text ?? '', citations: refs.citations, warnings, generatedAt: new Date().toISOString(), executionMode,
    ...(requestedLength ? { requestedLength } : {}),
  };
}

function conceptsFrom(payload: unknown, input: S2Input, executionMode: Exclude<S2ExecutionMode, 'off'>): ConceptAnalysis {
  if (!record(payload) || payload.documentId !== input.document.documentId ||
    (payload.conceptCandidates !== undefined && !Array.isArray(payload.conceptCandidates))) throw failed();
  const candidates: ConceptCandidate[] = [];
  const warnings = new Set(input.partial ? [partialInput] : []);
  const values = (payload.conceptCandidates ?? []) as unknown[];
  if (values.length > 100) warnings.add('Seules les 100 premières notions candidates retournées par S2 sont affichées.');
  for (const raw of values.slice(0, 100)) {
    if (!record(raw)) throw failed();
    const title = clean(raw.label, 240);
    const description = raw.definition === undefined ? undefined : clean(raw.definition, 4_000);
    const emptyDefinition = typeof raw.definition === 'string' && !raw.definition.trim();
    if (!title || (raw.definition !== undefined && !description && !emptyDefinition)) throw failed();
    const refs = sourceBlockReferences(raw.sourceBlockIds, input);
    if (refs.invalid) warnings.add(invalidRefs);
    candidates.push({ title, ...(description ? { description } : {}), citations: refs.citations });
  }
  return {
    status: !candidates.length ? 'empty' : warnings.size ? 'partial' : 'ready',
    candidates, warnings: [...warnings], generatedAt: new Date().toISOString(), executionMode,
  };
}

function validateSummary(value: unknown, input: S2Input, executionMode: Exclude<S2ExecutionMode, 'off'>): SourceSummary | undefined {
  if (!record(value) || !['ready', 'partial', 'empty'].includes(String(value.status)) ||
    typeof value.text !== 'string' || !Array.isArray(value.citations) || !Array.isArray(value.warnings) ||
    value.warnings.some(item => typeof item !== 'string') || typeof value.generatedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.generatedAt)) || value.executionMode !== executionMode) return undefined;
  const refs = references(value.citations, input);
  if (refs.invalid || (value.status === 'empty') !== !value.text) return undefined;
  let requestedLength: SummaryLength | undefined;
  try { requestedLength = value.requestedLength === undefined ? undefined : summaryLength(value.requestedLength); }
  catch { return undefined; }
  return { status: value.status as ResultStatus, text: value.text, citations: refs.citations, warnings: value.warnings, generatedAt: value.generatedAt, executionMode,
    ...(requestedLength ? { requestedLength } : {}) };
}

function validateConcepts(value: unknown, input: S2Input, executionMode: Exclude<S2ExecutionMode, 'off'>): ConceptAnalysis | undefined {
  if (!record(value) || !['ready', 'partial', 'empty'].includes(String(value.status)) || !Array.isArray(value.candidates) ||
    value.candidates.length > 100 || !Array.isArray(value.warnings) || value.warnings.some(item => typeof item !== 'string') ||
    typeof value.generatedAt !== 'string' || !Number.isFinite(Date.parse(value.generatedAt)) || value.executionMode !== executionMode) return undefined;
  const candidates: ConceptCandidate[] = [];
  for (const raw of value.candidates) {
    if (!record(raw) || typeof raw.title !== 'string' || (raw.description !== undefined && typeof raw.description !== 'string')) return undefined;
    const refs = references(raw.citations, input);
    if (refs.invalid) return undefined;
    candidates.push({ title: raw.title, ...(typeof raw.description === 'string' ? { description: raw.description } : {}), citations: refs.citations });
  }
  if ((value.status === 'empty') !== !candidates.length) return undefined;
  return { status: value.status as ResultStatus, candidates, warnings: value.warnings, generatedAt: value.generatedAt, executionMode };
}

export async function makeSemanticAnalysisStore(dataDir: string, sources: SourceStore, options: { port?: number; timeoutMs?: number; mode?: S2ExecutionMode } = {}) {
  const root = await realpath(dataDir);
  const cacheRoot = join(root, 'semantic-analysis');
  const mode: S2ExecutionMode = options.mode ?? (options.port === undefined ? 'off' : 'mock');
  if (!['mock', 'llm', 'off'].includes(mode)) throw new Error('Mode S2 invalide.');
  for (const dir of [cacheRoot, join(cacheRoot, 'mock'), join(cacheRoot, 'llm')]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const info = await lstat(dir);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid()))
      throw new Error('Choisis un dossier privé pour les résultats S2.');
  }
  if (options.port !== undefined && (!Number.isSafeInteger(options.port) || options.port < 1 || options.port > 65535))
    throw new Error('Port S2 invalide.');
  if (mode !== 'off' && options.port === undefined) throw new Error('Le port S2 est requis en mode ' + mode + '.');
  const enabled = mode !== 'off';
  const executionMode = enabled ? mode : null;
  const jobs = new Set<string>();
  // A book part (E11) has its own cache file next to its source's: `<sourceId>.part-<hash>.json`.
  const cacheKey = (id: string, partId?: string) => partId === undefined ? id :
    id + '.part-' + createHash('sha256').update(partId).digest('hex').slice(0, 24);
  const cachePath = (key: string) => join(cacheRoot, mode, key + '.json');

  async function sourceInput(id: string, partId?: string) {
    if (!sourceIdPattern.test(id)) throw new ApiError(404, 'SOURCE_NOT_FOUND', 'Cette source n’existe pas.');
    const source = await sources.get(id);
    if (partId === undefined) return projectS2Input(source.prepared);
    if (source.kind === 'text' || source.kind === 'image')
      throw new ApiError(400, 'BOOK_DOCUMENT_REQUIRED', 'Le résumé par chapitre concerne les PDF et les documents Word préparés.');
    if (!source.prepared) return null;
    const part = bookPartPrepared(source.prepared, partId);
    if (!part) throw new ApiError(404, 'BOOK_PART_NOT_FOUND', 'Ce chapitre n’existe plus dans la préparation du livre, ou il ne contient pas de texte.');
    return projectS2Input(part.prepared);
  }

  async function load(id: string, input: S2Input | null, partId?: string): Promise<Cache | null> {
    if (!enabled || !input) return null;
    const key = cacheKey(id, partId);
    const paths = [cachePath(key), ...(mode === 'mock' && partId === undefined ? [join(cacheRoot, id + '.json')] : [])];
    for (const path of paths) try {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > maxS2ResponseBytes || (stat.mode & 0o077) !== 0 ||
          (process.getuid && stat.uid !== process.getuid())) return null;
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || value.fingerprint !== input.fingerprint) continue;
        const legacyMock = mode === 'mock' && path !== cachePath(key) && value.schemaVersion === 1;
        if (!legacyMock && (value.schemaVersion !== 2 || value.executionMode !== executionMode)) continue;
        const summaryValue = legacyMock && record(value.summary) ? { ...value.summary, executionMode: 'mock' } : value.summary;
        const conceptsValue = legacyMock && record(value.concepts) ? { ...value.concepts, executionMode: 'mock' } : value.concepts;
        const summary = summaryValue === undefined ? undefined : validateSummary(summaryValue, input, executionMode!);
        const concepts = conceptsValue === undefined ? undefined : validateConcepts(conceptsValue, input, executionMode!);
        if ((value.summary !== undefined && !summary) || (value.concepts !== undefined && !concepts)) return null;
        return { schemaVersion: 2, fingerprint: input.fingerprint, executionMode: executionMode!, ...(summary ? { summary } : {}), ...(concepts ? { concepts } : {}) };
      } finally {
        await file.close();
      }
    } catch {
      continue;
    }
    return null;
  }

  async function save(key: string, cache: Cache) {
    const body = JSON.stringify(cache);
    if (Buffer.byteLength(body) > maxS2ResponseBytes) throw failed();
    const temp = join(cacheRoot, mode, '.analysis-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try { await file.writeFile(body); await file.sync(); } finally { await file.close(); }
      await rename(temp, cachePath(key));
    } finally {
      await rm(temp, { force: true });
    }
  }

  function request(input: S2Input, capability: Capability, requestedLength?: SummaryLength) {
    const body = JSON.stringify({
      document: input.document,
      options: {
        outputs: [capability === 'summary' ? 'summary' : 'conceptCandidates'],
        ...(capability === 'summary' && requestedLength ? { summary: { length: requestedLength } } : {}),
      },
    });
    if (Buffer.byteLength(body) > maxS2RequestBytes) throw tooLarge();
    return body;
  }

  async function state(id: string, capability: Capability, partId?: string) {
    // Reading a book part that holds no text (or no longer exists) is a state to show, not an error.
    let missingPart = false;
    const input = await sourceInput(id, partId).catch(error => {
      if (partId !== undefined && error instanceof ApiError && error.code === 'BOOK_PART_NOT_FOUND') { missingPart = true; return null; }
      throw error;
    });
    let reason: 'disabled' | 'not_prepared' | 'too_large' | 'part_empty' | null = !enabled ? 'disabled' : missingPart ? 'part_empty' : !input ? 'not_prepared' : null;
    if (enabled && input) {
      try { request(input, capability); } catch (error) {
        if (error instanceof ApiError && error.code === 'S2_INPUT_TOO_LARGE') reason = 'too_large'; else throw error;
      }
    }
    const cache = await load(id, input, partId);
    return capability === 'summary'
      ? { enabled, mode, simulated: mode === 'mock', canGenerate: reason === null, reason, summary: cache?.summary ?? null }
      : { enabled, mode, simulated: mode === 'mock', canGenerate: reason === null, reason, analysis: cache?.concepts ?? null };
  }

  /**
   * E11-US11: the cached notions of every listed part of a book, reading the source once. Never calls S2. A part
   * without text, or without a cached detection for its current text, has `analysis: null`.
   */
  async function readAllPartConcepts(id: string) {
    if (!sourceIdPattern.test(id)) throw new ApiError(404, 'SOURCE_NOT_FOUND', 'Cette source n’existe pas.');
    const source = await sources.get(id);
    if (source.kind === 'text' || source.kind === 'image')
      throw new ApiError(400, 'BOOK_DOCUMENT_REQUIRED', 'Le parcours livre concerne les PDF et les documents Word préparés.');
    const reason: 'disabled' | 'not_prepared' | null = !enabled ? 'disabled' : !source.prepared ? 'not_prepared' : null;
    const parts = [];
    for (const part of source.prepared ? bookParts(source.prepared).parts : []) {
      const prepared = bookPartPrepared(source.prepared, part.id);
      const cache = prepared ? await load(id, projectS2Input(prepared.prepared), part.id) : null;
      parts.push({ partId: part.id, title: part.title, analysis: cache?.concepts ?? null });
    }
    return { reason, parts };
  }

  async function generate(id: string, capability: Capability, body: unknown, partId?: string) {
    if (!record(body)) throw new ApiError(400, 'INVALID_S2_OPTIONS', 'Les options S2 sont invalides.');
    if (!enabled) throw new ApiError(503, 'S2_DISABLED', 'L’analyse S2 est désactivée sur ce pilote.');
    const keys = Object.keys(body);
    const allowed = capability === 'summary' ? ['authorizePreparedTextTransmission', 'summaryLength'] : ['authorizePreparedTextTransmission'];
    if (keys.some(key => !allowed.includes(key)) || (capability !== 'summary' && body.summaryLength !== undefined))
      throw new ApiError(400, 'INVALID_S2_OPTIONS', 'Les options S2 sont invalides.');
    if (mode === 'llm') {
      if (body.authorizePreparedTextTransmission !== true)
        throw new ApiError(400, 'S2_TRANSMISSION_NOT_AUTHORIZED', 'Autorise explicitement l’envoi du texte préparé au fournisseur configuré dans S2.');
    } else if (body.authorizePreparedTextTransmission !== undefined) {
      throw new ApiError(400, 'INVALID_S2_OPTIONS', 'Le mode S2 est configuré exclusivement par le serveur.');
    }
    const requestedLength = capability === 'summary' && body.summaryLength !== undefined ? summaryLength(body.summaryLength) : undefined;
    const key = cacheKey(id, partId);
    if (jobs.has(key)) throw new ApiError(409, 'S2_IN_PROGRESS', 'Une analyse S2 de cette source est déjà en cours.');
    if (jobs.size >= 2) throw new ApiError(503, 'S2_BUSY', 'Deux analyses S2 sont déjà en cours. Tu peux réessayer.');
    jobs.add(key);
    try {
      const input = await sourceInput(id, partId);
      if (!input) throw new ApiError(409, 'S2_NOT_READY', 'Prépare d’abord une source avec des blocs de texte exploitables.');
      const signal = AbortSignal.timeout(options.timeoutMs ?? 60_000);
      const requestBody = request(input, capability, requestedLength);
      let payload: unknown;
      try { payload = await analyzeWithS2(options.port!, executionMode!, requestBody, signal); }
      catch (error) {
        if (signal.aborted) throw new ApiError(504, 'S2_TIMEOUT', 'S2 n’a pas répondu à temps. Les derniers résultats sont conservés.');
        if (error instanceof S2ProviderNotConfiguredError) throw providerNotConfigured();
        throw failed();
      }
      const result = capability === 'summary' ? summaryFrom(payload, input, executionMode!, requestedLength) : conceptsFrom(payload, input, executionMode!);
      const latest = await sourceInput(id, partId).catch(error => {
        if (error instanceof ApiError && error.code === 'BOOK_PART_NOT_FOUND') return null;
        throw error;
      });
      if (latest?.fingerprint !== input.fingerprint)
        throw new ApiError(409, 'S2_PREPARATION_CHANGED', 'La préparation S1 a changé. Relance l’analyse sur la nouvelle version.');
      const previous = await load(id, input, partId);
      const cache: Cache = {
        schemaVersion: 2, fingerprint: input.fingerprint, executionMode: executionMode!,
        ...(previous?.summary ? { summary: previous.summary } : {}),
        ...(previous?.concepts ? { concepts: previous.concepts } : {}),
        ...(capability === 'summary' ? { summary: result as SourceSummary } : { concepts: result as ConceptAnalysis }),
      };
      await save(key, cache);
      return await state(id, capability, partId);
    } finally {
      jobs.delete(key);
    }
  }

  return {
    readSummary: (id: string) => state(id, 'summary'),
    generateSummary: (id: string, body: unknown) => generate(id, 'summary', body),
    readConcepts: (id: string) => state(id, 'concepts'),
    generateConcepts: (id: string, body: unknown) => generate(id, 'concepts', body),
    /** E11-US04 and E11-US06: the same analyses limited to one part (chapter) of a book. */
    readPartSummary: (id: string, partId: string) => state(id, 'summary', partId),
    generatePartSummary: (id: string, partId: string, body: unknown) => generate(id, 'summary', body, partId),
    readPartConcepts: (id: string, partId: string) => state(id, 'concepts', partId),
    readAllPartConcepts,
    generatePartConcepts: (id: string, partId: string, body: unknown) => generate(id, 'concepts', body, partId),
  };
}

export type SemanticAnalysisStore = Awaited<ReturnType<typeof makeSemanticAnalysisStore>>;
