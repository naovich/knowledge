import {
  parseRevisionQuizRequestV1,
  revisionQuizContractVersion,
  revisionQuizLimitsV1,
  type RevisionQuizRequestV1,
} from '../../s3/src/revision-quiz.ts';

import type { Notion } from './notions.ts';
import type { SourceStore } from './storage.ts';

/** A server-resolved attachment between a notion and one prepared source block. */
export type RevisionQuizCitation = Readonly<{
  sourceId: string;
  blockId: string;
  preparedVersion: string;
}>;

export type RevisionQuizSupportErrorCode =
  | 'INVALID_NOTION'
  | 'EMPTY_SUPPORT'
  | 'SUPPORT_BOUNDS'
  | 'INVALID_CITATION'
  | 'AMBIGUOUS_CITATION'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_NOT_READY'
  | 'SOURCE_CHANGED'
  | 'CITATION_NOT_FOUND'
  | 'INVALID_SOURCE_SNAPSHOT';

/** Stable failure with no source or notion prose in its public fields. */
export class RevisionQuizSupportError extends Error {
  readonly code: RevisionQuizSupportErrorCode;
  readonly sourceId?: string;
  readonly blockId?: string;

  constructor(
    code: RevisionQuizSupportErrorCode,
    message: string,
    identifiers: { sourceId?: string; blockId?: string } = {},
  ) {
    super(message);
    this.name = 'RevisionQuizSupportError';
    this.code = code;
    this.sourceId = identifiers.sourceId;
    this.blockId = identifiers.blockId;
  }
}

type PreparedSnapshot = Awaited<ReturnType<SourceStore['preparedSnapshot']>>;
type SourceReader = Pick<SourceStore, 'preparedSnapshot'>;

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const versionPattern = /^[a-f0-9]{64}$/u;
const forbiddenCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function fail(
  code: RevisionQuizSupportErrorCode,
  message: string,
  identifiers?: { sourceId?: string; blockId?: string },
): never {
  throw new RevisionQuizSupportError(code, message, identifiers);
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

function labelFor(notion: Pick<Notion, 'id' | 'name' | 'title'>): string {
  if (!identifier(notion.id)) fail('INVALID_NOTION', 'The persisted notion has an invalid identifier.');
  const candidate = typeof notion.title === 'string' && notion.title.trim() ? notion.title : notion.name;
  if (typeof candidate !== 'string') fail('INVALID_NOTION', 'The persisted notion has no usable label.');
  const label = candidate.normalize('NFC').trim();
  if (!label || label.length > revisionQuizLimitsV1.label || !label.isWellFormed() || forbiddenCharacters.test(label))
    fail('INVALID_NOTION', 'The persisted notion label is outside the revision quiz contract.');
  return label;
}

function checkedCitations(raw: readonly RevisionQuizCitation[]): Map<string, RevisionQuizCitation[]> {
  if (!Array.isArray(raw) || raw.length === 0)
    fail('EMPTY_SUPPORT', 'The notion has no resolved source citation.');

  const bySource = new Map<string, RevisionQuizCitation[]>();
  const pairs = new Map<string, string>();
  for (const citation of raw) {
    if (!citation || typeof citation !== 'object' || Array.isArray(citation) ||
      !identifier(citation.sourceId) || !identifier(citation.blockId) ||
      typeof citation.preparedVersion !== 'string' || !versionPattern.test(citation.preparedVersion))
      fail('INVALID_CITATION', 'A resolved notion citation is malformed.');
    const pair = `${citation.sourceId}\u0000${citation.blockId}`;
    const previousVersion = pairs.get(pair);
    if (previousVersion !== undefined)
      fail('AMBIGUOUS_CITATION', 'A notion block citation is attached more than once.', citation);
    pairs.set(pair, citation.preparedVersion);
    const entries = bySource.get(citation.sourceId) ?? [];
    entries.push({
      sourceId: citation.sourceId,
      blockId: citation.blockId,
      preparedVersion: citation.preparedVersion,
    });
    bySource.set(citation.sourceId, entries);
  }

  if (bySource.size > revisionQuizLimitsV1.sources)
    fail('SUPPORT_BOUNDS', `A quiz may use at most ${revisionQuizLimitsV1.sources} cited sources.`);
  for (const [sourceId, entries] of bySource) {
    if (entries.length > revisionQuizLimitsV1.blocksPerSource)
      fail('SUPPORT_BOUNDS', `A quiz source may use at most ${revisionQuizLimitsV1.blocksPerSource} cited blocks.`, { sourceId });
    const versions = new Set(entries.map(entry => entry.preparedVersion));
    if (versions.size !== 1)
      fail('AMBIGUOUS_CITATION', 'One notion source points at several prepared generations.', { sourceId });
  }
  return bySource;
}

async function loadSnapshot(store: SourceReader, sourceId: string, stabilityCheck: boolean): Promise<PreparedSnapshot> {
  try {
    const snapshot = await store.preparedSnapshot(sourceId);
    if (!snapshot) fail(stabilityCheck ? 'SOURCE_CHANGED' : 'SOURCE_UNAVAILABLE', 'A cited source snapshot is unavailable.', { sourceId });
    return snapshot;
  } catch (error) {
    if (error instanceof RevisionQuizSupportError) throw error;
    fail(stabilityCheck ? 'SOURCE_CHANGED' : 'SOURCE_UNAVAILABLE', 'A cited source snapshot is unavailable.', { sourceId });
  }
}

function projectSource(snapshot: PreparedSnapshot, citations: readonly RevisionQuizCitation[]) {
  const sourceId = citations[0]!.sourceId;
  if (!snapshot || snapshot.source?.id !== sourceId || typeof snapshot.preparedVersion !== 'string' ||
    !versionPattern.test(snapshot.preparedVersion) || !snapshot.prepared || !Array.isArray(snapshot.prepared.blocks))
    fail('INVALID_SOURCE_SNAPSHOT', 'A cited source has an invalid prepared snapshot.', { sourceId });
  if (snapshot.source.status !== 'ready')
    fail('SOURCE_NOT_READY', 'A cited source is not fully prepared.', { sourceId });
  if (citations.some(citation => citation.preparedVersion !== snapshot.preparedVersion))
    fail('SOURCE_CHANGED', 'A cited source no longer matches the attached preparation.', { sourceId });

  const stored = new Map<string, { blockId: string; text: string }>();
  for (const block of snapshot.prepared.blocks) {
    if (!identifier(block.blockId) || typeof block.text !== 'string')
      fail('INVALID_SOURCE_SNAPSHOT', 'A prepared source contains an invalid block.', { sourceId });
    if (stored.has(block.blockId))
      fail('INVALID_SOURCE_SNAPSHOT', 'A prepared source contains ambiguous block identifiers.', { sourceId, blockId: block.blockId });
    stored.set(block.blockId, { blockId: block.blockId, text: block.text });
  }

  const blocks = citations.map(citation => {
    const block = stored.get(citation.blockId);
    if (!block) fail('CITATION_NOT_FOUND', 'A notion citation is absent from its prepared source.', citation);
    if (!block.text.trim()) fail('EMPTY_SUPPORT', 'A cited source block contains no usable text.', citation);
    if (block.text.length > revisionQuizLimitsV1.blockText || !block.text.isWellFormed() || forbiddenCharacters.test(block.text))
      fail('SUPPORT_BOUNDS', 'A cited source block is outside the revision quiz contract.', citation);
    return { blockId: block.blockId, text: block.text };
  });
  return { sourceId, blocks };
}

/**
 * Rebuilds the S3 request exclusively from persisted notion metadata, resolved
 * citations and current server snapshots. It performs no generation or I/O
 * other than authoritative SourceStore reads.
 */
export async function buildRevisionQuizRequestV1(
  notion: Pick<Notion, 'id' | 'name' | 'title'>,
  citations: readonly RevisionQuizCitation[],
  sources: SourceReader,
): Promise<RevisionQuizRequestV1> {
  const label = labelFor(notion);
  const bySource = checkedCitations(citations);
  const firstSnapshots = new Map<string, PreparedSnapshot>();
  const support = [];

  for (const [sourceId, sourceCitations] of bySource) {
    const snapshot = await loadSnapshot(sources, sourceId, false);
    firstSnapshots.set(sourceId, snapshot);
    support.push(projectSource(snapshot, sourceCitations));
  }

  // Re-read after projection so a concurrent preparation cannot yield a mixed request.
  for (const [sourceId] of bySource) {
    const current = await loadSnapshot(sources, sourceId, true);
    const first = firstSnapshots.get(sourceId)!;
    if (current.source?.status !== 'ready' || current.preparedVersion !== first.preparedVersion)
      fail('SOURCE_CHANGED', 'A cited source changed while quiz support was assembled.', { sourceId });
  }

  return parseRevisionQuizRequestV1({
    contractVersion: revisionQuizContractVersion,
    task: 'revision_quiz_single_choice',
    target: { notionId: notion.id, label },
    support,
  });
}
