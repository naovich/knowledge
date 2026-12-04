import type { Prepared } from './model.ts';

const blockKinds = [
  'cover', 'title', 'chapter_title', 'section_title', 'paragraph', 'list', 'table', 'quote',
  'footnote', 'bibliography', 'appendix', 'page_break', 'image', 'transcript', 'other',
] as const;
export type BlockKind = typeof blockKinds[number];
const knownBlockKinds: ReadonlySet<string> = new Set(blockKinds);
export const isBlockKind = (kind: unknown): kind is BlockKind => typeof kind === 'string' && knownBlockKinds.has(kind);

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const id = (value: unknown): value is string => typeof value === 'string' && /^b\d{4,}$/.test(value);
const optionalString = (value: unknown) => value === undefined || typeof value === 'string';
const rows = (value: unknown, validate: (entry: Record<string, unknown>) => boolean) =>
  value === undefined || (Array.isArray(value) && value.every(entry => record(entry) && validate(entry)));
const second = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const ref = (value: unknown) => value === undefined || (record(value) &&
  (value.page === undefined || (count(value.page) && value.page > 0)) &&
  (value.elementType === undefined || value.elementType === 'image') &&
  ((value.timestampStartSec === undefined && value.timestampEndSec === undefined) ||
    (second(value.timestampStartSec) && second(value.timestampEndSec) && value.timestampEndSec > value.timestampStartSec)));

function range(value: unknown, fullText: unknown) {
  return value === undefined || (record(value) && typeof fullText === 'string' &&
    value.unit === 'character' && value.format === 'plain' && count(value.start) && count(value.end) &&
    value.end > value.start && value.end <= fullText.length);
}
function metadata(value: unknown) {
  return value === undefined || (record(value) && optionalString(value.title) &&
    (value.wordCount === undefined || count(value.wordCount)) &&
    (value.durationSec === undefined || second(value.durationSec)));
}

/** Validate all fields consumed by current PDF and text detail views. Legacy
 * stores may omit optional fields such as block kind and text ranges. */
export function isPrepared(value: unknown): value is Prepared {
  if (!record(value) || !optionalString(value.fullText) || !metadata(value.metadata)) return false;
  return rows(value.blocks, block => id(block.blockId) && typeof block.text === 'string' &&
    (block.kind === undefined || isBlockKind(block.kind)) && ref(block.sourceRef) && range(block.fullTextRange, value.fullText)) &&
    rows(value.tableOfContents, item => typeof item.kind === 'string' && optionalString(item.title) &&
      (item.level === undefined || count(item.level)) && (item.blockId === undefined || id(item.blockId)) && ref(item.sourceRef)) &&
    rows(value.processingLimits, item => typeof item.code === 'string' && typeof item.message === 'string' && ref(item.sourceRef));
}
