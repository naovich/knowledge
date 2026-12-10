import {topicSkeletonLimits} from '../../../packages/topic-skeleton-limits.mts';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { syncDirectory } from './durable.ts';
import { ApiError } from './model.ts';
import { s3StructurePreview, type S3StructurePreview, type S3CourseAdoptionCandidate } from './s3-course-adoption-plan.ts';

export type StructureKind = 'module' | 'chapter' | 'section';
export type StructureOriginRef = { sourceId: string; sourceName: string; blockId: string; preparedVersion?: string; page?: number };
export type TrustedStructureOriginRef = Required<Pick<StructureOriginRef, 'sourceId' | 'sourceName' | 'blockId' | 'preparedVersion'>> &
  Pick<StructureOriginRef, 'page'>;
export type DraftStructureOrigin = {
  kind: 'course-plan-draft';
  draftId: string;
  proposalKind: 'deterministic-preview';
  targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  basis: 's2-mock' | 'deterministic' | 's1-outline' | 's1-block';
  refs: StructureOriginRef[];
};
export type S3StructureOrigin = S3StructurePreview & {
  kind: 's3-learning-plan';
  targetLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  planModuleId: string;
  planBlockId?: string;
  provenanceKind: 'module' | 'source' | 'generated';
  refs: TrustedStructureOriginRef[];
};
export type TopicStructureOrigin = {
  kind:'local-topic-skeleton'; targetLevel:DraftStructureOrigin['targetLevel']; refs:[];
  /** Set when the outline was written by the AI (E3-US01), so the course keeps saying so. */
  generation?:'model';
};
export type StructureOrigin = DraftStructureOrigin | S3StructureOrigin | TopicStructureOrigin;
export type StructureNode = {
  id: string;
  parentId: string;
  kind: StructureKind;
  name: string;
  description: string;
  goal: string;
  position: number;
  revision: number;
  origin?: StructureOrigin;
};
type AppliedDraft = { requestHash: string; draftTitle: string; structureRevision: number; nodeIds: string[] };
type AppliedS3Candidate = { payloadHash: string; title: string; courseRevision: number; structureRevision: number; nodeIds: string[] };
type StructureSnapshot = {
  structureRevision: number;
  nodes: StructureNode[];
  appliedDrafts: Record<string, AppliedDraft>;
  appliedS3Candidates: Record<string, AppliedS3Candidate>;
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
const staleStructure = () => new ApiError(409, 'STALE_STRUCTURE_REVISION', 'La structure du cours a changé. Vérifie de nouveau l’intégration avant de l’appliquer.');
const duplicateApplication = () => new ApiError(409, 'DRAFT_APPLICATION_MISMATCH', 'Cet identifiant de brouillon a déjà servi pour une autre intégration.');
const unavailableReference = () => new ApiError(409, 'DRAFT_SOURCE_UNAVAILABLE', 'Une source préparée du brouillon n’est plus disponible. Regénère le brouillon avant de l’intégrer.');
const mismatchedReference = () => new ApiError(409, 'DRAFT_SOURCE_MISMATCH', 'Un bloc du brouillon ne correspond plus à sa source préparée. Regénère le brouillon avant de l’intégrer.');
const staleS3Course = () => new ApiError(409, 'STALE_S3_COURSE_REVISION', 'Le cours a changé depuis la préparation de la proposition S3. Regénère-la avant de l’appliquer.');
const staleS3Source = () => new ApiError(409, 'STALE_S3_SOURCE', 'Une source attestant la proposition S3 a changé ou n’est plus disponible. Regénère la proposition avant de l’appliquer.');
const required = () => new ApiError(400, 'STRUCTURE_NAME_REQUIRED', 'Renseigne un nom pour cet élément.');
const tooLarge = () => new ApiError(413, 'STRUCTURE_BODY_TOO_LARGE', 'Les informations de structure dépassent la taille maximale.');
const limit = 64 * 1024;
const writes = new Map<string, Promise<void>>();
const targetLevels = new Set(['beginner', 'intermediate', 'advanced', 'expert']);
const moduleBases = new Set(['s2-mock', 'deterministic']);
const itemBases = new Set(['s2-mock', 's1-outline', 's1-block']);
const originBases = new Set([...moduleBases, ...itemBases]);
const enumString = (value: unknown, values: ReadonlySet<string>): value is string => typeof value === 'string' && values.has(value);
const version = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 160 && !/[\u0000-\u001f\u007f]/u.test(value);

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

const deleteConflict=()=>new ApiError(409,'STRUCTURE_DELETE_CHANGED','La structure a changé. Vérifie de nouveau la suppression avant de confirmer.');
const moveConflict=()=>new ApiError(409,'STRUCTURE_MOVE_CHANGED','La structure a changé. Vérifie de nouveau le nouvel emplacement avant de confirmer.');
const moveDuplicate=()=>new ApiError(409,'STRUCTURE_MOVE_DUPLICATE','Un élément porte déjà ce nom dans cette destination. Choisis un nom distinct.');
// A replayed integration whose nodes were since moved to another course (E1-US07) is refused, not reported as corrupt.
const appliedMoved=()=>new ApiError(409,'APPLIED_STRUCTURE_MOVED','Des éléments ajoutés par cette intégration ont depuis été déplacés vers un autre cours.');
const moveNameKey=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase('fr');
function readMove(input:unknown){
  if(!record(input)||Object.keys(input).some(key=>!['nodeId','destinationId','expectedStructureRevision','name','confirm'].includes(key))||
    !uuid(input.nodeId)||!uuid(input.destinationId)||!Number.isSafeInteger(input.expectedStructureRevision)||
    Number(input.expectedStructureRevision)<0||input.confirm!==true)
    throw invalid('Choisis un élément, une destination et confirme le déplacement après prévisualisation.');
  return {nodeId:input.nodeId,destinationId:input.destinationId,revision:Number(input.expectedStructureRevision),
    name:input.name===undefined?undefined:text(input.name,'name')};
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

function readTopicSkeleton(input:unknown) {
  const keys=['confirm','courseId','courseRevision','expectedStructureRevision','targetLevel','title','modules'];
  if(!record(input)||!(exact(input,keys)||(exact(input,[...keys,'generation'])&&input.generation==='model'))||
    input.confirm!==true||!uuid(input.courseId)||!Number.isSafeInteger(input.courseRevision)||Number(input.courseRevision)<1||
    !Number.isSafeInteger(input.expectedStructureRevision)||Number(input.expectedStructureRevision)<0||
    !enumString(input.targetLevel,targetLevels)||!Array.isArray(input.modules)||!input.modules.length||
    input.modules.length>topicSkeletonLimits.modules)
    throw invalid('Confirme le plan sans source, son cours et les révisions affichées.');
  const title=text(input.title,'name');
  let count=0;
  const modules=input.modules.map(module=>{
    if(!record(module)||!exact(module,['name','chapters'])||!Array.isArray(module.chapters)||!module.chapters.length)
      throw invalid('Chaque module doit avoir un nom et au moins un chapitre.');
    return {name:text(module.name,'name'),chapters:module.chapters.map(chapter=>{
      if(!record(chapter)||!exact(chapter,['name','description'])||++count>topicSkeletonLimits.chapters||
        typeof chapter.description!=='string'||chapter.description.length>topicSkeletonLimits.description)
        throw invalid('Réduis le nombre de chapitres ou la longueur de leurs descriptions.');
      return {name:text(chapter.name,'name'),description:text(chapter.description,'description')};
    })};
  });
  const targetLevel=input.targetLevel as TopicStructureOrigin['targetLevel'];
  const generation=input.generation==='model'?'model' as const:undefined;
  const requestHash=createHash('sha256').update(JSON.stringify(generation
    ?['topic-skeleton-v1',input.courseId,targetLevel,title,modules,generation]
    :['topic-skeleton-v1',input.courseId,targetLevel,title,modules])).digest('hex');
  const applicationId=[requestHash.slice(0,8),requestHash.slice(8,12),requestHash.slice(12,16),
    requestHash.slice(16,20),requestHash.slice(20,32)].join('-');
  return {applicationId,requestHash,title,modules,targetLevel,generation,courseId:input.courseId,
    courseRevision:Number(input.courseRevision),expectedStructureRevision:Number(input.expectedStructureRevision)};
}

function readApplication(input: unknown) {
  if (!record(input) || Object.keys(input).some(key =>
    !['applicationId', 'expectedStructureRevision', 'draft'].includes(key)))
    throw invalid('La demande d’intégration ne correspond pas au contrat attendu.');
  if (!uuid(input.applicationId) || !Number.isSafeInteger(input.expectedStructureRevision) || Number(input.expectedStructureRevision) < 0 || !record(input.draft))
    throw invalid('Un identifiant de brouillon et une révision de structure valides sont nécessaires.');
  const draft = input.draft;
  if (Object.keys(draft).some(key => !['schemaVersion', 'courseId', 'title', 'targetLevel', 'sourceIds', 'modules', 'createdAt', 'updatedAt', 'proposalKind', 'draftId'].includes(key)) ||
    draft.schemaVersion !== 1 || draft.draftId !== input.applicationId || !uuid(draft.courseId) ||
    typeof draft.title !== 'string' || typeof draft.createdAt !== 'string' || draft.createdAt.length > 40 || !Number.isFinite(Date.parse(draft.createdAt)) ||
    typeof draft.updatedAt !== 'string' || draft.updatedAt.length > 40 || !Number.isFinite(Date.parse(draft.updatedAt)) || Date.parse(draft.updatedAt) < Date.parse(draft.createdAt) ||
    draft.proposalKind !== 'deterministic-preview' || !enumString(draft.targetLevel, targetLevels) ||
    !Array.isArray(draft.sourceIds) || !draft.sourceIds.length || draft.sourceIds.length > 64 || !draft.sourceIds.every(uuid) || new Set(draft.sourceIds).size !== draft.sourceIds.length ||
    !Array.isArray(draft.modules) || !draft.modules.length || draft.modules.length > 32)
    throw invalid('Le brouillon local est incomplet ou incompatible avec cette intégration.');
  const title = text(draft.title, 'name');
  const sourceIds = new Set(draft.sourceIds as string[]);
  const readRefs = (value: unknown): StructureOriginRef[] => {
    if (!Array.isArray(value) || value.length > 64) throw invalid('Les références de provenance du brouillon sont invalides.');
    return value.map(value => {
      if (!record(value) || Object.keys(value).some(key => !['sourceId', 'sourceName', 'blockId', 'page'].includes(key)) ||
        !uuid(value.sourceId) || !sourceIds.has(value.sourceId) || typeof value.sourceName !== 'string' || !value.sourceName.trim() || value.sourceName.length > 180 ||
        typeof value.blockId !== 'string' || !/^b\d{4,}$/.test(value.blockId) || value.blockId.length > 160 ||
        (value.page !== undefined && (!Number.isSafeInteger(value.page) || Number(value.page) < 1)))
        throw invalid('Une référence de provenance du brouillon est invalide.');
      return { sourceId: value.sourceId, sourceName: value.sourceName.normalize('NFC').trim(), blockId: value.blockId,
        ...(value.page === undefined ? {} : { page: Number(value.page) }) };
    });
  };
  let itemCount = 0;
  const modules = draft.modules.map(module => {
    if (!record(module) || Object.keys(module).some(key => !['id', 'title', 'description', 'items', 'refs', 'basis'].includes(key)) ||
      typeof module.id !== 'string' || !module.id || module.id.length > 160 || /[\u0000-\u001f\u007f]/u.test(module.id) ||
      !enumString(module.basis, moduleBases) || !Array.isArray(module.items) || !module.items.length || module.items.length > 256)
      throw invalid('Chaque module à intégrer doit contenir au moins une partie traçable.');
    const items = module.items.map(item => {
      itemCount++;
      if (!record(item) || Object.keys(item).some(key => !['id', 'title', 'description', 'refs', 'basis'].includes(key)) ||
        typeof item.id !== 'string' || !item.id || item.id.length > 160 || /[\u0000-\u001f\u007f]/u.test(item.id) || !enumString(item.basis, itemBases))
        throw invalid('Une partie du brouillon est invalide.');
      const refs = readRefs(item.refs);
      if (!refs.length) throw invalid('Chaque partie doit conserver au moins une référence source vérifiée.');
      return { title: text(item.title, 'name'), description: text(item.description, 'description'), basis: item.basis as DraftStructureOrigin['basis'], refs };
    });
    return { title: text(module.title, 'name'), description: text(module.description, 'description'),
      basis: module.basis as DraftStructureOrigin['basis'], refs: readRefs(module.refs), items };
  });
  if (itemCount > 256) throw invalid('Le brouillon contient trop de parties pour une intégration unique.');
  const normalized = { applicationId: input.applicationId, expectedStructureRevision: input.expectedStructureRevision,
    draft: { schemaVersion: 1, courseId: draft.courseId, draftId: draft.draftId, title, targetLevel: draft.targetLevel,
      sourceIds: [...sourceIds], modules, createdAt: draft.createdAt, updatedAt: draft.updatedAt, proposalKind: draft.proposalKind } };
  return { ...normalized, requestHash: createHash('sha256').update(JSON.stringify(normalized)).digest('hex') };
}

function readS3StructurePreview(value:unknown):S3StructurePreview|undefined{
  if(!record(value)||(value.executionMode!=='mock'&&value.executionMode!=='model'))return;
  const preview=s3StructurePreview[value.executionMode];
  if(value.proposalKind===preview.proposalKind&&value.disclosure===preview.disclosure)return preview;
}

function readS3Candidate(input: unknown): { candidate: S3CourseAdoptionCandidate; payloadHash: string } {
  const topKeys = ['schemaVersion', 'candidateKind', 'automatic', 'requiresExplicitApplication', 'preview', 'course', 'title',
    'corpusSourceIds', 'sourceVersions', 'citedSourceIds', 'modules', 'notions', 'tags', 'links', 'notices'];
  if (!record(input) || !exact(input, topKeys) || input.schemaVersion !== 1 || input.candidateKind !== 's3-course-adoption' ||
    input.automatic !== false || input.requiresExplicitApplication !== true || !record(input.preview) ||
    !exact(input.preview, ['proposalKind', 'executionMode', 'disclosure']) || !record(input.course) ||
    !exact(input.course, ['id', 'expectedRevision', 'expectedStructureRevision', 'currentLevel', 'targetLevel', 'levelAction']) ||
    !uuid(input.course.id) || !Number.isSafeInteger(input.course.expectedRevision) || Number(input.course.expectedRevision) < 1 ||
    !Number.isSafeInteger(input.course.expectedStructureRevision) || Number(input.course.expectedStructureRevision) < 0 ||
    !enumString(input.course.currentLevel, targetLevels) || !enumString(input.course.targetLevel, targetLevels) || input.course.levelAction !== 'preserve' ||
    !Array.isArray(input.notions) || input.notions.length !== 0 || !Array.isArray(input.tags) || input.tags.length !== 0 ||
    !Array.isArray(input.links) || input.links.length !== 0)
    throw invalid('La proposition S3 ne correspond pas au contrat d’adoption version 1.');

  const preview=readS3StructurePreview(input.preview);
  if(!preview)throw invalid('Le mode de la proposition S3 est incohérent.');
  const title = text(input.title, 'name');
  if (!Array.isArray(input.corpusSourceIds) || input.corpusSourceIds.length < 1 || input.corpusSourceIds.length > 64 ||
    !input.corpusSourceIds.every(uuid) || new Set(input.corpusSourceIds).size !== input.corpusSourceIds.length)
    throw invalid('Le corpus de la proposition S3 est invalide.');
  const corpusSourceIds = [...input.corpusSourceIds] as string[];
  const corpus = new Set(corpusSourceIds);
  if (!Array.isArray(input.sourceVersions) || input.sourceVersions.length > 64) throw invalid('Les versions de sources S3 sont invalides.');
  const sourceVersions = input.sourceVersions.map(entry => {
    if (!record(entry) || !exact(entry, ['sourceId', 'preparedVersion']) || !uuid(entry.sourceId) || !corpus.has(entry.sourceId) || !version(entry.preparedVersion))
      throw invalid('Une version de source S3 est invalide.');
    return { sourceId: entry.sourceId, preparedVersion: entry.preparedVersion };
  });
  if (new Set(sourceVersions.map(entry => entry.sourceId)).size !== sourceVersions.length)
    throw invalid('Les versions de sources S3 doivent être distinctes.');
  const versions = new Map(sourceVersions.map(entry => [entry.sourceId, entry.preparedVersion]));
  if (!Array.isArray(input.citedSourceIds) || input.citedSourceIds.length > 64 || !input.citedSourceIds.every(uuid) ||
    new Set(input.citedSourceIds).size !== input.citedSourceIds.length || input.citedSourceIds.some(sourceId => !versions.has(sourceId)))
    throw invalid('Les sources citées par la proposition S3 sont invalides.');
  const citedSourceIds = [...input.citedSourceIds] as string[];
  // Property narrowing on `input.course` does not survive into the closures below: capture the validated values once.
  const course = {
    id: input.course.id, expectedRevision: Number(input.course.expectedRevision),
    expectedStructureRevision: Number(input.course.expectedStructureRevision),
    currentLevel: input.course.currentLevel as S3StructureOrigin['targetLevel'],
    targetLevel: input.course.targetLevel as S3StructureOrigin['targetLevel'],
  };

  const baseOrigin = (value: unknown) => {
    if (!record(value) || value.kind !== 's3-learning-plan' || readS3StructurePreview(value)!==preview ||
      value.targetLevel !== course.targetLevel || !identifier(value.planModuleId))
      throw invalid('Une origine S3 est invalide.');
    return { kind: 's3-learning-plan' as const,...preview,targetLevel: course.targetLevel, planModuleId: value.planModuleId };
  };
  const readRefs = (value: unknown): TrustedStructureOriginRef[] => {
    if (!Array.isArray(value) || value.length < 1 || value.length > 64) throw invalid('Une attestation S3 est invalide.');
    const seen = new Set<string>();
    return value.map(raw => {
      if (!record(raw) || !exact(raw, raw.page === undefined
        ? ['sourceId', 'sourceName', 'blockId', 'preparedVersion']
        : ['sourceId', 'sourceName', 'blockId', 'preparedVersion', 'page']) || !uuid(raw.sourceId) || !versions.has(raw.sourceId) ||
        typeof raw.sourceName !== 'string' || !raw.sourceName.trim() || raw.sourceName.length > 180 ||
        typeof raw.blockId !== 'string' || !/^b\d{4,}$/u.test(raw.blockId) || raw.blockId.length > 160 ||
        !version(raw.preparedVersion) || raw.preparedVersion !== versions.get(raw.sourceId) ||
        (raw.page !== undefined && (!Number.isSafeInteger(raw.page) || Number(raw.page) < 1)))
        throw invalid('Une référence d’attestation S3 est invalide.');
      const key = raw.sourceId + '\u0000' + raw.blockId;
      if (seen.has(key)) throw invalid('Une attestation S3 ne peut pas répéter une référence.');
      seen.add(key);
      return { sourceId: raw.sourceId, sourceName: raw.sourceName.normalize('NFC').trim(), blockId: raw.blockId,
        preparedVersion: raw.preparedVersion, ...(raw.page === undefined ? {} : { page: Number(raw.page) }) };
    });
  };

  if (!Array.isArray(input.modules) || input.modules.length < 1 || input.modules.length > 32)
    throw invalid('La proposition S3 doit contenir de un à trente-deux modules.');
  const moduleIds = new Set<string>();
  const blockIds = new Set<string>();
  const referencedSources = new Set<string>();
  let children = 0;
  const modules = input.modules.map(rawModule => {
    if (!record(rawModule) || !exact(rawModule, ['kind', 'name', 'description', 'goal', 'chapters', 'origin']) || rawModule.kind !== 'module' ||
      rawModule.description !== '' || rawModule.goal !== '' || !Array.isArray(rawModule.chapters) || rawModule.chapters.length < 1 || !record(rawModule.origin) ||
      !exact(rawModule.origin, ['kind', 'proposalKind', 'executionMode', 'disclosure', 'targetLevel', 'planModuleId']))
      throw invalid('Un module S3 est invalide.');
    const origin = baseOrigin(rawModule.origin);
    if (moduleIds.has(origin.planModuleId)) throw invalid('Les identifiants de modules S3 doivent être distincts.');
    moduleIds.add(origin.planModuleId);
    const chapters = rawModule.chapters.map(rawChapter => {
      if (++children > 256) throw invalid('La proposition S3 dépasse les limites du stockage.');
      if (!record(rawChapter) || !exact(rawChapter, ['kind', 'name', 'description', 'goal', 'sections', 'origin']) || rawChapter.kind !== 'chapter' ||
        rawChapter.goal !== '' || !Array.isArray(rawChapter.sections) || !record(rawChapter.origin) ||
        !exact(rawChapter.origin, ['kind', 'proposalKind', 'executionMode', 'disclosure', 'targetLevel', 'planModuleId', 'planBlockId', 'provenance']) ||
        rawChapter.origin.planModuleId !== origin.planModuleId || !identifier(rawChapter.origin.planBlockId) || !record(rawChapter.origin.provenance))
        throw invalid('Un chapitre S3 est invalide.');
      const chapterOrigin = baseOrigin(rawChapter.origin);
      const planBlockId = rawChapter.origin.planBlockId;
      if (blockIds.has(planBlockId)) throw invalid('Les identifiants de chapitres S3 doivent être distincts.');
      blockIds.add(planBlockId);
      let provenance: { kind: 'source'; refs: TrustedStructureOriginRef[] } | { kind: 'generated'; disclosure: 'generated_without_source'; refs: [] };
      if (rawChapter.origin.provenance.kind === 'source') {
        if (!exact(rawChapter.origin.provenance, ['kind', 'refs'])) throw invalid('Une provenance de chapitre S3 est invalide.');
        const refs = readRefs(rawChapter.origin.provenance.refs);
        refs.forEach(ref => referencedSources.add(ref.sourceId));
        provenance = { kind: 'source', refs };
      } else {
        if (!exact(rawChapter.origin.provenance, ['kind', 'disclosure', 'refs']) || rawChapter.origin.provenance.kind !== 'generated' ||
          rawChapter.origin.provenance.disclosure !== 'generated_without_source' || !Array.isArray(rawChapter.origin.provenance.refs) ||
          rawChapter.origin.provenance.refs.length !== 0)
          throw invalid('Une provenance générée S3 est invalide.');
        provenance = { kind: 'generated', disclosure: 'generated_without_source', refs: [] };
      }
      const sections = rawChapter.sections.map(rawSection => {
        if (++children > 256) throw invalid('La proposition S3 dépasse les limites du stockage.');
        if (!record(rawSection) || !exact(rawSection, ['kind', 'name', 'description', 'origin']) || rawSection.kind !== 'section' ||
          rawSection.description !== '' || !record(rawSection.origin) ||
          !exact(rawSection.origin, ['kind', 'proposalKind', 'executionMode', 'disclosure', 'targetLevel', 'planModuleId', 'planBlockId', 'provenance']) ||
          rawSection.origin.planModuleId !== origin.planModuleId || rawSection.origin.planBlockId !== planBlockId || !record(rawSection.origin.provenance) ||
          !exact(rawSection.origin.provenance, ['kind', 'refs']) || rawSection.origin.provenance.kind !== 'source')
          throw invalid('Une section S3 non attestée est refusée.');
        baseOrigin(rawSection.origin);
        const refs = readRefs(rawSection.origin.provenance.refs);
        if (refs.length !== 1 || provenance.kind !== 'source' ||
          !provenance.refs.some(ref => ref.sourceId === refs[0]!.sourceId && ref.blockId === refs[0]!.blockId))
          throw invalid('Une section S3 doit être attestée par une référence précise de son chapitre.');
        referencedSources.add(refs[0]!.sourceId);
        return { kind: 'section' as const, name: text(rawSection.name, 'name'), description: '' as const,
          origin: { ...baseOrigin(rawSection.origin), planBlockId, provenance: { kind: 'source' as const, refs } } };
      });
      return { kind: 'chapter' as const, name: text(rawChapter.name, 'name'), description: text(rawChapter.description, 'description'), goal: '' as const,
        sections, origin: { ...chapterOrigin, planBlockId, provenance } };
    });
    return { kind: 'module' as const, name: text(rawModule.name, 'name'), description: '' as const, goal: '' as const, chapters, origin };
  });
  if (children > 256 || referencedSources.size !== citedSourceIds.length || citedSourceIds.some(sourceId => !referencedSources.has(sourceId)))
    throw invalid('La proposition S3 dépasse les limites du stockage ou ses sources citées ne correspondent pas aux attestations.');

  const noticeCodes = new Set(['COURSE_LEVEL_PRESERVED', 'SECTIONS_PARTIAL', 'SECTION_FROM_CHAPTER', 'NO_NOTIONS_PROPOSED', 'NO_TAGS_PROPOSED', 'NO_LINKS_PROPOSED',
    'S3_WARNING', 'S3_UNUSABLE_SOURCE']);
  if (!Array.isArray(input.notices) || input.notices.length > 64) throw invalid('Les avis de la proposition S3 sont invalides.');
  const notices = input.notices.map(raw => {
    if (!record(raw) || typeof raw.code !== 'string' || !noticeCodes.has(raw.code) || typeof raw.message !== 'string' || !raw.message.trim() || raw.message.length > 4_000 ||
      Object.keys(raw).some(key => !['code', 'message', 'sourceId', 's3Code'].includes(key)) ||
      (raw.sourceId !== undefined && (!uuid(raw.sourceId) || !corpus.has(raw.sourceId))) ||
      (raw.s3Code !== undefined && (typeof raw.s3Code !== 'string' || !raw.s3Code || raw.s3Code.length > 160)))
      throw invalid('Un avis de la proposition S3 est invalide.');
    return { code: raw.code, message: raw.message.normalize('NFC').trim(),
      ...(raw.sourceId === undefined ? {} : { sourceId: raw.sourceId }), ...(raw.s3Code === undefined ? {} : { s3Code: raw.s3Code }) };
  });
  const candidate = {
    schemaVersion: 1 as const, candidateKind: 's3-course-adoption' as const, automatic: false as const, requiresExplicitApplication: true as const,
    preview,
    course: { ...course, levelAction: 'preserve' as const },
    title, corpusSourceIds, sourceVersions, citedSourceIds, modules, notions: [] as [], tags: [] as [], links: [] as [], notices,
  } as S3CourseAdoptionCandidate;
  const payloadHash = createHash('sha256').update(JSON.stringify({ courseId: candidate.course.id, candidate })).digest('hex');
  return { candidate, payloadHash };
}

function typeForParent(courseId: string, parentId: string, nodes: StructureNode[]): StructureKind | undefined {
  if (parentId === courseId) return 'module';
  const parent = nodes.find(node => node.id === parentId);
  return parent?.kind === 'module' ? 'chapter' : parent?.kind === 'chapter' ? 'section' : undefined;
}

function decodeNode(node: unknown): node is Omit<StructureNode, 'revision'> & { revision?: number } {
  return record(node) && uuid(node.id) && uuid(node.parentId) && kind(node.kind) &&
    typeof node.name === 'string' && Boolean(node.name.trim()) && typeof node.description === 'string' &&
    typeof node.goal === 'string' && (node.kind !== 'section' || node.goal === '') &&
    Number.isSafeInteger(node.position) && Number(node.position) >= 0 &&
    (node.revision === undefined || (Number.isSafeInteger(node.revision) && Number(node.revision) >= 1)) &&
    (node.origin === undefined || (decodeOrigin(node.origin) && originMatchesKind({ kind: node.kind, origin: node.origin })));
}

function decodeOrigin(value: unknown): value is StructureOrigin {
  if (!record(value) || !enumString(value.targetLevel, targetLevels) || !Array.isArray(value.refs)) return false;
  const refs = value.refs.every(ref => record(ref) && uuid(ref.sourceId) && typeof ref.sourceName === 'string' && typeof ref.blockId === 'string' &&
    (ref.preparedVersion === undefined || version(ref.preparedVersion)) &&
    (ref.page === undefined || (Number.isSafeInteger(ref.page) && Number(ref.page) > 0)));
  if (!refs) return false;
  if(value.kind==='local-topic-skeleton')return value.refs.length===0&&(exact(value,['kind','targetLevel','refs'])||
    (exact(value,['kind','targetLevel','refs','generation'])&&value.generation==='model'));
  if (value.kind === 'course-plan-draft')
    return uuid(value.draftId) && value.proposalKind === 'deterministic-preview' && enumString(value.basis, originBases);
  if (value.kind !== 's3-learning-plan' || !readS3StructurePreview(value) || !identifier(value.planModuleId) ||
    !value.refs.every(ref => record(ref) && version(ref.preparedVersion))) return false;
  // Modules carry no block or evidence; generated chapters disclose the absence of evidence; attested nodes keep at least one ref.
  if (value.provenanceKind === 'module') return value.planBlockId === undefined && value.refs.length === 0;
  if (value.provenanceKind === 'generated') return identifier(value.planBlockId) && value.refs.length === 0;
  return value.provenanceKind === 'source' && identifier(value.planBlockId) && value.refs.length > 0;
}

function originMatchesKind(node: { kind: StructureKind; origin?: StructureOrigin }) {
  if(node.origin?.kind==='local-topic-skeleton')return node.kind!=='section';
  if (node.origin?.kind !== 's3-learning-plan') return true;
  const provenance = node.origin.provenanceKind;
  return node.kind === 'module' ? provenance === 'module' : node.kind === 'chapter' ? provenance !== 'module' : provenance === 'source';
}

function decodeAppliedDraft(value: unknown): value is AppliedDraft {
  return record(value) && typeof value.requestHash === 'string' && /^[a-f0-9]{64}$/.test(value.requestHash) &&
    typeof value.draftTitle === 'string' && Number.isSafeInteger(value.structureRevision) && Number(value.structureRevision) >= 1 &&
    Array.isArray(value.nodeIds) && value.nodeIds.every(uuid);
}

function decodeAppliedS3Candidate(value: unknown): value is AppliedS3Candidate {
  return record(value) && version(value.payloadHash) && typeof value.title === 'string' &&
    Number.isSafeInteger(value.courseRevision) && Number(value.courseRevision) >= 1 &&
    Number.isSafeInteger(value.structureRevision) && Number(value.structureRevision) >= 1 &&
    Array.isArray(value.nodeIds) && value.nodeIds.every(uuid);
}

function flatten(nodes: StructureNode[], courseId: string) {
  const groups = new Map<string, StructureNode[]>();
  for (const node of nodes) {
    const group = groups.get(node.parentId) ?? [];
    group.push(node);
    groups.set(node.parentId, group);
  }
  for (const group of groups.values()) group.sort((a, b) => a.position - b.position);
  const out: StructureNode[] = [];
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
  dataDir: string, requireCourse: (domainId: string, courseId: string) => Promise<unknown>,
  resolveReferences: (sourceId: string, blockIds: readonly string[]) => Promise<TrustedStructureOriginRef[]>,
) {
  await ensurePrivateDir(dataDir);
  const dir = join(await realpath(dataDir), 'course-structure');
  await ensurePrivateDir(dir);

  async function scope(domainId: string, courseId: string) {
    if (!uuid(domainId) || !uuid(courseId)) throw missing();
    await requireCourse(domainId, courseId);
    return join(dir, domainId + '-' + courseId + '.json');
  }

  async function read(snapshot: string, courseId: string): Promise<StructureSnapshot> {
    try {
      const file = await open(snapshot, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
          throw new Error('Le fichier de structure Knowledge doit être privé.');
        const value: unknown = JSON.parse(await file.readFile('utf8'));
        if (!record(value) || ![1, 2, 3, 4].includes(Number(value.schemaVersion)) || !Array.isArray(value.nodes) || !value.nodes.every(decodeNode))
          throw new Error('Le fichier de structure Knowledge est invalide.');
        const nodes = flatten(value.nodes.map(node => ({ ...node, revision: node.revision ?? 1 })), courseId);
        if (value.schemaVersion === 1) return { structureRevision: 0, nodes, appliedDrafts: {}, appliedS3Candidates: {} };
        if (!Number.isSafeInteger(value.structureRevision) || Number(value.structureRevision) < 0 || !record(value.appliedDrafts) ||
          Object.entries(value.appliedDrafts).some(([key, application]) => !uuid(key) || !decodeAppliedDraft(application)))
          throw new Error('Le fichier de structure Knowledge est invalide.');
        if (value.schemaVersion === 2) return { structureRevision: Number(value.structureRevision), nodes,
          appliedDrafts: value.appliedDrafts as Record<string, AppliedDraft>, appliedS3Candidates: {} };
        if (!record(value.appliedS3Candidates) || Object.entries(value.appliedS3Candidates)
          .some(([key, application]) => !version(key) || !decodeAppliedS3Candidate(application) || key !== application.payloadHash))
          throw new Error('Le fichier de structure Knowledge est invalide.');
        return { structureRevision: Number(value.structureRevision), nodes, appliedDrafts: value.appliedDrafts as Record<string, AppliedDraft>,
          appliedS3Candidates: value.appliedS3Candidates as Record<string, AppliedS3Candidate> };
      } finally {
        await file.close();
      }
    } catch (error) {
      if (record(error) && error.code === 'ENOENT') return { structureRevision: 0, nodes: [], appliedDrafts: {}, appliedS3Candidates: {} };
      throw error;
    }
  }

  async function persist(snapshot: string, state: StructureSnapshot) {
    const temp = join(dir, '.structure-' + randomUUID());
    try {
      const file = await open(temp, 'wx', 0o600);
      try {
        // Keep files without S3 data readable by the previous (schema 2) reader; S3 adoptions require schema 3.
        const { appliedS3Candidates, ...legacy } = state;
        const s3 = Object.keys(appliedS3Candidates).length > 0 || state.nodes.some(node => node.origin?.kind === 's3-learning-plan');
        const topic=state.nodes.some(node=>node.origin?.kind==='local-topic-skeleton');
        await file.writeFile(JSON.stringify(topic?{ schemaVersion: 4, ...state }:s3?{ schemaVersion: 3, ...state }:{ schemaVersion: 2, ...legacy }));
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
    mutate: (state: StructureSnapshot) => Promise<{ value: T; changed: boolean }> | { value: T; changed: boolean },
  ): Promise<T> {
    const snapshot = await scope(domainId, courseId);
    // Share the single pilot process's queue between stores for the same course.
    const pending = (writes.get(snapshot) ?? Promise.resolve()).then(async () => {
      const state = await read(snapshot, courseId);
      const { value, changed } = await mutate(state);
      if (changed) { state.structureRevision++; await persist(snapshot, state); }
      return value;
    });
    const tail = pending.then(() => undefined, () => undefined);
    writes.set(snapshot, tail);
    try { return await pending; }
    finally { if (writes.get(snapshot) === tail) writes.delete(snapshot); }
  }

  /** Serialises a mutation behind the queues of two course snapshots (sorted to avoid lock-order inversions). */
  async function locked<T>(snapshots: string[], run: () => Promise<T>): Promise<T> {
    const keys = [...new Set(snapshots)].sort();
    const pending = Promise.all(keys.map(key => writes.get(key) ?? Promise.resolve())).then(run);
    const tail = pending.then(() => undefined, () => undefined);
    for (const key of keys) writes.set(key, tail);
    try { return await pending; }
    finally { for (const key of keys) if (writes.get(key) === tail) writes.delete(key); }
  }

  function find(nodes: StructureNode[], id: string) {
    const index = uuid(id) ? nodes.findIndex(node => node.id === id) : -1;
    const node = nodes[index];
    if (!node) throw nodeMissing();
    return { node, index };
  }

  return {
    async list(domainId: string, courseId: string) {
      return (await read(await scope(domainId, courseId), courseId)).nodes;
    },
    async snapshot(domainId: string, courseId: string) {
      const state = await read(await scope(domainId, courseId), courseId);
      return { nodes: state.nodes, structureRevision: state.structureRevision };
    },
    async create(domainId: string, courseId: string, input: unknown) {
      const fields = readNew(input);
      return await write(domainId, courseId, ({ nodes }) => {
        if (typeForParent(courseId, fields.parentId, nodes) !== fields.kind) throw invalidParent();
        const position = nodes.filter(node => node.parentId === fields.parentId).length;
        const node: StructureNode = { id: randomUUID(), ...fields, position, revision: 1 };
        nodes.push(node);
        return { value: node, changed: true };
      });
    },
    async get(domainId: string, courseId: string, id: string) {
      return find((await read(await scope(domainId, courseId), courseId)).nodes, id).node;
    },
    async update(domainId: string, courseId: string, id: string, input: unknown) {
      const { fields, expectedRevision } = readPatch(input);
      return await write(domainId, courseId, ({ nodes }) => {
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
    /**
     * E1-US08: removes a module, chapter or section with all its descendants. Remaining siblings close the gap.
     * The notions of removed sections stay in their files but are unreachable; callers hold the move gate.
     */
    async removeSubtree(domainId: string, courseId: string, nodeId: string, expectedStructureRevision: number) {
      return await write(domainId, courseId, state => {
        if (state.structureRevision !== expectedStructureRevision) throw deleteConflict();
        const { node } = find(state.nodes, nodeId);
        const ids = new Set([node.id]);
        for (let grew = true; grew;) {
          grew = false;
          for (const other of state.nodes) if (!ids.has(other.id) && ids.has(other.parentId)) { ids.add(other.id); grew = true; }
        }
        const removed = state.nodes.filter(other => ids.has(other.id));
        state.nodes = state.nodes.filter(other => !ids.has(other.id));
        for (const sibling of state.nodes) if (sibling.parentId === node.parentId && sibling.position > node.position) sibling.position--;
        return { value: { node, removed, structureRevision: state.structureRevision + 1 }, changed: true };
      });
    },
    async moveWithinCourse(domainId:string,courseId:string,input:unknown){
      const command=readMove(input);
      return await write(domainId,courseId,state=>{
        if(state.structureRevision!==command.revision)throw moveConflict();
        const {nodes}=state;
        const {node,index}=find(nodes,command.nodeId);
        if(node.kind==='module'||command.destinationId===node.parentId||command.destinationId===node.id||
          typeForParent(courseId,command.destinationId,nodes)!==node.kind)throw invalidParent();
        const destination=nodes.filter(other=>other.parentId===command.destinationId);
        const name=command.name??node.name;
        if(destination.some(other=>moveNameKey(other.name)===moveNameKey(name)))throw moveDuplicate();
        const parentId=node.parentId;
        for(const sibling of nodes)if(sibling.parentId===parentId&&sibling.position>node.position)sibling.position--;
        const moved={...node,name,parentId:command.destinationId,position:destination.length,revision:node.revision+1};
        nodes[index]=moved;
        const flat=flatten(nodes,courseId);
        return {value:{node:moved,nodes:flat,structureRevision:state.structureRevision+1},changed:true};
      });
    },
    /**
     * E1-US07: moves a module, chapter or section with its descendants to a parent of another course (possibly of
     * another domain). Node IDs are kept. The destination snapshot is written and synced before the origin loses the
     * nodes; with `recover`, a subtree already present at the destination is only removed from the origin.
     * `requireCourse` is not called for the origin on recovery, the move journal being the authority.
     */
    async relocateSubtree(from: { domainId: string; courseId: string }, nodeId: string,
      to: { domainId: string; courseId: string; parentId: string },
      options: { expectedStructureRevision?: number; name?: string; recover?: boolean }) {
      if (from.domainId === to.domainId && from.courseId === to.courseId) throw invalidParent();
      const source = options.recover ? (uuid(from.domainId) && uuid(from.courseId) ? join(dir, from.domainId + '-' + from.courseId + '.json') : '')
        : await scope(from.domainId, from.courseId);
      if (!source) throw missing();
      const target = await scope(to.domainId, to.courseId);
      return await locked([source, target], async () => {
        const origin = await read(source, from.courseId), destination = await read(target, to.courseId);
        const already = destination.nodes.find(node => node.id === nodeId);
        const root = origin.nodes.find(node => node.id === nodeId);
        const descendants = (nodes: StructureNode[], id: string) => {
          const ids = new Set([id]);
          for (let grew = true; grew;) {
            grew = false;
            for (const node of nodes) if (!ids.has(node.id) && ids.has(node.parentId)) { ids.add(node.id); grew = true; }
          }
          return ids;
        };
        const detach = async () => {
          if (!root) return;
          const ids = descendants(origin.nodes, root.id);
          origin.nodes = origin.nodes.filter(node => !ids.has(node.id));
          for (const sibling of origin.nodes) if (sibling.parentId === root.parentId && sibling.position > root.position) sibling.position--;
          origin.nodes = flatten(origin.nodes, from.courseId);
          origin.structureRevision++;
          await persist(source, origin);
        };
        if (already && options.recover) {
          await detach();
          return { node: already, nodes: destination.nodes, structureRevision: destination.structureRevision };
        }
        if (!root || already) throw nodeMissing();
        if (!options.recover && origin.structureRevision !== options.expectedStructureRevision) throw moveConflict();
        if (typeForParent(to.courseId, to.parentId, destination.nodes) !== root.kind) throw invalidParent();
        const name = options.name ?? root.name;
        const siblings = destination.nodes.filter(node => node.parentId === to.parentId);
        if (siblings.some(other => moveNameKey(other.name) === moveNameKey(name))) throw moveDuplicate();
        const ids = descendants(origin.nodes, root.id);
        const moved = { ...root, name, parentId: to.parentId, position: siblings.length, revision: root.revision + 1 };
        destination.nodes.push(moved, ...origin.nodes.filter(node => ids.has(node.id) && node.id !== root.id));
        destination.nodes = flatten(destination.nodes, to.courseId);
        destination.structureRevision++;
        await persist(target, destination);
        // The destination must hold the subtree before the origin loses it.
        await syncDirectory(dir);
        await detach();
        return { node: moved, nodes: destination.nodes, structureRevision: destination.structureRevision };
      });
    },
    /**
     * E1-US07: after a course moved to another domain, carries its structure snapshot to the new domain key (new
     * file synced first, then the old one removed). The origin is not checked against the course store, the move
     * journal being the authority. Idempotent for crash recovery.
     */
    async relocateCourse(fromDomainId: string, courseId: string, toDomainId: string) {
      if (![fromDomainId, courseId, toDomainId].every(uuid)) throw missing();
      const source = join(dir, fromDomainId + '-' + courseId + '.json'), target = await scope(toDomainId, courseId);
      if (source === target) return 0;
      return await locked([source, target], async () => {
        let raw: Buffer | null = null;
        try { raw = await readFile(source); }
        catch (error) { if (!(record(error) && error.code === 'ENOENT')) throw error; }
        if (!raw) return 0;
        await read(source, courseId); // Refuse to carry an unreadable snapshot.
        let existing: Buffer | null = null;
        try { existing = await readFile(target); }
        catch (error) { if (!(record(error) && error.code === 'ENOENT')) throw error; }
        if (!existing) {
          const temp = join(dir, '.structure-' + randomUUID());
          try {
            const file = await open(temp, 'wx', 0o600);
            try { await file.writeFile(raw); await file.sync(); }
            finally { await file.close(); }
            await rename(temp, target);
          } finally { await rm(temp, { force: true }); }
          await syncDirectory(dir);
        } else if (!existing.equals(raw)) throw new Error('La structure d’un cours déplacé existe à deux emplacements différents.');
        await rm(source, { force: true });
        return 1;
      });
    },
    async reorder(domainId: string, courseId: string, input: unknown) {
      const { parentId, order, expectedOrder } = readOrder(input);
      return await write(domainId, courseId, ({ nodes }) => {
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
    /** Explicit storage-only application. No route or background flow invokes this method. */
    async applyS3Candidate(domainId: string, courseId: string, input: unknown) {
      const { candidate, payloadHash } = readS3Candidate(input);
      if (candidate.course.id !== courseId) throw invalid('Cette proposition S3 appartient à un autre cours.');
      return await write(domainId, courseId, async state => {
        const previous = state.appliedS3Candidates[payloadHash];
        if (previous) {
          const nodes = previous.nodeIds.map(id => state.nodes.find(node => node.id === id));
          if (nodes.some(node => !node)) throw new ApiError(409, 'S3_APPLIED_STRUCTURE_CHANGED', 'La structure ajoutée par cette proposition S3 a été modifiée.');
          return { value: { nodes: nodes as StructureNode[], structureRevision: previous.structureRevision, replayed: true }, changed: false };
        }
        if (state.structureRevision !== candidate.course.expectedStructureRevision) throw staleStructure();

        const expectedVersions = new Map(candidate.sourceVersions.map(entry => [entry.sourceId, entry.preparedVersion]));
        const requestedBySource = new Map<string, Set<string>>();
        for (const module of candidate.modules) for (const chapter of module.chapters) {
          const provenances = [chapter.origin.provenance, ...chapter.sections.map(section => section.origin.provenance)];
          for (const provenance of provenances) if (provenance.kind === 'source') for (const ref of provenance.refs) {
            const blockIds = requestedBySource.get(ref.sourceId) ?? new Set<string>();
            blockIds.add(ref.blockId);
            requestedBySource.set(ref.sourceId, blockIds);
          }
        }
        const trusted = new Map<string, TrustedStructureOriginRef>();
        for (const [sourceId, blockIds] of requestedBySource) {
          let resolved: TrustedStructureOriginRef[];
          try { resolved = await resolveReferences(sourceId, [...blockIds]); }
          catch { throw staleS3Source(); }
          if (!Array.isArray(resolved) || resolved.length !== blockIds.size) throw staleS3Source();
          for (const reference of resolved) {
            const key = sourceId + '\u0000' + reference.blockId;
            if (reference.sourceId !== sourceId || !blockIds.has(reference.blockId) || trusted.has(key) ||
              typeof reference.sourceName !== 'string' || !reference.sourceName.trim() || reference.sourceName.length > 180 ||
              reference.preparedVersion !== expectedVersions.get(sourceId) ||
              (reference.page !== undefined && (!Number.isSafeInteger(reference.page) || reference.page < 1))) throw staleS3Source();
            trusted.set(key, { sourceId, sourceName: reference.sourceName.normalize('NFC').trim(), blockId: reference.blockId,
              preparedVersion: reference.preparedVersion, ...(reference.page === undefined ? {} : { page: reference.page }) });
          }
        }

        // This is the last asynchronous check before the atomically published structure file.
        // Fail closed: the S3 adoption is bound to the exact course revision and level it was prepared for.
        const currentCourse = await requireCourse(domainId, courseId);
        if (!record(currentCourse) || currentCourse.id !== courseId || currentCourse.revision !== candidate.course.expectedRevision ||
          currentCourse.level !== candidate.course.currentLevel) throw staleS3Course();
        const canonical = (refs: readonly TrustedStructureOriginRef[]) => refs.map(ref => {
          const resolved = trusted.get(ref.sourceId + '\u0000' + ref.blockId);
          if (!resolved) throw staleS3Source();
          return resolved;
        });
        const baseOrigin = (origin: { targetLevel: S3StructureOrigin['targetLevel']; planModuleId: string }) => ({
          kind: 's3-learning-plan' as const,...candidate.preview,targetLevel: origin.targetLevel, planModuleId: origin.planModuleId,
        });
        const created: StructureNode[] = [];
        let modulePosition = state.nodes.filter(node => node.parentId === courseId).length;
        for (const module of candidate.modules) {
          const moduleId = randomUUID();
          const moduleNode: StructureNode = { id: moduleId, parentId: courseId, kind: 'module', name: module.name, description: '', goal: '',
            position: modulePosition++, revision: 1,
            origin: { ...baseOrigin(module.origin), provenanceKind: 'module', refs: [] } };
          state.nodes.push(moduleNode); created.push(moduleNode);
          let chapterPosition = 0;
          for (const chapter of module.chapters) {
            const chapterId = randomUUID();
            const chapterRefs = chapter.origin.provenance.kind === 'source' ? canonical(chapter.origin.provenance.refs) : [];
            const chapterNode: StructureNode = { id: chapterId, parentId: moduleId, kind: 'chapter', name: chapter.name,
              description: chapter.description, goal: '', position: chapterPosition++, revision: 1,
              origin: { ...baseOrigin(chapter.origin), planBlockId: chapter.origin.planBlockId,
                provenanceKind: chapter.origin.provenance.kind, refs: chapterRefs } };
            state.nodes.push(chapterNode); created.push(chapterNode);
            let sectionPosition = 0;
            for (const section of chapter.sections) {
              const sectionNode: StructureNode = { id: randomUUID(), parentId: chapterId, kind: 'section', name: section.name,
                description: '', goal: '', position: sectionPosition++, revision: 1,
                origin: { ...baseOrigin(section.origin), planBlockId: section.origin.planBlockId, provenanceKind: 'source',
                  refs: canonical(section.origin.provenance.refs) } };
              state.nodes.push(sectionNode); created.push(sectionNode);
            }
          }
        }
        const appliedRevision = state.structureRevision + 1;
        state.appliedS3Candidates[payloadHash] = { payloadHash, title: candidate.title,
          courseRevision: candidate.course.expectedRevision, structureRevision: appliedRevision, nodeIds: created.map(node => node.id) };
        return { value: { nodes: created, structureRevision: appliedRevision, replayed: false }, changed: true };
      });
    },
    async applyTopicSkeleton(domainId:string,courseId:string,input:unknown) {
      const draft=readTopicSkeleton(input);
      if(draft.courseId!==courseId)throw invalid('Ce plan appartient à un autre cours.');
      return await write(domainId,courseId,async state=>{
        const prior=state.appliedDrafts[draft.applicationId];
        if(prior){
          if(prior.requestHash!==draft.requestHash)throw duplicateApplication();
          const nodes=prior.nodeIds.map(id=>state.nodes.find(node=>node.id===id));
          if(nodes.some(node=>!node))throw appliedMoved();
          return {value:{nodes:nodes as StructureNode[],structureRevision:prior.structureRevision,replayed:true},changed:false};
        }
        if(state.structureRevision!==draft.expectedStructureRevision)throw staleStructure();
        const course=await requireCourse(domainId,courseId);
        if(!record(course)||course.id!==courseId||course.revision!==draft.courseRevision)
          throw new ApiError(409,'TOPIC_COURSE_CHANGED','Le cours a changé depuis cet aperçu. Prépare un aperçu à jour.');
        const nodes:StructureNode[]=[];
        const origin:TopicStructureOrigin={kind:'local-topic-skeleton',targetLevel:draft.targetLevel,refs:[],
          ...(draft.generation?{generation:draft.generation}:{})};
        let position=state.nodes.filter(node=>node.parentId===courseId).length;
        for(const module of draft.modules){
          const id=randomUUID();
          nodes.push({id,parentId:courseId,kind:'module',name:module.name,description:'',goal:'',position:position++,revision:1,origin});
          module.chapters.forEach((chapter,index)=>nodes.push({id:randomUUID(),parentId:id,kind:'chapter',name:chapter.name,
            description:chapter.description,goal:'',position:index,revision:1,origin}));
        }
        state.nodes.push(...nodes);
        const structureRevision=state.structureRevision+1;
        state.appliedDrafts[draft.applicationId]={requestHash:draft.requestHash,draftTitle:draft.title,structureRevision,nodeIds:nodes.map(node=>node.id)};
        return {value:{nodes,structureRevision,replayed:false},changed:true};
      });
    },

    async applyDraft(domainId: string, courseId: string, input: unknown) {
      const application = readApplication(input);
      if (application.draft.courseId !== courseId) throw invalid('Ce brouillon appartient à un autre cours.');
      return await write(domainId, courseId, async state => {
        const previous = state.appliedDrafts[application.applicationId];
        if (previous) {
          if (previous.requestHash !== application.requestHash) throw duplicateApplication();
          const nodes = previous.nodeIds.map(id => state.nodes.find(node => node.id === id));
          if (nodes.some(node => !node)) throw appliedMoved();
          return { value: { nodes: nodes as StructureNode[], structureRevision: previous.structureRevision, replayed: true }, changed: false };
        }
        if (state.structureRevision !== application.expectedStructureRevision) throw staleStructure();
        const submittedRefs = application.draft.modules.flatMap(module => [...module.refs, ...module.items.flatMap(item => item.refs)]);
        const requestedBySource = new Map<string, Set<string>>();
        for (const ref of submittedRefs) {
          const blockIds = requestedBySource.get(ref.sourceId) ?? new Set<string>();
          blockIds.add(ref.blockId);
          requestedBySource.set(ref.sourceId, blockIds);
        }
        const trusted = new Map<string, TrustedStructureOriginRef>();
        for (const [sourceId, blockIds] of requestedBySource) {
          let resolved: TrustedStructureOriginRef[];
          try { resolved = await resolveReferences(sourceId, [...blockIds]); }
          catch { throw unavailableReference(); }
          if (!Array.isArray(resolved) || resolved.length !== blockIds.size) throw mismatchedReference();
          let preparedVersion: string | undefined;
          for (const reference of resolved) {
            if (reference.sourceId !== sourceId || !blockIds.has(reference.blockId) || trusted.has(sourceId + '\u0000' + reference.blockId) ||
              typeof reference.sourceName !== 'string' || !reference.sourceName.trim() || reference.sourceName.length > 180 ||
              !/^[a-f0-9]{64}$/.test(reference.preparedVersion) ||
              (reference.page !== undefined && (!Number.isSafeInteger(reference.page) || reference.page < 1)) ||
              (preparedVersion !== undefined && preparedVersion !== reference.preparedVersion)) throw mismatchedReference();
            preparedVersion = reference.preparedVersion;
            trusted.set(sourceId + '\u0000' + reference.blockId, {
              sourceId, sourceName: reference.sourceName.normalize('NFC').trim(), blockId: reference.blockId,
              preparedVersion: reference.preparedVersion, ...(reference.page === undefined ? {} : { page: reference.page }),
            });
          }
        }
        const canonical = (refs: StructureOriginRef[]) => {
          const seen = new Set<string>();
          return refs.flatMap(ref => {
            const key = ref.sourceId + '\u0000' + ref.blockId;
            if (seen.has(key)) return [];
            seen.add(key);
            const reference = trusted.get(key);
            if (!reference) throw mismatchedReference();
            return [reference];
          });
        };
        const created: StructureNode[] = [];
        const targetLevel = application.draft.targetLevel as StructureOrigin['targetLevel'];
        for (const module of application.draft.modules) {
          const moduleId = randomUUID();
          const inheritedRefs = canonical(module.refs.length ? module.refs : module.items.flatMap(item => item.refs));
          const moduleNode: StructureNode = { id: moduleId, parentId: courseId, kind: 'module', name: module.title,
            description: module.description, goal: '', position: state.nodes.filter(node => node.parentId === courseId).length, revision: 1,
            origin: { kind: 'course-plan-draft', draftId: application.applicationId, proposalKind: 'deterministic-preview', targetLevel,
              basis: module.basis, refs: inheritedRefs } };
          state.nodes.push(moduleNode); created.push(moduleNode);
          for (const item of module.items) {
            const chapterNode: StructureNode = { id: randomUUID(), parentId: moduleId, kind: 'chapter', name: item.title,
              description: item.description, goal: '', position: state.nodes.filter(node => node.parentId === moduleId).length, revision: 1,
              origin: { kind: 'course-plan-draft', draftId: application.applicationId, proposalKind: 'deterministic-preview', targetLevel,
                basis: item.basis, refs: canonical(item.refs) } };
            state.nodes.push(chapterNode); created.push(chapterNode);
          }
        }
        const appliedRevision = state.structureRevision + 1;
        state.appliedDrafts[application.applicationId] = { requestHash: application.requestHash, draftTitle: application.draft.title,
          structureRevision: appliedRevision, nodeIds: created.map(node => node.id) };
        return { value: { nodes: created, structureRevision: appliedRevision, replayed: false }, changed: true };
      });
    },
  };
}

export type CourseStructureStore = Awaited<ReturnType<typeof makeCourseStructureStore>>;

async function json(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type))
    throw new ApiError(415, 'JSON_REQUIRED', 'Envoie les informations de structure au format JSON.');
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) throw tooLarge();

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
      if (size > limit) { req.pause(); clean(); reject(tooLarge()); }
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
    /^\/api\/domains\/([a-f0-9-]+)\/courses\/([a-f0-9-]+)\/structure(?:\/(order|move|apply-draft|apply-topic|[a-f0-9-]+))?$/.exec(req.url ?? '') ?? [];
  if (!domainId || !courseId) return false;
  if (!action && req.method === 'GET') {
    reply(res, 200, await store.snapshot(domainId, courseId));
    return true;
  }
  if (!action && req.method === 'POST') {
    reply(res, 201, { node: await store.create(domainId, courseId, await json(req)) });
    return true;
  }
  if(action==='move'){
    if(req.method!=='POST')return false;
    reply(res,200,await store.moveWithinCourse(domainId,courseId,await json(req)));
    return true;
  }
  if(action==='apply-topic'){
    if(req.method!=='POST')return false;
    const result=await store.applyTopicSkeleton(domainId,courseId,await json(req));
    reply(res,result.replayed?200:201,result);
    return true;
  }
  if (action === 'apply-draft' && req.method === 'POST') {
    const result = await store.applyDraft(domainId, courseId, await json(req));
    reply(res, result.replayed ? 200 : 201, result);
    return true;
  }
  if (action && action !== 'order' && action !== 'apply-draft' && req.method === 'GET') {
    reply(res, 200, { node: await store.get(domainId, courseId, action) });
    return true;
  }
  if (action && action !== 'order' && action !== 'apply-draft' && req.method === 'PATCH') {
    reply(res, 200, { node: await store.update(domainId, courseId, action, await json(req)) });
    return true;
  }
  if (action === 'order' && req.method === 'PATCH') {
    reply(res, 200, { nodes: await store.reorder(domainId, courseId, await json(req)) });
    return true;
  }
  return false;
}
