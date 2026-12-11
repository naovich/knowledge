import {describePlanTagSuggestions} from './s3-plan-tag-preview.ts';
import type {makeTagStore} from './tags.ts';
import type {NotionRef,NotionLinkStore} from './notion-links.ts';
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { NotionStore } from './notions.ts';
import { makeS3NotionPreviewReceipts, type S3NotionSuggestion } from './s3-notion-preview-receipts.ts';

import type { CourseStore } from './courses.ts';
import type { makeCourseStructureStore } from './course-structure.ts';
import type { makeModelPreviewReports } from './model-preview-reports.ts';
import { ApiError, sourceDisplayName } from './model.ts';
import {
  buildS3CourseAdoptionCandidate,
  s3StructurePreview,
  S3CourseAdoptionPlanError,
  type S3CourseAdoptionPlanErrorCode,
  type S3CourseAdoptionCandidate,
} from './s3-course-adoption-plan.ts';
import {
  makeS3CourseProposalRegistry,
  S3CourseProposalRegistryError,
  type RegisteredS3CourseProposal,
  type S3CourseProposalRegistry,
  type S3CourseProposalRegistryErrorCode,
} from './s3-course-proposal-registry.ts';
import type { SemanticAnalysisStore } from './semantic-analysis.ts';
import {
  makeAuthorizedLoopbackS3ModelTransport,
  makeLoopbackS3LearningPlanTransport,
  makeLoopbackS3TopicModelTransport,
  makeS3LearningPlanBridge,
  makeS3ModelLearningPlanBridge,
  makeS3TopicLearningPlanBridge,
  S3LearningPlanBridgeError,
  S3TopicLearningPlanBridgeError,
  type PersistedPreparedSourceSnapshot,
  type ValidatedS2MockArtifacts,
} from './s3-learning-plan-bridge.ts';
import type { SourceStore } from './storage.ts';

const route = /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/plan-proposals\/s3-mock$/u;
const modelRoute = /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/plan-proposals\/s3-model$/u;
const reportRoute = /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/plan-proposals\/s3-model\/report$/u;
const applyRoute = /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/plan-proposals\/s3-(mock|model)\/apply$/u;
const topicRoute = /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/plan-proposals\/s3-(mock|model)\/topic$/u;
const adoptNotionRoute = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/sections\/([a-f0-9-]{36})\/notions\/from-s3-model$/u;
const adoptLinkRoute = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/plan-proposals\/s3-model\/notion-links$/u;
const adoptTagRoute = /^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})\/plan-proposals\/s3-model\/notion-tags$/u;
const bodyLimit = 8 * 1024;
type CourseStructureStore = Awaited<ReturnType<typeof makeCourseStructureStore>>;

type Dependencies = {
  courses: CourseStore;
  sources: SourceStore;
  semanticAnalysis: SemanticAnalysisStore;
  courseStructure: CourseStructureStore;
  proposals?: S3CourseProposalRegistry;
  port?: number;
  timeoutMs?: number;
  /** Real model generation only: S3 gives the model up to 165 s, so the API waits longer. */
  modelTimeoutMs?: number;
  modelPreviewEnabled?: boolean;
  /** Real outline from a topic alone (KNOWLEDGE_S3_TOPIC_MODEL on the API and on S3). */
  topicModelEnabled?: boolean;
  notions: NotionStore;
  notionLinks: NotionLinkStore;
  tagStore:()=>Awaited<ReturnType<typeof makeTagStore>>;
  modelPreviewReports?: Awaited<ReturnType<typeof makeModelPreviewReports>>;
};

function send(res: ServerResponse, status: number, body: unknown) {
  const buffer = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': buffer.length,
    'cache-control': 'no-store',
  });
  res.end(buffer);
}

async function json(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type'] ?? ''))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie uniquement la sélection S3 au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > bodyLimit))
    throw new ApiError(413, 'S3_SELECTION_TOO_LARGE', 'La sélection S3 dépasse la taille maximale.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimit) throw new ApiError(413, 'S3_SELECTION_TOO_LARGE', 'La sélection S3 dépasse la taille maximale.');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown; }
  catch { throw new ApiError(400, 'INVALID_S3_SELECTION', 'La sélection S3 n’est pas un JSON valide.'); }
}

function bridgeApiError(error: S3LearningPlanBridgeError, model = false): ApiError {
  const errors: Record<S3LearningPlanBridgeError['code'], [number, string, string]> = {
    INVALID_SELECTION: [400, 'INVALID_S3_SELECTION', 'Choisis de une à seize sources distinctes et un niveau cible valide, sans ajouter de contenu.'],
    INVALID_PERSISTED_SOURCE: [422, 'S3_SOURCE_INCOMPATIBLE', 'Une préparation S1 sélectionnée ne fournit plus des blocs et offsets vérifiables. Relance sa préparation.'],
    INVALID_MOCK_ARTIFACT: [422, 'S3_MOCK_ARTIFACT_INVALID', 'Un résultat S2 simulé local n’est plus compatible avec la préparation S1 courante.'],
    SOURCE_UNAVAILABLE: [409, 'S3_SOURCE_UNAVAILABLE', 'Une source sélectionnée n’est plus disponible ou prête. Recharge la liste puis réessaie.'],
    SOURCE_CHANGED: [409, 'S3_SOURCE_CHANGED', 'Une source sélectionnée a changé pendant la préparation. Rien n’a été remplacé ; relance la proposition.'],
    S3_TIMEOUT: [504, 'S3_TIMEOUT', 'Le service S3 mock local n’a pas répondu à temps. La prévisualisation actuelle est conservée.'],
    S3_UNAVAILABLE: [503, 'S3_UNAVAILABLE', 'Le service S3 mock local est indisponible. La prévisualisation déterministe reste disponible.'],
    S3_INVALID_RESPONSE: [502, 'S3_INVALID_RESPONSE', 'Le service S3 mock local a renvoyé une proposition invalide. Aucun résultat n’a été publié.'],
  };
  const [status, code, message] = errors[error.code];
  return new ApiError(status, code, model ? message.replace('S3 mock local', 'S3 en mode modèle') : message);
}

const mockDisclosure = 'S3 mock — pas une IA' as const;

const modelDisclosure = 'Aperçu produit en mode modèle S3, sans intégration automatique.' as const;

const topicModelDisclosure = 'Plan proposé par l’IA, sans source — à vérifier' as const;
/** S3 gives the model 60 s for an outline from a topic; the API waits a little longer. */
const topicModelTimeoutMs = 70_000;

function readModelSelection(raw:unknown) {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))
    throw new ApiError(400,'INVALID_S3_SELECTION','La sélection S3 doit être un objet.');
  const fields=raw as Record<string,unknown>;
  if(!Object.hasOwn(fields,'authorizeSourceText')||fields.authorizeSourceText!==true)
    throw new ApiError(403,'S3_SOURCE_TEXT_AUTHORIZATION_REQUIRED','Autorise explicitement l’envoi du texte préparé des sources sélectionnées à S3.');
  if(Object.keys(fields).some(key=>!['sourceIds','targetLevel','authorizeSourceText'].includes(key)))
    throw new ApiError(400,'INVALID_S3_SELECTION','La demande accepte seulement les sources, le niveau et l’autorisation explicite.');
  return {sourceIds:fields.sourceIds,targetLevel:fields.targetLevel};
}

async function s3TopicModelReady(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/learning/topic-model`, { redirect: 'error', signal: AbortSignal.timeout(2_000) });
    if (!response.ok) { await response.body?.cancel(); return false; }
    const body = await response.json() as unknown;
    return typeof body === 'object' && body !== null && (body as { enabled?: unknown }).enabled === true;
  } catch { return false; }
}

function topicBridgeApiError(error: S3TopicLearningPlanBridgeError, model = false): ApiError {
  const errors: Record<S3TopicLearningPlanBridgeError['code'], [number, string, string]> = {
    INVALID_TOPIC_REQUEST: [400, 'INVALID_S3_TOPIC_REQUEST', 'Indique un sujet (3 à 200 caractères), un objectif (10 à 1000 caractères) et un niveau cible, sans source ni contenu.'],
    S3_TIMEOUT: [504, 'S3_TIMEOUT', 'Le service S3 mock local n’a pas répondu à temps. Aucun aperçu n’a été créé.'],
    S3_UNAVAILABLE: [503, 'S3_UNAVAILABLE', 'Le service S3 mock local est indisponible. Aucun aperçu n’a été créé.'],
    S3_INVALID_RESPONSE: [502, 'S3_INVALID_RESPONSE', 'Le service S3 mock local a renvoyé une proposition invalide. Aucun aperçu n’a été créé.'],
  };
  const [status, code, message] = errors[error.code];
  return new ApiError(status, code, model ? message.replace('Le service S3 mock local', 'L’IA').replace('a renvoyé une proposition invalide', 'n’a pas produit de plan valide') : message);
}

type S3GeneratedPlan =
  | Awaited<ReturnType<ReturnType<typeof makeS3LearningPlanBridge>['generate']>>
  | Awaited<ReturnType<ReturnType<typeof makeS3ModelLearningPlanBridge>['generate']>>;
type PreparedSnapshot = Awaited<ReturnType<SourceStore['preparedSnapshot']>>;
type CourseRecord = Awaited<ReturnType<CourseStore['get']>>;

type AdoptionStatus =
  | Readonly<{
      eligible: true;
      status: 'eligible';
      proposalId: string;
      expiresAt: string;
      disclosure: (typeof s3StructurePreview)[keyof typeof s3StructurePreview]['disclosure'];
      counts?: Readonly<{modules:number;chapters:number;sections:number}>;
      outline?: readonly Readonly<{name:string;moduleId:string;chapters:readonly Readonly<{
        name:string;blockId:string;origin:'source'|'generated';sections:readonly string[];
      }>[]}>[];
    }>
  | Readonly<{
      eligible: false;
      status: 'unusable';
      reasonCode: 'ADOPTION_PLAN_UNUSABLE';
      reason: string;
      disclosure: (typeof s3StructurePreview)[keyof typeof s3StructurePreview]['disclosure'];
    }>;

function registryApiError(error: S3CourseProposalRegistryError): ApiError {
  const errors: Record<S3CourseProposalRegistryErrorCode, [number, string, string]> = {
    INVALID_PROPOSAL_ID: [400, 'INVALID_S3_PROPOSAL_ID', 'L’identifiant de proposition S3 mock est invalide.'],
    INVALID_SCOPE: [400, 'INVALID_S3_PROPOSAL_SCOPE', 'Le contexte du cours est invalide pour cette proposition S3 mock.'],
    INVALID_REVISION: [409, 'S3_PROPOSAL_REVISION_MISMATCH', 'Le cours ou sa structure a changé depuis la prévisualisation. Recharge une nouvelle prévisualisation avant d’appliquer.'],
    INVALID_CANDIDATE: [409, 'S3_PROPOSAL_UNUSABLE', 'Cette proposition S3 mock ne peut pas être appliquée. Recharge une nouvelle prévisualisation.'],
    INVALID_REGISTRY_CONFIG: [500, 'S3_PROPOSAL_REGISTRY_ERROR', 'Le registre local de propositions S3 mock est indisponible.'],
    PROPOSAL_NOT_FOUND: [409, 'S3_PROPOSAL_STALE', 'Cette proposition S3 mock n’est plus disponible. Recharge une nouvelle prévisualisation avant d’appliquer.'],
    PROPOSAL_EXPIRED: [409, 'S3_PROPOSAL_EXPIRED', 'Cette proposition S3 mock a expiré. Recharge une nouvelle prévisualisation avant d’appliquer.'],
    PROPOSAL_SCOPE_MISMATCH: [409, 'S3_PROPOSAL_STALE', 'Cette proposition S3 mock n’est plus disponible pour ce cours. Recharge une nouvelle prévisualisation avant d’appliquer.'],
    PROPOSAL_REVISION_MISMATCH: [409, 'S3_PROPOSAL_REVISION_MISMATCH', 'Le cours ou sa structure a changé depuis la prévisualisation. Recharge une nouvelle prévisualisation avant d’appliquer.'],
  };
  const [status, code, message] = errors[error.code];
  return new ApiError(status, code, message);
}

/** E16-US04: the learner reviews the whole plan on one screen. The selection keeps, orders and renames items of the
 * registered plan only: modules by planModuleId, chapters by planBlockId, sections by their position in the chapter
 * (a chapter without a sections list keeps all its sections). */
export type S3ApplySelection = ReadonlyArray<Readonly<{ moduleId: string; name?: string; chapters: ReadonlyArray<Readonly<{
  blockId: string; name?: string; sections?: ReadonlyArray<Readonly<{ index: number; name?: string }>>;
}>> }>>;
type ApplyPayload = { proposalId: string; confirm: true; omitUnsourcedChapters: boolean; selection?: S3ApplySelection };
const selectionError = () => new ApiError(400, 'INVALID_S3_APPLY_REQUEST', 'La sélection du plan est invalide.');
function selectionName(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw selectionError();
  const name = value.normalize('NFC').trim();
  if (!name || name.length > 160 || /[\u0000-\u001f\u007f]/u.test(name)) throw selectionError();
  return name;
}
const exactKeys = (value: unknown, required: string[], optional: string[]) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return required.every(key => keys.includes(key)) && keys.every(key => required.includes(key) || optional.includes(key));
};
function readSelection(value: unknown): S3ApplySelection {
  if (!Array.isArray(value) || !value.length || value.length > 64) throw selectionError();
  return value.map(module => {
    if (!exactKeys(module, ['moduleId', 'chapters'], ['name'])) throw selectionError();
    const raw = module as Record<string, unknown>;
    if (typeof raw.moduleId !== 'string' || !raw.moduleId || raw.moduleId.length > 256 || !Array.isArray(raw.chapters) || raw.chapters.length > 256)
      throw selectionError();
    return { moduleId: raw.moduleId, name: selectionName(raw.name), chapters: raw.chapters.map(chapter => {
      if (!exactKeys(chapter, ['blockId'], ['name', 'sections'])) throw selectionError();
      const rawChapter = chapter as Record<string, unknown>;
      if (typeof rawChapter.blockId !== 'string' || !rawChapter.blockId || rawChapter.blockId.length > 256 ||
        (rawChapter.sections !== undefined && (!Array.isArray(rawChapter.sections) || rawChapter.sections.length > 256))) throw selectionError();
      if (rawChapter.sections === undefined) return { blockId: rawChapter.blockId, name: selectionName(rawChapter.name) };
      return { blockId: rawChapter.blockId, name: selectionName(rawChapter.name), sections: (rawChapter.sections as unknown[]).map(section => {
        if (!exactKeys(section, ['index'], ['name'])) throw selectionError();
        const rawSection = section as Record<string, unknown>;
        if (!Number.isSafeInteger(rawSection.index) || (rawSection.index as number) < 0) throw selectionError();
        return { index: rawSection.index as number, name: selectionName(rawSection.name) };
      }) };
    }) };
  });
}
function readApplyPayload(body: unknown, isModel:boolean): ApplyPayload {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new ApiError(400, 'INVALID_S3_APPLY_REQUEST', 'Envoie uniquement proposalId et confirm: true au format JSON.');
  const keys = Object.keys(body);
  const record = body as Record<string, unknown>;
  const omitUnsourcedChapters=isModel&&Object.hasOwn(record,'omitUnsourcedChapters')&&record.omitUnsourcedChapters===true;
  const hasSelection=Object.hasOwn(record,'selection');
  if (
    keys.length !== 2+(omitUnsourcedChapters?1:0)+(hasSelection?1:0) ||
    !Object.hasOwn(record, 'proposalId') ||
    !Object.hasOwn(record, 'confirm') ||
    typeof record.proposalId !== 'string' ||
    !record.proposalId ||
    record.proposalId.trim() !== record.proposalId ||
    record.proposalId.length > 256 ||
    record.confirm !== true
  ) {
    throw new ApiError(400, 'INVALID_S3_APPLY_REQUEST', 'Envoie uniquement proposalId et confirm: true sans révision ni contenu.');
  }
  return { proposalId: record.proposalId, confirm: true, omitUnsourcedChapters, ...(hasSelection ? { selection: readSelection(record.selection) } : {}) };
}

/** Keeps, orders and renames items of the registered candidate. Never adds an item nor changes a citation. */
export function selectS3Candidate(candidate: S3CourseAdoptionCandidate, selection: S3ApplySelection): S3CourseAdoptionCandidate {
  const seenModules = new Set<string>();
  const modules = selection.map(choice => {
    const module = candidate.modules.find(entry => entry.origin.planModuleId === choice.moduleId);
    if (!module || seenModules.has(choice.moduleId)) throw selectionError();
    seenModules.add(choice.moduleId);
    const seenChapters = new Set<string>();
    const chapters = choice.chapters.map(chapterChoice => {
      const chapter = module.chapters.find(entry => entry.origin.planBlockId === chapterChoice.blockId);
      if (!chapter || seenChapters.has(chapterChoice.blockId)) throw selectionError();
      seenChapters.add(chapterChoice.blockId);
      const seenSections = new Set<number>();
      const sections = chapterChoice.sections === undefined ? chapter.sections : chapterChoice.sections.map(sectionChoice => {
        const section = chapter.sections[sectionChoice.index];
        if (!section || seenSections.has(sectionChoice.index)) throw selectionError();
        seenSections.add(sectionChoice.index);
        return sectionChoice.name ? { ...section, name: sectionChoice.name } : section;
      });
      return { ...chapter, ...(chapterChoice.name ? { name: chapterChoice.name } : {}), sections };
    });
    if (!chapters.length) throw selectionError();
    return { ...module, ...(choice.name ? { name: choice.name } : {}), chapters };
  });
  // The structure store checks that the cited sources are exactly those the kept items cite.
  const cited = new Set(modules.flatMap(module => module.chapters.flatMap(chapter => [
    ...chapter.origin.provenance.refs, ...chapter.sections.flatMap(section => section.origin.provenance.refs),
  ].map(ref => ref.sourceId))));
  return { ...candidate, modules, citedSourceIds: candidate.citedSourceIds.filter(sourceId => cited.has(sourceId)) };
}

function unusableAdoptionReason(code: S3CourseAdoptionPlanErrorCode): string {
  switch (code) {
    case 'INVALID_COURSE_CONTEXT':
      return 'Le contexte ou le niveau du cours ne permet pas d’adopter cette prévisualisation S3 mock dans la structure.';
    case 'STORE_LIMIT_EXCEEDED':
      return 'Cette prévisualisation S3 mock dépasse les limites adoptables de la structure du cours, mais elle reste consultable.';
    case 'INVALID_RESOLVED_SOURCE':
    case 'MISSING_SOURCE_VERSION':
    case 'SOURCE_VERSION_MISMATCH':
    case 'MISSING_SOURCE_BLOCK':
      return 'Les références de sources de cette prévisualisation S3 mock ne permettent pas son adoption directe ; elle reste consultable.';
  }
}

function registerAdoptionProposal(input: {
  proposals: S3CourseProposalRegistry;
  domainId: string;
  course: CourseRecord;
  structureRevision: number;
  generated: S3GeneratedPlan;
  snapshots: Map<string, PreparedSnapshot>;
}): AdoptionStatus {
  const mode=input.generated.executionMode;
  const disclosure=s3StructurePreview[mode].disclosure;
  const trustedSources = [...input.snapshots.entries()].map(([sourceId, snapshot]) => ({
    sourceId,
    sourceName: sourceDisplayName(snapshot.source),
    preparedVersion: snapshot.preparedVersion,
    blocks: (snapshot.prepared.blocks ?? []).map(block => ({
      blockId: block.blockId,
      text: block.text,
      ...(block.kind === undefined ? {} : { kind: block.kind }),
      ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }),
    })),
  }));

  try {
    const candidate = buildS3CourseAdoptionCandidate(input.generated.result, {
      course: {
        id: input.course.id,
        revision: input.course.revision,
        level: input.course.level as Parameters<typeof buildS3CourseAdoptionCandidate>[1]['course']['level'],
      },
      structureRevision: input.structureRevision,
      corpusSourceIds: input.generated.sourceVersions.map(source => source.sourceId),
      sourceVersions: input.generated.sourceVersions,
      trustedSources,
    },mode);
    if (!candidate.modules.length) {
      return {
        eligible: false,
        status: 'unusable',
        reasonCode: 'ADOPTION_PLAN_UNUSABLE',
        reason: 'Cette prévisualisation S3 ne contient aucun module adoptable, mais elle reste consultable.',
        disclosure,
      };
    }
    const registered = input.proposals.register({
      domainId: input.domainId,
      courseId: input.course.id,
      courseRevision: input.course.revision,
      structureRevision: input.structureRevision,
      candidate,
    });
    return {
      eligible: true,
      status: 'eligible',
      proposalId: registered.proposalId,
      expiresAt: new Date(registered.expiresAt).toISOString(),
      disclosure,
      ...(mode==='model'?{counts:{modules:candidate.modules.length,
        chapters:candidate.modules.reduce((n,module)=>n+module.chapters.length,0),
        sections:candidate.modules.reduce((n,module)=>n+module.chapters.reduce((sum,chapter)=>sum+chapter.sections.length,0),0)},
        outline:candidate.modules.map(module=>({name:module.name,moduleId:module.origin.planModuleId,chapters:module.chapters.map(chapter=>({
          name:chapter.name,blockId:chapter.origin.planBlockId,origin:chapter.origin.provenance.kind,sections:chapter.sections.map(section=>section.name),
        }))}))}:{}),
    };
  } catch (error) {
    if (error instanceof S3CourseAdoptionPlanError) {
      return {
        eligible: false,
        status: 'unusable',
        reasonCode: 'ADOPTION_PLAN_UNUSABLE',
        reason: unusableAdoptionReason(error.code),
        disclosure,
      };
    }
    if (error instanceof S3CourseProposalRegistryError) {
      return {
        eligible: false,
        status: 'unusable',
        reasonCode: 'ADOPTION_PLAN_UNUSABLE',
        reason: 'Cette prévisualisation S3 reste consultable, mais elle n’a pas pu être enregistrée pour adoption.',
        disclosure,
      };
    }
    throw error;
  }
}

function notionIdentity(proposed:S3NotionSuggestion){
  const refs=[...proposed.refs].sort((a,b)=>(a.sourceId+':'+a.blockId).localeCompare(b.sourceId+':'+b.blockId));
  const adoptionKey=createHash('sha256').update(JSON.stringify([proposed.label.normalize('NFC').trim(),
    proposed.definition?.normalize('NFC').trim()??'',refs])).digest('hex');
  return {refs,adoptionKey};
}

export function makeS3CoursePlanHandler(dependencies: Dependencies) {
  const proposals = dependencies.port === undefined ? null : (dependencies.proposals ?? makeS3CourseProposalRegistry());
  const transport = dependencies.port === undefined ? null : makeLoopbackS3LearningPlanTransport({ port: dependencies.port });
  const topicBridge = transport === null ? null : makeS3TopicLearningPlanBridge({
    timeoutMs: dependencies.timeoutMs ?? 30_000,
    transport,
  });
  const topicModelBridge = dependencies.topicModelEnabled === true && dependencies.port !== undefined
    ? makeS3TopicLearningPlanBridge({ timeoutMs: topicModelTimeoutMs, transport: makeLoopbackS3TopicModelTransport({ port: dependencies.port }) }, 'model')
    : null;
  const sharedBridgeDependencies={
    timeoutMs: dependencies.timeoutMs ?? 30_000,
    async loadSource(sourceId:string): Promise<PersistedPreparedSourceSnapshot | null> {
      try {
        const snapshot = await dependencies.sources.preparedSnapshot(sourceId);
        if (snapshot.source.status !== 'ready') return null;
        return {
          sourceId,
          preparedVersion: snapshot.preparedVersion,
          fullText: snapshot.prepared.fullText ?? '',
          blocks: (snapshot.prepared.blocks ?? []).map(block => ({
            blockId: block.blockId,
            text: block.text,
            fullTextRange: block.fullTextRange!,
          })),
        };
      } catch (error) {
        if (error instanceof ApiError && ['SOURCE_NOT_FOUND', 'SOURCE_UNREADABLE'].includes(error.code)) return null;
        throw error;
      }
    },
    async loadMockSemantic(sourceId:string, preparedVersion:string): Promise<ValidatedS2MockArtifacts | null> {
      const before = await dependencies.sources.preparedSnapshot(sourceId);
      if (before.preparedVersion !== preparedVersion) return null;
      const [summary, concepts] = await Promise.all([
        dependencies.semanticAnalysis.readSummary(sourceId),
        dependencies.semanticAnalysis.readConcepts(sourceId),
      ]);
      const after = await dependencies.sources.preparedSnapshot(sourceId);
      if (after.preparedVersion !== preparedVersion || summary.mode !== 'mock' || concepts.mode !== 'mock') return null;
      const summaryValue = summary.summary?.executionMode === 'mock' && summary.summary.status !== 'empty' && summary.summary.text.trim()
        ? { text: summary.summary.text, sourceBlockIds: summary.summary.citations.map(citation => citation.blockId) }
        : undefined;
      const conceptCandidates = concepts.analysis?.executionMode === 'mock' && concepts.analysis.status !== 'empty'
        ? concepts.analysis.candidates.map(candidate => ({
          label: candidate.title,
          ...(candidate.description ? { definition: candidate.description } : {}),
          sourceBlockIds: candidate.citations.map(citation => citation.blockId),
        }))
        : undefined;
      if (!summaryValue && !conceptCandidates?.length) return null;
      return {
        validated: true,
        executionMode: 'mock',
        sourceId,
        preparedVersion,
        ...(summaryValue ? { summary: summaryValue } : {}),
        ...(conceptCandidates?.length ? { conceptCandidates } : {}),
      };
    },
  };
  const bridge = transport===null ? null : makeS3LearningPlanBridge({...sharedBridgeDependencies,transport});
  const modelBridge = dependencies.modelPreviewEnabled===true&&dependencies.port!==undefined ?
    makeS3ModelLearningPlanBridge({...sharedBridgeDependencies,timeoutMs:dependencies.modelTimeoutMs??175_000,
      transport:makeAuthorizedLoopbackS3ModelTransport({port:dependencies.port})}) : null;

  const modelProposals=modelBridge?makeS3CourseProposalRegistry():null;
  const notionReceipts=makeS3NotionPreviewReceipts();
  const adoptingCourses=new Set<string>();
  const changedNotion=()=>new ApiError(409,'S3_PLAN_NOTION_CHANGED','L’aperçu, le cours ou un passage a changé. Vérifie la proposition avant de réessayer.');
  async function currentScope(domainId:string,courseId:string){
    const course=await dependencies.courses.get(domainId,courseId);
    const structure=await dependencies.courseStructure.snapshot(domainId,courseId);
    return {scope:{domainId,courseId,courseRevision:course.revision,structureRevision:structure.structureRevision},structure};
  }
  async function verifyCitedPassages(refs:ReturnType<typeof notionIdentity>['refs'],fail:()=>ApiError){
    const bySource=new Map<string,typeof refs>();
    for(const ref of refs){
      const group=bySource.get(ref.sourceId)??[];
      group.push(ref);bySource.set(ref.sourceId,group);
    }
    for(const [sourceId,group] of bySource){
      const ids=[...new Set(group.map(ref=>ref.blockId))];
      const latest=await dependencies.sources.preparedReferences(sourceId,ids).catch(()=>{throw fail();});
      if(latest.source.status!=='ready'||group.some(ref=>latest.preparedVersion!==ref.preparedVersion||
        !latest.blocks.some(block=>block.blockId===ref.blockId)))throw fail();
    }
  }
  return async function handleS3CoursePlanRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const tagMatch=adoptTagRoute.exec(req.url??'');
    if(tagMatch&&req.method==='POST'){
      if(!modelBridge)throw new ApiError(503,'S3_MODEL_PREVIEW_DISABLED','L’aperçu en mode modèle est désactivé.');
      const [,domainId,courseId]=tagMatch as unknown as [string,string,string];
      const input=await json(req);
      const invalid=()=>new ApiError(400,'S3_PLAN_TAG_CONFIRM_REQUIRED','Confirme la décision exacte pour ce tag.');
      const stale=()=>new ApiError(409,'S3_PLAN_TAG_CHANGED','L’aperçu, le cours ou un passage a changé. Vérifie le plan avant de réessayer.');
      const missing=()=>new ApiError(409,'S3_PLAN_TAG_NOTION_REQUIRED','Ajoute d’abord cette notion au cours.');
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==5)throw invalid();
      const {confirm,receipt,suggestionIndex,choice,comparisonVersion}=input as Record<string,unknown>;
      if(confirm!==true||typeof receipt!=='string'||!/^[A-Za-z0-9_-]{32}$/u.test(receipt)||
        typeof suggestionIndex!=='number'||!Number.isSafeInteger(suggestionIndex)||suggestionIndex<0||suggestionIndex>=64||
        (choice!=='reuse'&&choice!=='create')||typeof comparisonVersion!=='string'||!/^[a-f0-9]{64}$/u.test(comparisonVersion))
        throw invalid();

      const {scope,structure}=await currentScope(domainId,courseId);
      const resolved=notionReceipts.resolveTag(receipt,suggestionIndex,scope);
      if(!resolved.ok)throw stale();
      const identity=notionIdentity(resolved.notion);
      const sections=structure.nodes.filter(n=>n.kind==='section');
      if(sections.length>200)throw new ApiError(422,'S3_PLAN_TAG_NOT_ADOPTABLE','Ce cours dépasse la taille du pilote local.');
      const matches:Array<{sectionId:string;id:string;revision:number}>=[];
      for(const section of sections){
        for(const notion of await dependencies.notions.list(domainId,courseId,section.id)){
          if(notion.planOrigin?.adoptionKey===identity.adoptionKey)matches.push({sectionId:section.id,id:notion.id,revision:notion.revision});
        }
      }
      if(!matches.length)throw missing();
      if(matches.length!==1)throw stale();
      const {sectionId,id,revision}=matches[0]!;
      const saved=await dependencies.tagStore().applySuggestedToNotion({kind:'notion',domainId,courseId,sectionId,id},
        resolved.tag,choice,comparisonVersion,async()=>{
          await verifyCitedPassages(identity.refs,stale);
          const latest=await dependencies.notions.get(domainId,courseId,sectionId,id).catch(()=>{throw stale();});
          if(latest.revision!==revision||latest.planOrigin?.adoptionKey!==identity.adoptionKey||
            latest.name!==resolved.notion.label.normalize('NFC').trim()||
            latest.definition!==(resolved.notion.definition?.normalize('NFC').trim()??''))throw stale();
          if(!notionReceipts.resolveTag(receipt,suggestionIndex,(await currentScope(domainId,courseId)).scope).ok)throw stale();
        });
      send(res,saved.created?201:200,{tagId:saved.tag.id,notionId:id,created:saved.created,replayed:saved.replayed});
      return true;
    }
    const linkMatch=adoptLinkRoute.exec(req.url??'');
    if(linkMatch&&req.method==='POST'){
      if(!modelBridge)throw new ApiError(503,'S3_MODEL_PREVIEW_DISABLED','L’aperçu en mode modèle est désactivé.');
      const [,domainId,courseId]=linkMatch as unknown as [string,string,string];
      const input=await json(req);
      const invalid=()=>new ApiError(400,'S3_PLAN_LINK_CONFIRM_REQUIRED','Confirme le lien simple exact avant de l’ajouter.');
      const stale=()=>new ApiError(409,'S3_PLAN_LINK_CHANGED','L’aperçu, le cours ou un passage a changé. Vérifie le plan avant de réessayer.');
      const missing=()=>new ApiError(409,'S3_PLAN_LINK_NOTIONS_REQUIRED','Ajoute d’abord les deux notions de ce lien au cours.');
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==4)throw invalid();
      const {confirm,receipt,fromNotionId,toNotionId}=input as Record<string,unknown>;
      const identifier=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
      if(confirm!==true||typeof receipt!=='string'||!/^[A-Za-z0-9_-]{32}$/u.test(receipt)||
        typeof fromNotionId!=='string'||typeof toNotionId!=='string'||fromNotionId===toNotionId||
        !identifier.test(fromNotionId)||!identifier.test(toNotionId))throw invalid();

      const {scope,structure}=await currentScope(domainId,courseId);
      const pair=notionReceipts.resolveLink(receipt,fromNotionId,toNotionId,scope);
      if(!pair.ok)throw stale();
      const from=notionIdentity(pair.from),to=notionIdentity(pair.to);
      if(from.adoptionKey===to.adoptionKey)throw stale();
      const sections=structure.nodes.filter(n=>n.kind==='section');
      if(sections.length>200)throw new ApiError(422,'S3_PLAN_LINK_NOT_ADOPTABLE','Ce cours dépasse la taille du pilote local.');
      type Match={ref:NotionRef;revision:number};
      const found={from:[] as Match[],to:[] as Match[]};
      for(const section of sections){
        for(const notion of await dependencies.notions.list(domainId,courseId,section.id)){
          const side=notion.planOrigin?.adoptionKey===from.adoptionKey?'from':notion.planOrigin?.adoptionKey===to.adoptionKey?'to':null;
          if(side)found[side].push({ref:{domainId,courseId,sectionId:section.id,notionId:notion.id},revision:notion.revision});
        }
      }
      if(!found.from.length||!found.to.length)throw missing();
      if(found.from.length!==1||found.to.length!==1)throw stale();
      const a=found.from[0]!,b=found.to[0]!;
      const saved=await dependencies.notionLinks.create(a.ref,{target:b.ref,relation:'related'},async()=>{
        await verifyCitedPassages([...from.refs,...to.refs],stale);
        for(const [match,identity,suggestion] of [[a,from,pair.from],[b,to,pair.to]] as const){
          const {sectionId,notionId}=match.ref;
          const latest=await dependencies.notions.get(domainId,courseId,sectionId,notionId).catch(()=>{throw stale();});
          if(latest.revision!==match.revision||latest.planOrigin?.adoptionKey!==identity.adoptionKey||
            latest.name!==suggestion.label.normalize('NFC').trim()||latest.definition!==(suggestion.definition?.normalize('NFC').trim()??''))throw stale();
        }
        if(!notionReceipts.resolveLink(receipt,fromNotionId,toNotionId,(await currentScope(domainId,courseId)).scope).ok)throw stale();
      });
      send(res,201,{linkId:saved.id,from:a.ref,to:b.ref});
      return true;
    }
    const adopt=adoptNotionRoute.exec(req.url??'');
    if(adopt&&req.method==='POST'){
      if(!modelBridge)throw new ApiError(503,'S3_MODEL_PREVIEW_DISABLED','L’aperçu en mode modèle est désactivé.');
      const [,domainId,courseId,sectionId]=adopt as unknown as [string,string,string,string];
      const input=await json(req);
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3)
        throw new ApiError(400,'S3_PLAN_NOTION_CONFIRM_REQUIRED','Confirme la notion exacte et sa section.');
      const {confirm,receipt,notionId}=input as Record<string,unknown>;
      if(confirm!==true||typeof receipt!=='string'||!/^[A-Za-z0-9_-]{32}$/u.test(receipt)||
        typeof notionId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(notionId))
        throw new ApiError(400,'S3_PLAN_NOTION_CONFIRM_REQUIRED','Confirme la notion exacte et sa section.');
      const lock=domainId+':'+courseId;
      if(adoptingCourses.has(lock))throw new ApiError(409,'S3_PLAN_NOTION_BUSY','Une notion est déjà en cours d’ajout dans ce cours.');
      adoptingCourses.add(lock);
      try {
        const scopeNow=async()=>{
          const current=await currentScope(domainId,courseId);
          if(!current.structure.nodes.some(node=>node.kind==='section'&&node.id===sectionId))
            throw new ApiError(404,'SECTION_NOT_FOUND','Cette section n’existe pas dans ce cours.');
          return current;
        };
        const {scope,structure}=await scopeNow();
        const resolved=notionReceipts.resolve(receipt,notionId,scope);
        if(!resolved.ok)throw changedNotion();
        const proposed=resolved.notion;
        if(proposed.label.length>160||/[\r\n\t]/u.test(proposed.label)||proposed.refs.length>30)
          throw new ApiError(422,'S3_PLAN_NOTION_NOT_ADOPTABLE','Cette suggestion est trop longue pour être ajoutée telle quelle.');
        const {refs,adoptionKey}=notionIdentity(proposed);
        const sections=structure.nodes.filter(n=>n.kind==='section');
        if(sections.length>200)throw new ApiError(422,'S3_PLAN_NOTION_NOT_ADOPTABLE','Ce cours dépasse la taille du pilote local.');
        for(const section of sections){
          if(section.id===sectionId)continue;
          if((await dependencies.notions.list(domainId,courseId,section.id)).some(n=>n.planOrigin?.adoptionKey===adoptionKey))
            throw new ApiError(409,'S3_PLAN_NOTION_ALREADY_ADDED','Cette notion a déjà été ajoutée dans une autre section du cours.');
        }
        const saved=await dependencies.notions.createFromModelPlan(domainId,courseId,sectionId,{
          name:proposed.label,title:proposed.label,definition:proposed.definition??'',
        },{kind:'s3-model-plan',adoptionKey,refs},async()=>{
          await verifyCitedPassages(refs,changedNotion);
          if(!notionReceipts.resolve(receipt,notionId,(await scopeNow()).scope).ok)throw changedNotion();
        });
        send(res,saved.replayed?200:201,{notionId:saved.notion.id,sectionId,replayed:saved.replayed});
        return true;
      }finally{adoptingCourses.delete(lock);}
    }
    const reportMatch=reportRoute.exec(req.url??'');
    if(reportMatch&&req.method==='POST'){
      const [,domainId,courseId]=reportMatch;
      if(!modelBridge||!dependencies.modelPreviewReports)
        throw new ApiError(503,'MODEL_REPORT_DISABLED','Le signalement de cet aperçu est désactivé.');
      await dependencies.courses.get(domainId!,courseId!);
      const result=await dependencies.modelPreviewReports.save({domainId:domainId!,courseId:courseId!},await json(req));
      send(res,result.replayed?200:201,result);
      return true;
    }
    const topicMatch = topicRoute.exec(req.url ?? '');
    if (topicMatch) {
      const [, domainId, courseId, topicMode] = topicMatch;
      const topicModel = topicMode === 'model';
      if (topicModel && req.method === 'GET') {
        await dependencies.courses.get(domainId!, courseId!);
        // The API flag alone is not enough: S3 also needs model mode, a provider key and its own opt-in.
        const enabled = topicModelBridge !== null && await s3TopicModelReady(dependencies.port!);
        send(res, 200, { enabled, mode: enabled ? 'model' : 'off', disclosure: topicModelDisclosure });
        return true;
      }
      if (req.method !== 'POST') return false;
      const selectedTopicBridge = topicModel ? topicModelBridge : topicBridge;
      if (!selectedTopicBridge)
        throw topicModel
          ? new ApiError(503, 'S3_TOPIC_MODEL_DISABLED', 'Le plan par l’IA depuis un sujet est désactivé sur ce serveur.')
          : new ApiError(503, 'S3_DISABLED', 'S3 est désactivé sur ce serveur. Aucun aperçu depuis un sujet ne peut être créé.');
      const input = await json(req);
      const startingCourse = await dependencies.courses.get(domainId!, courseId!);
      let generated: Awaited<ReturnType<NonNullable<typeof topicBridge>['generate']>>|Awaited<ReturnType<NonNullable<typeof topicModelBridge>['generate']>>;
      try { generated = await selectedTopicBridge.generate(input); }
      catch (error) {
        if (error instanceof S3TopicLearningPlanBridgeError) throw topicBridgeApiError(error, topicModel);
        throw error;
      }
      const currentCourse = await dependencies.courses.get(domainId!, courseId!);
      if (currentCourse.revision !== startingCourse.revision)
        throw new ApiError(409, 'S3_COURSE_CHANGED', 'Le cours a changé pendant la préparation. Aucun aperçu depuis le sujet n’a été créé.');
      // Read-only preview: no registry entry, proposalId, draftId, source or provenance reference.
      send(res, 200, {
        proposal: {
          schemaVersion: 1,
          proposalKind: topicModel ? 's3-model-topic-preview' : 's3-mock-topic-preview',
          executionMode: generated.executionMode,
          disclosure: topicModel ? topicModelDisclosure : mockDisclosure,
          readOnly: true,
          origin: 'generated_without_source',
          courseId: currentCourse.id,
          courseRevision: currentCourse.revision,
          targetLevel: generated.result.targetLevel,
          topic: generated.input.topic,
          objective: generated.input.objective,
          title: generated.result.title,
          modules: generated.result.modules.map(module => ({
            id: module.moduleId,
            title: module.title,
            items: module.blocks.map(block => ({
              id: block.blockId,
              title: block.title,
              description: block.learningObjective,
              provenance: 'generated',
            })),
          })),
          warnings: generated.result.warnings.map(({ code, message }) => ({ code, message })),
        },
      });
      return true;
    }

    const applyMatch = applyRoute.exec(req.url ?? '');
    if (applyMatch) {
      if (req.method !== 'POST') return false;
      const [, domainId, courseId, mode] = applyMatch;
      const isModel=mode==='model';
      const registry=isModel?modelProposals:proposals;
      if (!(isModel?modelBridge:bridge) || !registry)
        throw new ApiError(503,isModel?'S3_MODEL_PREVIEW_DISABLED':'S3_DISABLED','Ce mode S3 est désactivé sur ce serveur.');

      const payload = readApplyPayload(await json(req),isModel);
      const currentCourse = await dependencies.courses.get(domainId!, courseId!);
      const currentStructure = await dependencies.courseStructure.snapshot(domainId!, courseId!);

      let registered: RegisteredS3CourseProposal;
      try {
        registered = registry.get({
          proposalId: payload.proposalId,
          domainId: domainId!,
          courseId: courseId!,
          courseRevision: currentCourse.revision,
          structureRevision: currentStructure.structureRevision,
        });
      } catch (error) {
        if (error instanceof S3CourseProposalRegistryError) throw registryApiError(error);
        throw error;
      }

      if (
        registered.candidate.preview.executionMode !== mode ||
        registered.candidate.course.id !== currentCourse.id ||
        registered.candidate.course.expectedRevision !== currentCourse.revision ||
        registered.candidate.course.expectedStructureRevision !== currentStructure.structureRevision ||
        registered.candidate.course.currentLevel !== currentCourse.level
      ) {
        throw new ApiError(
          409,
          'S3_PROPOSAL_REVISION_MISMATCH',
          'Le cours ou sa structure a changé depuis la prévisualisation. Recharge une nouvelle prévisualisation avant d’appliquer.',
        );
      }

      // A revision can change even on an uncited source in the selected corpus.
      // Recheck the whole prepared corpus before the store rechecks exact citations.
      for (const { sourceId, preparedVersion } of registered.candidate.sourceVersions) {
        try {
          const latest = await dependencies.sources.preparedSnapshot(sourceId);
          if (latest.source.status === 'ready' && latest.preparedVersion === preparedVersion) continue;
        } catch (error) {
          if (!(error instanceof ApiError) || !['SOURCE_NOT_FOUND', 'SOURCE_UNREADABLE'].includes(error.code)) throw error;
        }
        throw new ApiError(409, 'S3_SOURCE_CHANGED', 'Une source a changé depuis la prévisualisation. Recharge une nouvelle prévisualisation avant d’appliquer.');
      }
      // Explicit exclusion only: preserve every citation, order and scope from the registered plan.
      const candidate=payload.omitUnsourcedChapters?{...registered.candidate,
        modules:registered.candidate.modules.flatMap(module=>{
          const chapters=module.chapters.filter(chapter=>chapter.origin.provenance.kind==='source');
          return chapters.length?[{...module,chapters}]:[];
        }),
      }:registered.candidate;
      const chosen=payload.selection?selectS3Candidate(candidate,payload.selection):candidate;
      if(!chosen.modules.length)throw new ApiError(422,'S3_PLAN_NO_SOURCED_CHAPTERS','Aucun chapitre de cet aperçu ne cite une source. Rien n’a été ajouté.');
      const applied = await dependencies.courseStructure.applyS3Candidate(domainId!, courseId!, chosen);
      // Scope was validated before the write; expiry or eviction during the write does not change its result.
      registry.invalidate(domainId!, courseId!, registered.proposalId);
      const notionReceipt=isModel&&!applied.replayed?notionReceipts.advanceAfterStructureApplication(registered.proposalId,{
        domainId:domainId!,courseId:courseId!,courseRevision:registered.courseRevision,structureRevision:registered.structureRevision,
      },applied.structureRevision):undefined;

      send(res, 200, {
        applied: {
          proposalId: registered.proposalId,
          courseId: currentCourse.id,
          courseRevision: currentCourse.revision,
          structureRevision: applied.structureRevision,
          replayed: Boolean(applied.replayed),
          createdCount: applied.nodes.length,
          nodes: applied.nodes,
          disclosure: registered.candidate.preview.disclosure,
          ...(notionReceipt?{notionReceipt}:{}),
        },
      });
      return true;
    }

    const modelMatch = modelRoute.exec(req.url ?? '');
    const match = modelMatch ?? route.exec(req.url ?? '');
    if (!match) return false;
    const [, domainId, courseId] = match;
    const model = modelMatch !== null;
    const selectedBridge = model ? modelBridge : bridge;
    if (req.method === 'GET') {
      await dependencies.courses.get(domainId!, courseId!);
      send(res, 200, {
        enabled: selectedBridge !== null,
        mode: selectedBridge ? (model ? 'model' : 'mock') : 'off',
        disclosure: model ? modelDisclosure : mockDisclosure,
      });
      return true;
    }
    if (req.method !== 'POST') return false;
    if (!selectedBridge || !proposals)
      throw new ApiError(503, model ? 'S3_MODEL_PREVIEW_DISABLED' : 'S3_DISABLED', model
        ? 'L’aperçu en mode modèle n’est pas activé sur ce serveur.'
        : 'S3 est désactivé sur ce serveur. La prévisualisation déterministe reste disponible.');

    const input = await json(req);
    const selection = model ? readModelSelection(input) : input;
    const startingCourse = await dependencies.courses.get(domainId!, courseId!);
    const startingStructure = await dependencies.courseStructure.snapshot(domainId!, courseId!);
    try {
      // Stop the (paid) model attempt when the browser stops waiting or goes away.
      const clientGone = new AbortController();
      const onClose = () => { if (!res.writableFinished) clientGone.abort(); };
      res.once('close', onClose);
      let generated;
      try { generated = await selectedBridge.generate(selection, clientGone.signal); }
      finally { res.off('close', onClose); }
      const currentCourse = await dependencies.courses.get(domainId!, courseId!);
      if (currentCourse.revision !== startingCourse.revision || currentCourse.level !== startingCourse.level)
        throw new ApiError(409, 'S3_COURSE_CHANGED', 'Le cours a changé pendant la préparation. La proposition S3 n’a pas remplacé l’aperçu courant.');

      const currentStructure = await dependencies.courseStructure.snapshot(domainId!, courseId!);
      if (currentStructure.structureRevision !== startingStructure.structureRevision)
        throw new ApiError(409, 'S3_STRUCTURE_CHANGED', 'La structure du cours a changé pendant la préparation. La proposition S3 n’a pas remplacé l’aperçu courant.');

      const snapshots = new Map<string, PreparedSnapshot>();
      for (const { sourceId, preparedVersion } of generated.sourceVersions) {
        let snapshot: PreparedSnapshot;
        try { snapshot = await dependencies.sources.preparedSnapshot(sourceId); }
        catch (error) {
          if (error instanceof ApiError && ['SOURCE_NOT_FOUND', 'SOURCE_UNREADABLE'].includes(error.code))
            throw new ApiError(409, 'S3_SOURCE_CHANGED', 'Une source sélectionnée a changé pendant la préparation. Rien n’a été remplacé ; relance la proposition.');
          throw error;
        }
        if (snapshot.source.status !== 'ready' || snapshot.preparedVersion !== preparedVersion)
          throw new ApiError(409, 'S3_SOURCE_CHANGED', 'Une source sélectionnée a changé pendant la préparation. Rien n’a été remplacé ; relance la proposition.');
        snapshots.set(sourceId, snapshot);
      }
      const refs = (references: Array<{ sourceId: string; blockIds: string[] }>) => references.flatMap(reference => {
        const snapshot = snapshots.get(reference.sourceId)!;
        const sourceName = sourceDisplayName(snapshot.source);
        const blocks = new Map((snapshot.prepared.blocks ?? []).map(block => [block.blockId, block]));
        return reference.blockIds.map(blockId => {
          const block = blocks.get(blockId)!;
          return {
            sourceId: reference.sourceId,
            sourceName,
            blockId,
            preparedVersion: snapshot.preparedVersion,
            ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }),
          };
        });
      });
      const applicationRegistry=model?modelProposals:proposals;
      const adoption = applicationRegistry ? registerAdoptionProposal({
        proposals:applicationRegistry,
        domainId: domainId!,
        course: currentCourse,
        structureRevision: currentStructure.structureRevision,
        generated,
        snapshots,
      }) : undefined;
      const proposal={
          schemaVersion: 1,
          proposalKind: model ? 's3-model-preview' : 's3-mock-preview',
          executionMode: generated.executionMode,
          disclosure: model ? modelDisclosure : mockDisclosure,
          ...(model ? {readOnly:true} : {}),
          courseId: currentCourse.id,
          courseRevision: currentCourse.revision,
          targetLevel: generated.result.targetLevel,
          title: generated.result.title,
          sourceIds: generated.sourceVersions.map(source => source.sourceId),
          sourceVersions: generated.sourceVersions,
          modules: generated.result.modules.map(module => ({
            id: module.moduleId,
            title: module.title,
            items: module.blocks.map(block => ({
              id: block.blockId,
              title: block.title,
              description: block.learningObjective,
              provenance: block.provenance.kind,
              refs: block.provenance.kind === 'source' ? refs(block.provenance.references) : [],
              // E3-US03: read-only model suggestions. Already validated by the shared
              // contract (source-bound, within this block's citations, not a title).
              // Never adopted or persisted here; the mock preview stays unchanged.
              ...(model && block.provenance.kind === 'source' && block.notions?.length ? {
                suggestedNotions: block.notions.map(notion => ({
                  id: notion.notionId,
                  label: notion.label,
                  ...(notion.definition === undefined ? {} : { definition: notion.definition }),
                  refs: refs(notion.references),
                })),
              } : {}),
            })),
          })),
          warnings: generated.result.warnings,
          unusableSources: generated.result.unusableSources,
          ...(adoption ? model?{structureApplication:adoption}:{adoption} : {}),
      };
      const suggestedLinks=model?generated.result.notionLinks:undefined;
      const generatedTags=model?generated.result.notionTags:undefined;
      const suggestedTags=generatedTags?.length?
        describePlanTagSuggestions(generatedTags,await dependencies.tagStore().list(),domainId!,courseId!):undefined;
      const preview={...proposal,...(suggestedLinks?.length?{suggestedLinks}:{}),...(suggestedTags?{suggestedTags}:{})};
      const reportReceipt=model&&generated.executionMode==='model'?
        dependencies.modelPreviewReports?.register({domainId:domainId!,courseId:courseId!},preview):undefined;
      const suggestions=model?proposal.modules.flatMap(module=>module.items.flatMap(item=>item.suggestedNotions??[]))
        .filter(notion=>notion.label.length<=160&&!/[\r\n\t]/u.test(notion.label)&&notion.refs.length<=30):[];
      const adoptableIds=new Set(suggestions.map(notion=>notion.id));
      const adoptableLinks=(suggestedLinks??[]).filter(link=>adoptableIds.has(link.fromNotionId)&&adoptableIds.has(link.toNotionId));
      const notionReceipt=suggestions.length?notionReceipts.register({domainId:domainId!,courseId:courseId!,
        courseRevision:currentCourse.revision,structureRevision:currentStructure.structureRevision},suggestions,
        {structureProposalId:model&&adoption?.eligible?adoption.proposalId:undefined,links:adoptableLinks,tags:generatedTags}):undefined;
      send(res,200,{proposal:{...preview,...(reportReceipt?{reportReceipt}:{}),
        ...(notionReceipt?{notionReceipt}:{})}});
      return true;
    } catch (error) {
      if (error instanceof S3LearningPlanBridgeError) throw bridgeApiError(error, model);
      throw error;
    }
  };
}
