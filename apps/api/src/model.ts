import type { ImageMime } from './image.ts';
import type { BlockKind } from './prepared-schema.ts';

export type PageRef = { page?: number; elementType?: 'image'; timestampStartSec?: number; timestampEndSec?: number };
export type Prepared = {
  metadata?: { title?: string; wordCount?: number; durationSec?: number };
  fullText?: string;
  blocks?: { blockId: string; text: string; kind?: BlockKind; sourceRef?: PageRef; fullTextRange?: { start: number; end: number; unit: 'character'; format: 'plain' } }[];
  tableOfContents?: { kind: string; title?: string; level?: number; blockId?: string; sourceRef?: PageRef }[];
  processingLimits?: { code: string; message: string; sourceRef?: PageRef }[];
};

export const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export type SourceKind = 'pdf' | 'text' | 'docx' | 'audio' | 'video' | 'image';

export type Source = {
  id: string;
  filename: string;
  kind?: SourceKind;
  mimeType?: ImageMime;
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
