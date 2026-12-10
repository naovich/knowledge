import type { BlockKind } from './prepared-schema.ts';

/** Where a block comes from: a page for documents, a time span (seconds) for audio and video transcripts. */
export type PageRef = { page?: number; startSec?: number; endSec?: number };
export type Prepared = {
  metadata?: { title?: string; wordCount?: number; durationSec?: number };
  fullText?: string;
  blocks?: { blockId: string; text: string; kind?: BlockKind; sourceRef?: PageRef; fullTextRange?: { start: number; end: number; unit: 'character'; format: 'plain' } }[];
  tableOfContents?: { kind: string; title?: string; level?: number; blockId?: string; sourceRef?: PageRef }[];
  processingLimits?: { code: string; message: string; sourceRef?: PageRef }[];
};

export const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const docMime = 'application/msword';
/** Word sources keep kind `docx`; a legacy binary .doc is recognised by its filename. */
export const isLegacyWord = (filename: string) => /\.doc$/i.test(filename);
export const wordMime = (filename: string) => isLegacyWord(filename) ? docMime : docxMime;
export type SourceKind = 'pdf' | 'text' | 'docx' | 'image' | 'web' | 'audio' | 'video';
/** E2-US11: audio and video formats S1 transcribes, keyed by file extension. */
export const mediaMime = (filename: string) => /\.mp3$/i.test(filename) ? 'audio/mpeg' : /\.m4a$/i.test(filename) ? 'audio/mp4'
  : /\.wav$/i.test(filename) ? 'audio/wav' : /\.mp4$/i.test(filename) ? 'video/mp4' : /\.webm$/i.test(filename) ? 'video/webm' : null;
export const mediaKind = (filename: string): 'audio' | 'video' | null => mediaMime(filename)?.startsWith('audio/') ? 'audio' : mediaMime(filename) ? 'video' : null;
export const isMediaKind = (kind: SourceKind | undefined): kind is 'audio' | 'video' => kind === 'audio' || kind === 'video';
/** Book features (chapters, linear reading, per-part study) apply to PDF and Word sources only. */
export const isBookKind = (kind: SourceKind | undefined) => kind === undefined || kind === 'pdf' || kind === 'docx';
/** The name shown for a source: pasted texts and web pages carry a title, files their filename. */
export const sourceDisplayName = (source: { kind?: SourceKind; title?: string; filename: string }) =>
  source.kind === 'text' ? source.title || 'Texte sans titre' : source.kind === 'web' ? source.title || source.filename : source.filename;
/** True for an IP literal that may be reached on the public internet (no loopback, private, link-local, reserved or embedded IPv4). */
export function isPublicIp(address: string): boolean {
  const ip = address.toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)));
  }
  // IPv6: only global unicast 2000::/3, minus documentation, 6to4 and Teredo prefixes that can embed private IPv4.
  return /^[23][0-9a-f]{0,3}:/.test(ip) && !/^2001:(?:db8|0{0,3}):/.test(ip) && !/^2002:/.test(ip);
}
/** E2-US10: a web page is stored by its public http(s) address; S1 fetches and extracts it. */
export function webPageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !value.isWellFormed() || /[\u0000- \u007f]/.test(value.trim())) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || !url.hostname) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host || host === 'localhost' || /\.(?:localhost|local|internal|lan|home|arpa)$/.test(host)) return null;
  if (host.includes(':') || /^[\d.]+$/.test(host)) { if (!isPublicIp(host)) return null; }
  else if (!host.includes('.')) return null;
  url.hash = '';
  return url.href.length <= 2048 ? url.href : null;
}
/** Shape check used when reading stored sources, so a stricter import policy never makes saved pages unreadable. */
export const isStoredWebUrl = (value: string) => { try { const url = new URL(value); return url.protocol === 'http:' || url.protocol === 'https:'; } catch { return false; } };
export const imageMime=(filename:string)=>/\.png$/i.test(filename)?'image/png':/\.jpe?g$/i.test(filename)?'image/jpeg':null;

export type Source = {
  id: string;
  filename: string;
  kind?: SourceKind;
  title?: string;
  context: string;
  createdAt: string;
  status: 'ready' | 'partial' | 'empty' | 'error';
  prepared: Prepared | null;
  error?: string;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
