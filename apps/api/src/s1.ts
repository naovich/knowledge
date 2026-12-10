import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { Readable } from 'node:stream';

import { imageMime, isLegacyWord, isMediaKind, isPublicIp, mediaMime, webPageUrl, wordMime, type PageRef, type Prepared, type Source, type SourceKind } from './model.ts';
import { isBlockKind } from './prepared-schema.ts';
import type { SourceStore } from './storage.ts';

const s1ResponseLimit = 12 * 1024 * 1024;
const normalizedLimit = 8 * 1024 * 1024;
const object = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const list = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const second = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const ref = (value: unknown, timed = false): PageRef | undefined => {
  const row = object(value), page = row?.page, start = row?.timestampStartSec, end = row?.timestampEndSec;
  if (integer(page) && page > 0) return { page };
  // E2-US11: transcript segments keep their time span so the passage can be replayed.
  return timed && second(start) ? { startSec: start, ...(second(end) && end >= start ? { endSec: end } : {}) } : undefined;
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

export function projectPrepared(raw: unknown, kind: SourceKind = 'pdf', fileFormat: string = kind): Prepared {
  const row = object(raw);
  if (!row || row.sourceKind !== (kind === 'text'||kind==='image'||kind==='audio'||kind==='video' ? kind : kind === 'web' ? 'url' : 'file') ||
    (kind !== 'text' && kind!=='image' && kind !== 'web' && !isMediaKind(kind) && row.fileFormat !== fileFormat) || !Array.isArray(row.processingLimits))
    throw new Error('Contrat de préparation S1 non reconnu.');
  const fullText = typeof row.fullText === 'string' ? kind==='image'
    ?row.fullText.replace(/^[ \t]*\[asset:image:[a-z0-9._-]+\][ \t]*$/gim,marker=>' '.repeat(marker.length))
    :row.fullText : undefined;
  let normalizedSize = Buffer.byteLength(fullText ?? '');
  const ids = new Set<string>();
  const blocks = list(row.blocks).flatMap(value => {
    const block = object(value), range = object(block?.fullTextRange);
    if (!block || typeof block.blockId !== 'string' || !/^b\d{4,}$/.test(block.blockId) || ids.has(block.blockId))
      return [];
    ids.add(block.blockId);
    const verifiedRange = fullText && range && integer(range.start) && integer(range.end) &&
      range.start >= 0 && range.end > range.start && range.end <= fullText.length
      ? { start: range.start, end: range.end } : undefined;
    const rangedText = verifiedRange ? fullText!.slice(verifiedRange.start, verifiedRange.end) : '';
    const text = rangedText.trim();
    if(kind==='image'&&!text)return [];
    const sourceRef = ref(block.sourceRef, isMediaKind(kind));
    normalizedSize += Buffer.byteLength(text);
    if (normalizedSize > normalizedLimit) throw new Error('Extrait S1 trop volumineux.');
    return [{
      blockId: block.blockId, text, ...(isBlockKind(block.kind) ? { kind: block.kind } : {}),
      ...(sourceRef ? { sourceRef } : {}),
      ...(verifiedRange && rangedText === text && range?.unit === 'character' && range.format === 'plain'
        ? { fullTextRange: { ...verifiedRange, unit: 'character' as const, format: 'plain' as const } }
        : {}),
    }];
  });
  const tableOfContents = list(row.tableOfContents).flatMap(value => {
    const entry = object(value);
    if (!entry || typeof entry.kind !== 'string') return [];
    const sourceRef = ref(entry.sourceRef, isMediaKind(kind));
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
    const sourceRef = ref(item.sourceRef, isMediaKind(kind));
    return [{ code: item.code, message: item.message, ...(sourceRef ? { sourceRef } : {}) }];
  });
  const sourceMeta = kind !== 'pdf' ? object(row.metadata) : null;
  const metadata = sourceMeta ? {
    ...(typeof sourceMeta.title === 'string' ? { title: sourceMeta.title } : {}),
    ...(integer(sourceMeta.wordCount) && sourceMeta.wordCount >= 0 ? { wordCount: sourceMeta.wordCount } : {}),
    ...(isMediaKind(kind) && second(sourceMeta.durationSec) ? { durationSec: sourceMeta.durationSec } : {}),
  } : undefined;
  return { ...(fullText !== undefined ? { fullText } : {}), ...(metadata ? { metadata } : {}), blocks, tableOfContents, processingLimits };
}

const preparationOptions = {
  outputs: ['fullText', 'blocks', 'tableOfContents', 'processingLimits'],
  segmentation: 'syntactic', textFormat: 'plain', assetDelivery: 'metadata_only',
};

async function sendToS1(store: SourceStore, source: Source, port: number, timeoutMs: number, resolve: HostResolver): Promise<Response> {
  const target = 'http://127.0.0.1:' + port + '/v1/document/prepare';
  const base = {
    method: 'POST', redirect: 'error' as const,
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (source.kind === 'web') {
    await assertPublicPage(source.filename, resolve);
    return await fetch(target, {
      ...base,
      headers: { 'x-execution-mode': 'native', accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ source: { kind: 'url', url: source.filename }, options: preparationOptions }),
    });
  }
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
  const mimeType = isMediaKind(source.kind) ? mediaMime(source.filename)! : source.kind === 'docx' ? wordMime(source.filename) : source.kind==='image'?imageMime(source.filename)!:'application/pdf';
  const uploadName = source.kind === 'docx' ? (isLegacyWord(source.filename) ? 'source.doc' : 'source.docx') : mimeType==='image/png'?'source.png':mimeType==='image/jpeg'?'source.jpg':isMediaKind(source.kind)?'source.'+source.filename.split('.').pop()!.toLowerCase():'source.pdf';
  const boundary = 'knowledge-' + randomBytes(18).toString('hex');
  const json = (name: string, value: object) =>
    '--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n' +
    'Content-Type: application/json\r\n\r\n' + JSON.stringify(value) + '\r\n';
  const prefix = Buffer.from(
    json('source', { kind: source.kind==='image'||isMediaKind(source.kind)?source.kind:'file', filename: source.filename, mimeType }) +
    json('options', source.kind==='image'?{...preparationOptions,scannedDocumentMode:'ocr'}:preparationOptions) +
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

type HostResolver = (host: string) => Promise<string[]>;
const dnsResolve: HostResolver = async host => (await lookup(host, { all: true, verbatim: true })).map(entry => entry.address);
/** S1 also refuses private addresses; checking the resolved IPs here keeps a public-looking name from reaching a local service. */
async function assertPublicPage(address: string, resolve: HostResolver) {
  const host = webPageUrl(address) ? new URL(address).hostname.replace(/^\[|\]$/g, '') : null;
  if (!host) throw new Error('Adresse de page refusée.');
  const resolved = await resolve(host);
  if (!resolved.length || resolved.some(address => !isPublicIp(address))) throw new Error('Adresse de page non publique.');
}

/** The page title from S1, cleaned for display; the page address stays the fallback. */
const webTitle = (value: string | undefined) => {
  const title = value?.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return title ? [...title].slice(0, 160).join('') : undefined;
};

export async function prepareSource(store: SourceStore, source: Source, port: number, timeoutMs: number, resolve: HostResolver = dnsResolve): Promise<Source> {
  try {
    const response = await sendToS1(store, source, port, timeoutMs, resolve);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('S1 n’a pas accepté la source.');
    }
    const prepared = projectPrepared(await readS1Json(response), source.kind,
      source.kind === 'docx' && isLegacyWord(source.filename) ? 'doc' : source.kind);
    const hasText = Boolean(prepared.fullText?.trim() || prepared.blocks?.some(block => block.text.trim()));
    const { error: _priorError, ...previous } = source;
    // An empty or refused fetch keeps the earlier title instead of the error page's.
    const pageTitle = source.kind === 'web' && (hasText || !source.title) ? webTitle(prepared.metadata?.title) : undefined;
    return {
      ...previous,
      ...(pageTitle ? { title: pageTitle } : {}),
      prepared,
      status: !hasText ? 'empty' : prepared.processingLimits?.length ? 'partial' : 'ready',
    };
  } catch {
    return {
      ...source, status: 'error',
      error: source.kind === 'web'
        ? 'Préparation S1 indisponible ou impossible. L’adresse de la page'+(source.prepared?' et le dernier résultat sont conservés.':' est conservée ; tu peux réessayer.')
        : 'Préparation S1 indisponible ou impossible. '+(source.kind==='text'?'Le texte':source.kind==='docx'?'Le document Word':source.kind==='image'?'Le fichier image':isMediaKind(source.kind)?'Le fichier '+(source.kind==='audio'?'audio':'vidéo'):'Le PDF')+
        (source.prepared?' original et le dernier résultat sont conservés.':' original est conservé ; tu peux réessayer.'),
    };
  }
}
