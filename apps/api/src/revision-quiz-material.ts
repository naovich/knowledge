import type { CourseStructureStore, StructureNode, TrustedStructureOriginRef } from './course-structure.ts';
import type { NotionStore } from './notions.ts';
import { buildRevisionQuizRequestV1 } from './revision-quiz-support.ts';

type QuizCitation = Parameters<typeof buildRevisionQuizRequestV1>[1][number];
type QuizSourceReader = Parameters<typeof buildRevisionQuizRequestV1>[2];

export type RevisionQuizMaterial = Awaited<ReturnType<typeof buildRevisionQuizRequestV1>>;
export type RevisionQuizMaterialPick = { sourceId: string; blockId: string };
export type RevisionQuizMaterialInput = {
  domainId: string; courseId: string; sectionId: string; notionId: string;
  picks: readonly RevisionQuizMaterialPick[];
};
export type RevisionQuizMaterialStores = {
  notions: Pick<NotionStore, 'get'>;
  structure: Pick<CourseStructureStore, 'get'>;
  sources: QuizSourceReader;
};
export type RevisionQuizMaterialErrorCode =
  | 'INVALID_SCOPE' | 'INVALID_PICKS' | 'DUPLICATE_PICK'
  | 'NOTION_NOT_FOUND' | 'SECTION_NOT_FOUND' | 'INVALID_SECTION'
  | 'UNATTESTED_SECTION' | 'UNATTESTED_REF';

export class RevisionQuizMaterialError extends Error {
  readonly code: RevisionQuizMaterialErrorCode;
  constructor(code: RevisionQuizMaterialErrorCode, message: string) {
    super(message);
    this.name = 'RevisionQuizMaterialError';
    this.code = code;
  }
}

function fail(code: RevisionQuizMaterialErrorCode, message: string): never {
  throw new RevisionQuizMaterialError(code, message);
}
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.trim() === v;

function readScope(raw: unknown) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    fail('INVALID_SCOPE', 'Quiz material input must be an object.');
  const obj = raw as Record<string, unknown>;
  const { domainId, courseId, sectionId, notionId } = obj;
  if (Object.keys(obj).sort().join(',') !== 'courseId,domainId,notionId,picks,sectionId') fail('INVALID_SCOPE', 'Unexpected quiz material fields.');
  if (!uuid(domainId) || !uuid(courseId) || !uuid(sectionId) || !uuid(notionId))
    fail('INVALID_SCOPE', 'Scope must provide domainId, courseId, sectionId, and notionId.');
  return { domainId, courseId, sectionId, notionId, picks: obj.picks };
}

function readPicks(raw: unknown): RevisionQuizMaterialPick[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 64)
    fail('INVALID_PICKS', 'Choose between 1 and 64 explicit source block references.');
  const seen = new Set<string>();
  return Array.from(raw, (item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item))
      fail('INVALID_PICKS', 'Each pick must be a plain object.');
    const keys = Object.keys(item);
    if (keys.length !== 2 || !keys.includes('sourceId') || !keys.includes('blockId'))
      fail('INVALID_PICKS', 'Each pick must contain only sourceId and blockId.');
    const { sourceId, blockId } = item as Record<string, unknown>;
    if (!uuid(sourceId) || typeof blockId !== 'string' || !/^b[0-9]{4,30}$/u.test(blockId))
      fail('INVALID_PICKS', 'Each pick must provide non-empty string sourceId and blockId.');
    const key = `${sourceId}\0${blockId}`;
    if (seen.has(key)) fail('DUPLICATE_PICK', 'Duplicate source block pick.');
    seen.add(key);
    return { sourceId, blockId };
  });
}

function indexAttestedRefs(section: StructureNode | null | undefined, sectionId: string) {
  if (!section || section.id !== sectionId)
    fail('SECTION_NOT_FOUND', 'Persisted section was not found.');
  if (section.kind !== 'section')
    fail('INVALID_SECTION', 'Target structure node must be a section.');
  const { origin } = section;
  if (!origin || origin.kind !== 's3-learning-plan' || origin.provenanceKind !== 'source' || !Array.isArray(origin.refs) || origin.refs.length === 0)
    fail('UNATTESTED_SECTION', 'Section lacks an s3-learning-plan source origin with attested refs.');
  const attested = new Map<string, TrustedStructureOriginRef>();
  for (const ref of origin.refs) {
    if (!nonEmpty(ref.sourceId) || !nonEmpty(ref.blockId) || !nonEmpty(ref.preparedVersion))
      fail('UNATTESTED_SECTION', 'Section origin contains an incomplete source ref.');
    const key = `${ref.sourceId}\0${ref.blockId}`;
    const prev = attested.get(key);
    if (prev && prev.preparedVersion !== ref.preparedVersion)
      fail('UNATTESTED_SECTION', 'Section origin contains conflicting source ref versions.');
    attested.set(key, ref);
  }
  return attested;
}

/**
 * A section adopted from S3 normally has one anchor. Reuse an adjacent reference
 * only when its saved parent chapter attests that exact anchor and belongs to
 * the same plan block and prepared source version. No other course is consulted.
 */
export function trueFalseContext(section:StructureNode, parent:StructureNode|undefined|null){
  const origin=section.origin;
  const chapter=parent?.origin;
  if(origin?.kind!=='s3-learning-plan'||origin.provenanceKind!=='source')return [];
  const primary=origin.refs;
  if(parent?.id!==section.parentId||parent.kind!=='chapter'||chapter?.kind!=='s3-learning-plan'||
    chapter.provenanceKind!=='source'||!origin.planBlockId||chapter.planBlockId!==origin.planBlockId||
    chapter.planModuleId!==origin.planModuleId)return primary;
  const same=(ref:TrustedStructureOriginRef,anchor:TrustedStructureOriginRef)=>ref.sourceId===anchor.sourceId&&ref.preparedVersion===anchor.preparedVersion;
  if(!primary.every(anchor=>chapter.refs.some(ref=>same(ref,anchor)&&ref.blockId===anchor.blockId)))return primary;
  return [...primary,...chapter.refs.filter(ref=>primary.some(anchor=>same(ref,anchor)))];
}

/**
 * Resolves persisted notion and section origin attestations for explicit caller
 * block picks and delegates structured support assembly to the S3 quiz builder.
 */
export async function resolveRevisionQuizMaterial(input: unknown, stores: RevisionQuizMaterialStores, includeTrueFalseContext=false) {
  const scope = readScope(input);
  const picks = readPicks(scope.picks);
  const [notion, section] = await Promise.all([
    stores.notions.get(scope.domainId, scope.courseId, scope.sectionId, scope.notionId),
    stores.structure.get(scope.domainId, scope.courseId, scope.sectionId),
  ]);
  if (!notion || notion.id !== scope.notionId || notion.sectionId !== scope.sectionId)
    fail('NOTION_NOT_FOUND', 'Persisted notion was not found in the target section.');
  if (!section || section.id !== scope.sectionId) fail('SECTION_NOT_FOUND', 'Persisted section was not found.');
  if (section.kind !== 'section') fail('INVALID_SECTION', 'Target structure node must be a section.');
  // A notion explicitly adopted from a model preview has its own narrower, server-validated evidence.
  // Never mix in a destination section's unrelated passages or expand its evidence through a parent.
  const notionOrigin=notion.planOrigin;
  const attested = notionOrigin?.kind==='s3-model-plan'
    ? new Map(notionOrigin.refs.map(ref => [`${ref.sourceId}\0${ref.blockId}`, ref]))
    : indexAttestedRefs(section, scope.sectionId);
  const parent=includeTrueFalseContext&&!notionOrigin
    ? await stores.structure.get(scope.domainId,scope.courseId,section.parentId):undefined;
  if(includeTrueFalseContext&&!notionOrigin){
    for(const ref of trueFalseContext(section!,parent)){
      const key=`${ref.sourceId}\0${ref.blockId}`;
      const previous=attested.get(key);
      if(previous&&previous.preparedVersion!==ref.preparedVersion)
        fail('UNATTESTED_SECTION','The true/false context contains conflicting source ref versions.');
      attested.set(key,ref);
    }
  }
  const citations: QuizCitation[] = picks.map(pick => {
    const ref = attested.get(`${pick.sourceId}\0${pick.blockId}`);
    if (!ref) fail('UNATTESTED_REF', 'Picked ref is not attested for this notion.');
    return { sourceId: ref.sourceId, blockId: ref.blockId, preparedVersion: ref.preparedVersion };
  });
  const request = await buildRevisionQuizRequestV1(notion, citations, stores.sources);
  return { request, notionRevision: notion.revision, sectionRevision: section.revision, chapterRevision:parent?.revision, citations };
}

export async function buildRevisionQuizMaterial(input: unknown, stores: RevisionQuizMaterialStores): Promise<RevisionQuizMaterial> {
  return (await resolveRevisionQuizMaterial(input, stores)).request;
}
