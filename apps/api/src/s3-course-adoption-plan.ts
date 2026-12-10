import type { LearningPlanResultV1, LearningPlanTargetLevel } from '@knowledge/s3-learning-plan-contract';

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const versionPattern = /^[a-f0-9]{64}$/u;
const levels = new Set<LearningPlanTargetLevel>(['beginner', 'intermediate', 'advanced', 'expert']);
const maximumModules = 32;
const maximumAdoptedChildren = 256;
const maximumReferences = 64;

export type S3CourseAdoptionPlanErrorCode =
  | 'INVALID_COURSE_CONTEXT'
  | 'INVALID_RESOLVED_SOURCE'
  | 'MISSING_SOURCE_VERSION'
  | 'SOURCE_VERSION_MISMATCH'
  | 'MISSING_SOURCE_BLOCK'
  | 'STORE_LIMIT_EXCEEDED';

export class S3CourseAdoptionPlanError extends Error {
  readonly code: S3CourseAdoptionPlanErrorCode;

  constructor(code: S3CourseAdoptionPlanErrorCode, message: string) {
    super(message);
    this.name = 'S3CourseAdoptionPlanError';
    this.code = code;
  }
}

export type ResolvedS3CourseBlock = Readonly<{
  blockId: string;
  text: string;
  kind?: string;
  page?: number;
}>;

/** Server-owned evidence. A caller must resolve it from the current prepared-source store. */
export type ResolvedS3CourseSource = Readonly<{
  sourceId: string;
  sourceName: string;
  preparedVersion: string;
  blocks: readonly ResolvedS3CourseBlock[];
}>;

export type S3CourseAdoptionContext = Readonly<{
  course: Readonly<{
    id: string;
    revision: number;
    level: LearningPlanTargetLevel;
  }>;
  structureRevision: number;
  /** Server-derived source selection submitted to S3, including sources that could not be prepared. */
  corpusSourceIds: readonly string[];
  /** Prepared versions currently available for sources in the selected corpus. */
  sourceVersions: readonly Readonly<{ sourceId: string; preparedVersion: string }>[];
  /** Current server snapshots. Only chapter citations require a matching entry here. */
  trustedSources: readonly ResolvedS3CourseSource[];
}>;

export type S3CourseAdoptionReference = Readonly<{
  sourceId: string;
  sourceName: string;
  blockId: string;
  preparedVersion: string;
  page?: number;
}>;

export const s3StructurePreview = Object.freeze({
  mock: Object.freeze({proposalKind:'s3-mock-preview',executionMode:'mock',disclosure:'S3 mock — pas une IA'}),
  model: Object.freeze({proposalKind:'s3-model-preview',executionMode:'model',disclosure:'Plan proposé par IA (S3)'}),
} as const);
export type S3StructurePreview=typeof s3StructurePreview[keyof typeof s3StructurePreview];
type S3PlanOrigin = S3StructurePreview & Readonly<{
  kind: 's3-learning-plan';
  targetLevel: LearningPlanTargetLevel;
}>;

export type S3CourseAdoptionSection = Readonly<{
  kind: 'section';
  name: string;
  description: '';
  origin: S3PlanOrigin & Readonly<{
    planModuleId: string;
    planBlockId: string;
    provenance: Readonly<{ kind: 'source'; refs: readonly S3CourseAdoptionReference[] }>;
  }>;
}>;

export type S3CourseAdoptionChapter = Readonly<{
  kind: 'chapter';
  name: string;
  description: string;
  goal: '';
  sections: readonly S3CourseAdoptionSection[];
  origin: S3PlanOrigin & Readonly<{
    planModuleId: string;
    planBlockId: string;
    provenance:
      | Readonly<{ kind: 'source'; refs: readonly S3CourseAdoptionReference[] }>
      | Readonly<{ kind: 'generated'; disclosure: 'generated_without_source'; refs: readonly [] }>;
  }>;
}>;

export type S3CourseAdoptionModule = Readonly<{
  kind: 'module';
  name: string;
  description: '';
  goal: '';
  chapters: readonly S3CourseAdoptionChapter[];
  origin: S3PlanOrigin & Readonly<{ planModuleId: string }>;
}>;

export type S3CourseAdoptionNotice = Readonly<{
  code:
    | 'COURSE_LEVEL_PRESERVED'
    | 'SECTIONS_PARTIAL'
    | 'SECTION_FROM_CHAPTER'
    | 'NO_NOTIONS_PROPOSED'
    | 'NO_TAGS_PROPOSED'
    | 'NO_LINKS_PROPOSED'
    | 'S3_WARNING'
    | 'S3_UNUSABLE_SOURCE';
  message: string;
  sourceId?: string;
  s3Code?: string;
}>;

export type S3CourseAdoptionCandidate = Readonly<{
  schemaVersion: 1;
  candidateKind: 's3-course-adoption';
  automatic: false;
  requiresExplicitApplication: true;
  preview: S3StructurePreview;
  course: Readonly<{
    id: string;
    expectedRevision: number;
    expectedStructureRevision: number;
    currentLevel: LearningPlanTargetLevel;
    targetLevel: LearningPlanTargetLevel;
    levelAction: 'preserve';
  }>;
  title: string;
  corpusSourceIds: readonly string[];
  sourceVersions: readonly Readonly<{ sourceId: string; preparedVersion: string }>[];
  citedSourceIds: readonly string[];
  modules: readonly S3CourseAdoptionModule[];
  notions: readonly [];
  tags: readonly [];
  links: readonly [];
  notices: readonly S3CourseAdoptionNotice[];
}>;

function fail(code: S3CourseAdoptionPlanErrorCode, message: string): never {
  throw new S3CourseAdoptionPlanError(code, message);
}

function storeText(value: string, field: 'name' | 'description'): string {
  const normalized = value.normalize('NFC').trim();
  const maximum = field === 'name' ? 160 : 4_000;
  if (!normalized || normalized.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(normalized) ||
    (field === 'name' && /[\r\n\t]/u.test(normalized)))
    fail('STORE_LIMIT_EXCEEDED', `S3 ${field} cannot be represented by the course-structure store without changing it.`);
  return normalized;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

const baseOrigin = (targetLevel: LearningPlanTargetLevel, preview: S3StructurePreview): S3PlanOrigin => ({
  kind: 's3-learning-plan', ...preview, targetLevel,
});

/**
 * Projects an already validated S3 v1 result into a detached, immutable candidate.
 * It neither applies nor persists anything. The caller derives corpusSourceIds from
 * the server-owned course selection (never from the S3 result or a client payload),
 * then resolves current prepared versions/snapshots from the prepared-source store.
 * Only chapter citations require and may consume trustedSources evidence.
 */
export function buildS3CourseAdoptionCandidate(
  result: LearningPlanResultV1,
  context: S3CourseAdoptionContext,
  mode: keyof typeof s3StructurePreview = 'mock',
): S3CourseAdoptionCandidate {
  if (!uuidPattern.test(context.course.id) || !Number.isSafeInteger(context.course.revision) || context.course.revision < 1 ||
    !Number.isSafeInteger(context.structureRevision) || context.structureRevision < 0 || !levels.has(context.course.level))
    fail('INVALID_COURSE_CONTEXT', 'The course identity, revisions and current level must come from the current server state.');
  if (!levels.has(result.targetLevel))
    fail('INVALID_COURSE_CONTEXT', 'The S3 target level is not supported by the course structure.');
  if (result.modules.length > maximumModules)
    fail('STORE_LIMIT_EXCEEDED', `At most ${maximumModules} modules can be adopted at once.`);

  const corpus = new Set<string>();
  if (!context.corpusSourceIds.length || context.corpusSourceIds.length > 64)
    fail('INVALID_RESOLVED_SOURCE', 'The selected Knowledge corpus must contain between 1 and 64 sources.');
  for (const sourceId of context.corpusSourceIds) {
    if (!uuidPattern.test(sourceId) || corpus.has(sourceId))
      fail('INVALID_RESOLVED_SOURCE', 'The selected Knowledge corpus must contain distinct server-owned source IDs.');
    corpus.add(sourceId);
  }

  const expectedVersions = new Map<string, string>();
  if (context.sourceVersions.length > 64)
    fail('INVALID_RESOLVED_SOURCE', 'The adoption evidence must retain the bounded source-version set used by S3.');
  for (const entry of context.sourceVersions) {
    if (!corpus.has(entry.sourceId) || !versionPattern.test(entry.preparedVersion) || expectedVersions.has(entry.sourceId))
      fail('INVALID_RESOLVED_SOURCE', 'Source versions must contain distinct Knowledge source IDs and prepared hashes.');
    expectedVersions.set(entry.sourceId, entry.preparedVersion);
  }
  const citedSourceIds = new Set<string>();
  for (const module of result.modules) for (const block of module.blocks) {
    if (block.provenance.kind === 'source') for (const reference of block.provenance.references)
      citedSourceIds.add(reference.sourceId);
  }
  for (const sourceId of citedSourceIds) {
    if (!corpus.has(sourceId))
      fail('INVALID_RESOLVED_SOURCE', 'A chapter citation refers to a source outside the server-selected corpus.');
    if (!expectedVersions.has(sourceId)) fail('MISSING_SOURCE_VERSION', `S3 source ${sourceId} has no retained prepared version.`);
  }
  for (const warning of result.warnings)
    if (warning.sourceId !== undefined && !corpus.has(warning.sourceId))
      fail('INVALID_RESOLVED_SOURCE', 'An S3 warning refers to a source outside the server-selected corpus.');
  for (const unusable of result.unusableSources)
    if (!corpus.has(unusable.sourceId))
      fail('INVALID_RESOLVED_SOURCE', 'An S3 unusable-source notice refers to a source outside the server-selected corpus.');

  const trusted = new Map<string, { source: ResolvedS3CourseSource; blocks: Map<string, ResolvedS3CourseBlock> }>();
  for (const source of context.trustedSources) {
    const expected = expectedVersions.get(source.sourceId);
    if (!expected) fail('INVALID_RESOLVED_SOURCE', 'A resolved snapshot is not part of the available prepared corpus.');
    if (trusted.has(source.sourceId) || !uuidPattern.test(source.sourceId) || !versionPattern.test(source.preparedVersion) ||
      !source.sourceName.trim() || source.sourceName.length > 180)
      fail('INVALID_RESOLVED_SOURCE', `Resolved source ${source.sourceId} is malformed or duplicated.`);
    if (source.preparedVersion !== expected)
      fail('SOURCE_VERSION_MISMATCH', `Prepared source ${source.sourceId} changed after the S3 result was produced.`);
    const blocks = new Map<string, ResolvedS3CourseBlock>();
    for (const block of source.blocks) {
      if (!/^b\d{4,}$/u.test(block.blockId) || block.blockId.length > 160 || blocks.has(block.blockId) || typeof block.text !== 'string' ||
        (block.page !== undefined && (!Number.isSafeInteger(block.page) || block.page < 1)))
        fail('INVALID_RESOLVED_SOURCE', `Resolved blocks for ${source.sourceId} are malformed or duplicated.`);
      blocks.set(block.blockId, block);
    }
    trusted.set(source.sourceId, { source, blocks });
  }
  for (const sourceId of citedSourceIds) {
    if (!trusted.has(sourceId)) fail('MISSING_SOURCE_VERSION', `Prepared source ${sourceId} must be resolved again before adoption.`);
  }

  const resolveReferences = (references: ReadonlyArray<{ sourceId: string; blockIds: string[] }>) => {
    if (!references.length)
      fail('INVALID_RESOLVED_SOURCE', 'Source provenance must contain at least one precise reference.');
    const refs: S3CourseAdoptionReference[] = [];
    const sectionRefs: Array<{ ref: S3CourseAdoptionReference; block: ResolvedS3CourseBlock }> = [];
    const seenPairs = new Set<string>();
    for (const reference of references) {
      if (!reference.blockIds.length)
        fail('INVALID_RESOLVED_SOURCE', 'Source provenance references must contain at least one block ID.');
      const current = trusted.get(reference.sourceId);
      if (!current) fail('MISSING_SOURCE_VERSION', `Referenced source ${reference.sourceId} has no resolved prepared version.`);
      for (const blockId of reference.blockIds) {
        const pair = `${reference.sourceId}\u0000${blockId}`;
        if (seenPairs.has(pair))
          fail('INVALID_RESOLVED_SOURCE', 'Source provenance must not repeat a source/block reference pair.');
        seenPairs.add(pair);
        const block = current.blocks.get(blockId);
        if (!block) fail('MISSING_SOURCE_BLOCK', `Referenced block ${reference.sourceId}/${blockId} is absent from the resolved preparation.`);
        const ref: S3CourseAdoptionReference = {
          sourceId: reference.sourceId,
          sourceName: current.source.sourceName.normalize('NFC').trim(),
          blockId,
          preparedVersion: current.source.preparedVersion,
          ...(block.page === undefined ? {} : { page: block.page }),
        };
        refs.push(ref);
        if (block.kind === 'section_title') sectionRefs.push({ ref, block });
      }
    }
    if (refs.length > maximumReferences)
      fail('STORE_LIMIT_EXCEEDED', `A course-structure origin may retain at most ${maximumReferences} precise references.`);
    return { refs, sectionRefs };
  };

  let adoptedChildren = 0;
  let chaptersWithoutSections = 0;
  let chaptersWithChapterSection = 0;
  const chapterSections = new Set<S3CourseAdoptionSection>();
  const preview=s3StructurePreview[mode];
  const origin = baseOrigin(result.targetLevel,preview);
  const modules: S3CourseAdoptionModule[] = result.modules.map(module => {
    const chapters: S3CourseAdoptionChapter[] = module.blocks.map(block => {
      const resolved = block.provenance.kind === 'source' ? resolveReferences(block.provenance.references) : undefined;
      const sections: S3CourseAdoptionSection[] = (resolved?.sectionRefs ?? []).map(({ ref, block: resolvedBlock }) => ({
        kind: 'section', name: storeText(resolvedBlock.text, 'name'), description: '',
        origin: { ...origin, planModuleId: module.moduleId, planBlockId: block.blockId,
          provenance: { kind: 'source', refs: [ref] } },
      }));
      // Real model plans cite paragraphs far more often than section titles. Without a section, the notions the
      // model suggests for this source-backed chapter could never be added, so model mode gives the chapter one
      // section named after it, attested by the chapter's first reference (announced by a notice).
      if (!sections.length && mode === 'model' && resolved && resolved.refs.length > 0) {
        const section: S3CourseAdoptionSection = { kind: 'section', name: storeText(block.title, 'name'), description: '',
          origin: { ...origin, planModuleId: module.moduleId, planBlockId: block.blockId,
            provenance: { kind: 'source', refs: [resolved.refs[0]!] } } };
        sections.push(section);
        chapterSections.add(section);
        chaptersWithChapterSection += 1;
      }
      if (!sections.length) chaptersWithoutSections += 1;
      adoptedChildren += 1 + sections.length;
      return {
        kind: 'chapter', name: storeText(block.title, 'name'), description: storeText(block.learningObjective, 'description'), goal: '', sections,
        origin: { ...origin, planModuleId: module.moduleId, planBlockId: block.blockId,
          provenance: block.provenance.kind === 'source'
            ? { kind: 'source', refs: resolved!.refs }
            : { kind: 'generated', disclosure: 'generated_without_source', refs: [] } },
      };
    });
    return {
      kind: 'module', name: storeText(module.title, 'name'), description: '', goal: '', chapters,
      origin: { ...origin, planModuleId: module.moduleId },
    };
  });
  // The chapter-named sections are a convenience: drop them rather than refuse a plan that fits without them.
  if (adoptedChildren > maximumAdoptedChildren && chaptersWithChapterSection &&
    adoptedChildren - chaptersWithChapterSection <= maximumAdoptedChildren) {
    for (const module of modules) for (const chapter of module.chapters)
      if (chapter.sections.length === 1 && chapterSections.has(chapter.sections[0]!)) (chapter.sections as S3CourseAdoptionSection[]).length = 0;
    adoptedChildren -= chaptersWithChapterSection;
    chaptersWithoutSections += chaptersWithChapterSection;
    chaptersWithChapterSection = 0;
  }
  if (adoptedChildren > maximumAdoptedChildren)
    fail('STORE_LIMIT_EXCEEDED', `At most ${maximumAdoptedChildren} chapters and matched sections can be adopted at once.`);

  const notices: S3CourseAdoptionNotice[] = [];
  if (context.course.level !== result.targetLevel) notices.push({
    code: 'COURSE_LEVEL_PRESERVED',
    message: 'Le niveau cible S3 est conservé dans l’origine ; le niveau actuel du cours ne sera pas modifié implicitement.',
  });
  if (chaptersWithChapterSection) notices.push({
    code: 'SECTION_FROM_CHAPTER',
    message: 'Quand la source citée n’a pas de titre de section, le chapitre reçoit une section du même nom pour accueillir ses notions.',
  });
  if (chaptersWithoutSections) notices.push({
    code: 'SECTIONS_PARTIAL',
    message: chaptersWithChapterSection
      ? 'Les chapitres sans source citée n’ont pas de section.'
      : 'Aucune section n’est inventée : seules les références résolues vers un bloc section_title deviennent des sections.',
  });
  notices.push(
    // S3 v1 may now carry optional, source-bound notions on blocks (validated by the contract), but this
    // apply path never creates notions: the structure store applies modules, chapters and sections only.
    { code: 'NO_NOTIONS_PROPOSED', message: 'Cette proposition S3 n’ajoute aucune notion au cours ; les notions éventuelles ne sont pas intégrées par cette application.' },
    { code: 'NO_TAGS_PROPOSED', message: 'Aucun tag n’est créé ou réutilisé sans correspondance sémantique explicite.' },
    { code: 'NO_LINKS_PROPOSED', message: 'Le contrat S3 v1 ne propose pas de liens simples adoptables.' },
  );
  for (const warning of result.warnings) notices.push({
    code: 'S3_WARNING', message: warning.message, s3Code: warning.code,
    ...(warning.sourceId === undefined ? {} : { sourceId: warning.sourceId }),
  });
  for (const unusable of result.unusableSources) notices.push({
    code: 'S3_UNUSABLE_SOURCE', message: unusable.message, s3Code: unusable.reason, sourceId: unusable.sourceId,
  });

  return freeze<S3CourseAdoptionCandidate>({
    schemaVersion: 1,
    candidateKind: 's3-course-adoption',
    automatic: false,
    requiresExplicitApplication: true,
    preview,
    course: {
      id: context.course.id,
      expectedRevision: context.course.revision,
      expectedStructureRevision: context.structureRevision,
      currentLevel: context.course.level,
      targetLevel: result.targetLevel,
      levelAction: 'preserve',
    },
    title: storeText(result.title, 'name'),
    corpusSourceIds: [...context.corpusSourceIds],
    sourceVersions: context.sourceVersions.map(entry => ({ ...entry })),
    citedSourceIds: [...citedSourceIds],
    modules,
    notions: [], tags: [], links: [], notices,
  });
}
