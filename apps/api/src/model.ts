import type { BlockKind } from './prepared-schema.ts';

export type PageRef = { page?: number };
export type Prepared = {
  metadata?: { title?: string; wordCount?: number };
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
export type SourceKind = 'pdf' | 'text' | 'docx' | 'image';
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
