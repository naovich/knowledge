import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';

import { docxMime, type PageRef, type Prepared, type Source, type SourceKind } from './model.ts';
import { isBlockKind } from './prepared-schema.ts';
import { isMediaKind, mediaFormat } from './local-media.ts';
import type { SourceStore } from './storage.ts';

const s1ResponseLimit = 12 * 1024 * 1024;
const normalizedLimit = 8 * 1024 * 1024;
const object = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const list = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const second = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const ref = (value: unknown, media: boolean): PageRef | undefined => {
  const item = object(value);
  if (!item) return undefined;
  if (media) {
    const { timestampStartSec, timestampEndSec } = item;
    return second(timestampStartSec) && second(timestampEndSec) && timestampEndSec > timestampStartSec
      ? { timestampStartSec, timestampEndSec } : undefined;
  }
  const image = item.elementType === 'image';
  return integer(item.page) && item.page > 0 ? { page: item.page, ...(image ? { elementType: 'image' } : {}) } :
    image ? { elementType: 'image' } : undefined;
};

async function readS1Json(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Réponse S1 vide.');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > s1ResponseLimit) {
        await reader.cancel();
        throw new Error('Réponse S1 trop volumineuse.');
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export function projectPrepared(raw: unknown, kind: SourceKind = 'pdf'): Prepared {
  const row = object(raw);
  const media = isMediaKind(kind);
  if (!row || row.sourceKind !== (media || kind === 'text' || kind === 'image' ? kind : 'file') ||
    (!media && kind !== 'text' && kind !== 'image' && row.fileFormat !== kind) || !Array.isArray(row.processingLimits))
    throw new Error('Contrat de préparation S1 non reconnu.');
  const rawText = typeof row.fullText === 'string' ? row.fullText : undefined;
  // S1 includes virtual asset markers in its composed plain text even when OCR found nothing.
  // Blank them without shifting real OCR offsets, keeping the image block/reference itself.
  const fullText = kind === 'image' ? rawText?.replace(/\[asset:image:a[0-9]+\]/g, marker => ' '.repeat(marker.length)) : rawText;
  let normalizedSize = Buffer.byteLength(fullText ?? '');
  const ids = new Set<string>();
  let missingTimecode = false;
  const blocks = list(row.blocks).flatMap(value => {
    const block = object(value), range = object(block?.fullTextRange);
    if (!block || typeof block.blockId !== 'string' || !/^b\d{4,}$/.test(block.blockId) || ids.has(block.blockId))
      return [];
    ids.add(block.blockId);
    const verifiedRange = fullText && range && integer(range.start) && integer(range.end) &&
      range.start >= 0 && range.end > range.start && range.end <= fullText.length
      ? { start: range.start, end: range.end } : undefined;
    const text = verifiedRange ? fullText!.slice(verifiedRange.start, verifiedRange.end).trim() : '';
    const sourceRef = ref(block.sourceRef, media);
    if (media && text && (!sourceRef || block.kind !== 'transcript')) missingTimecode = true;
    normalizedSize += Buffer.byteLength(text);
    if (normalizedSize > normalizedLimit) throw new Error('Extrait S1 trop volumineux.');
    return [{
      blockId: block.blockId, text, ...(isBlockKind(block.kind) ? { kind: block.kind } : {}),
      ...(sourceRef ? { sourceRef } : {}),
      ...(kind !== 'pdf' && text && verifiedRange && range?.unit === 'character' && range.format === 'plain'
        ? { fullTextRange: { ...verifiedRange, unit: 'character' as const, format: 'plain' as const } }
        : {}),
    }];
  });
  const tableOfContents = list(row.tableOfContents).flatMap(value => {
    const entry = object(value);
    if (!entry || typeof entry.kind !== 'string') return [];
    const sourceRef = ref(entry.sourceRef, media);
    return [{
      kind: entry.kind,
      ...(typeof entry.title === 'string' ? { title: entry.title } : {}),
      ...(integer(entry.level) && entry.level >= 0 ? { level: entry.level } : {}),
      ...(typeof entry.blockId === 'string' && ids.has(entry.blockId) ? { blockId: entry.blockId } : {}),
      ...(sourceRef ? { sourceRef } : {}),
    }];
  });
  const processingLimits = row.processingLimits.flatMap(value => {
    const item = object(value);
    if (!item || typeof item.code !== 'string' || typeof item.message !== 'string') return [];
    const sourceRef = ref(item.sourceRef, media);
    return [{ code: item.code, message: item.message, ...(sourceRef ? { sourceRef } : {}) }];
  });
  if (media && fullText?.trim() && (!blocks.some(block => block.text.trim()) || missingTimecode))
    processingLimits.push({ code: 'TRANSCRIPT_TIMECODES_PARTIAL', message: 'Certains passages de la transcription ne disposent pas d’un horodatage vérifié.' });
  const sourceMeta = kind !== 'pdf' ? object(row.metadata) : null;
  const metadata = sourceMeta ? {
    ...(typeof sourceMeta.title === 'string' ? { title: sourceMeta.title } : {}),
    ...(integer(sourceMeta.wordCount) && sourceMeta.wordCount >= 0 ? { wordCount: sourceMeta.wordCount } : {}),
    ...(media && second(sourceMeta.durationSec) ? { durationSec: sourceMeta.durationSec } : {}),
  } : undefined;
  return { ...(fullText !== undefined ? { fullText } : {}), ...(metadata ? { metadata } : {}), blocks, tableOfContents, processingLimits };
}

const preparationOptions = {
  outputs: ['fullText', 'blocks', 'tableOfContents', 'processingLimits'],
  segmentation: 'syntactic', textFormat: 'plain', assetDelivery: 'metadata_only',
};

async function sendToS1(store: SourceStore, source: Source, port: number, timeoutMs: number): Promise<Response> {
  const target = 'http://127.0.0.1:' + port + '/v1/document/prepare';
  const base = {
    method: 'POST', redirect: 'error' as const,
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (source.kind === 'text') {
    const text = await store.readText(source);
    return await fetch(target, {
      ...base,
      headers: { 'x-execution-mode': 'native', accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        source: { kind: 'text', text, ...(source.title ? { title: source.title } : {}) },
        options: preparationOptions,
      }),
    });
  }
  const blob = await store.blob(source);
  const media = isMediaKind(source.kind) ? mediaFormat[source.kind] : null;
  const mimeType = media?.mime ?? (source.kind === 'docx' ? docxMime : source.mimeType ?? 'application/pdf');
  const uploadName = media ? 'source.' + media.extension : source.kind === 'docx' ? 'source.docx' : source.kind === 'image' ?
    (mimeType === 'image/png' ? 'source.png' : 'source.jpg') : 'source.pdf';
  const boundary = 'knowledge-' + randomBytes(18).toString('hex');
  const json = (name: string, value: object) =>
    '--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n' +
    'Content-Type: application/json\r\n\r\n' + JSON.stringify(value) + '\r\n';
  const prefix = Buffer.from(
    json('source', { kind: media || source.kind === 'image' ? source.kind : 'file', filename: source.filename, mimeType }) +
    json('options', source.kind === 'image' ? { ...preparationOptions, scannedDocumentMode: 'ocr' } : preparationOptions) +
    '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + uploadName + '"\r\n' +
    'Content-Type: ' + mimeType + '\r\n\r\n',
  );
  const suffix = Buffer.from('\r\n--' + boundary + '--\r\n');
  const body = Readable.toWeb(Readable.from((async function* () {
    yield prefix;
    for await (const chunk of blob.stream()) yield chunk;
    yield suffix;
  })()));
  const options = {
    ...base, body, duplex: 'half',
    headers: {
      'x-execution-mode': 'native', accept: 'application/json',
      'content-type': 'multipart/form-data; boundary=' + boundary,
      'content-length': String(prefix.length + blob.size + suffix.length),
    },
  } satisfies RequestInit & { duplex: 'half' };
  return await fetch(target, options);
}

export async function prepareSource(store: SourceStore, source: Source, port: number, timeoutMs: number): Promise<Source> {
  try {
    const response = await sendToS1(store, source, port, timeoutMs);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('S1 n’a pas accepté la source.');
    }
    const prepared = projectPrepared(await readS1Json(response), source.kind);
    const hasText = Boolean(prepared.fullText?.trim() || prepared.blocks?.some(block => block.text.trim()));
    const { error: _priorError, ...previous } = source;
    return {
      ...previous,
      prepared,
      status: !hasText ? 'empty' : prepared.processingLimits?.length ? 'partial' : 'ready',
    };
  } catch {
    return {
      ...source, status: 'error',
      error: 'Préparation S1 indisponible ou impossible. '+(source.kind==='text'?'Le texte':source.kind==='docx'?'Le document Word':isMediaKind(source.kind)?'Le média':source.kind==='image'?'L’image':'Le PDF')+
        (source.prepared?' original et le dernier résultat sont conservés.':' original est conservé ; tu peux réessayer.'),
    };
  }
}
