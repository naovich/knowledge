import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';

import type { PageRef, Prepared, Source } from './model.ts';
import { isBlockKind } from './prepared-schema.ts';
import type { SourceStore } from './storage.ts';

const s1ResponseLimit = 12 * 1024 * 1024;
const normalizedLimit = 8 * 1024 * 1024;
const object = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const list = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const ref = (value: unknown): PageRef | undefined => {
  const page = object(value)?.page;
  return integer(page) && page > 0 ? { page } : undefined;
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

export function projectPrepared(raw: unknown): Prepared {
  const row = object(raw);
  if (!row || row.sourceKind !== 'file' || row.fileFormat !== 'pdf' || !Array.isArray(row.processingLimits))
    throw new Error('Contrat PDF S1 non reconnu.');
  const fullText = typeof row.fullText === 'string' ? row.fullText : undefined;
  let normalizedSize = Buffer.byteLength(fullText ?? '');
  const ids = new Set<string>();
  const blocks = list(row.blocks).flatMap(value => {
    const block = object(value), range = object(block?.fullTextRange);
    if (!block || typeof block.blockId !== 'string' || !/^b\d{4,}$/.test(block.blockId) || ids.has(block.blockId))
      return [];
    ids.add(block.blockId);
    const text = fullText && range && integer(range.start) && integer(range.end) &&
      range.start >= 0 && range.end > range.start && range.end <= fullText.length
      ? fullText.slice(range.start, range.end).trim() : '';
    const sourceRef = ref(block.sourceRef);
    normalizedSize += Buffer.byteLength(text);
    if (normalizedSize > normalizedLimit) throw new Error('Extrait S1 trop volumineux.');
    return [{
      blockId: block.blockId, text, ...(isBlockKind(block.kind) ? { kind: block.kind } : {}),
      ...(sourceRef ? { sourceRef } : {}),
    }];
  });
  const tableOfContents = list(row.tableOfContents).flatMap(value => {
    const entry = object(value);
    if (!entry || typeof entry.kind !== 'string') return [];
    const sourceRef = ref(entry.sourceRef);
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
    const sourceRef = ref(item.sourceRef);
    return [{ code: item.code, message: item.message, ...(sourceRef ? { sourceRef } : {}) }];
  });
  return { ...(fullText !== undefined ? { fullText } : {}), blocks, tableOfContents, processingLimits };
}

export async function prepareSource(store: SourceStore, source: Source, port: number, timeoutMs: number): Promise<Source> {
  try {
    const blob = await store.blob(source.id);
    const boundary = 'knowledge-' + randomBytes(18).toString('hex');
    const json = (name: string, value: object) =>
      '--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n' +
      'Content-Type: application/json\r\n\r\n' + JSON.stringify(value) + '\r\n';
    const prefix = Buffer.from(
      json('source', { kind: 'file', filename: source.filename, mimeType: 'application/pdf' }) +
      json('options', { outputs: ['fullText', 'blocks', 'tableOfContents', 'processingLimits'],
        segmentation: 'syntactic', textFormat: 'plain', assetDelivery: 'metadata_only' }) +
      '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="source.pdf"\r\n' +
      'Content-Type: application/pdf\r\n\r\n',
    );
    const suffix = Buffer.from('\r\n--' + boundary + '--\r\n');
    const body = Readable.toWeb(Readable.from((async function* () {
      yield prefix;
      for await (const chunk of blob.stream()) yield chunk;
      yield suffix;
    })()));
    const options = {
      method: 'POST', body, duplex: 'half',
      headers: {
        'x-execution-mode': 'native', accept: 'application/json',
        'content-type': 'multipart/form-data; boundary=' + boundary,
        'content-length': String(prefix.length + blob.size + suffix.length),
      },
      redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    } satisfies RequestInit & { duplex: 'half' };
    const response = await fetch('http://127.0.0.1:' + port + '/v1/document/prepare', options);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('S1 n’a pas accepté le PDF.');
    }
    const prepared = projectPrepared(await readS1Json(response));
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
      error: source.prepared
        ? 'Préparation S1 indisponible ou impossible. Le PDF original et le dernier résultat sont conservés.'
        : 'Préparation S1 indisponible ou impossible. Le PDF original est conservé ; tu peux réessayer.',
    };
  }
}
