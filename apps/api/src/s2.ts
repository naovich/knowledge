import { createHash } from 'node:crypto';

import type { Prepared } from './model.ts';

export type S2Citation = { blockId: string; page?: number };
export type S2Input = {
  fingerprint: string;
  document: {
    documentId: string;
    text: string;
    blocks: Array<{ blockId: string; text: string; kind?: string }>;
  };
  citations: Map<string, S2Citation>;
  partial: boolean;
};

export const maxS2RequestBytes = 1024 * 1024;
export const maxS2ResponseBytes = 2 * 1024 * 1024;

export function projectS2Input(prepared: Prepared | null): S2Input | null {
  if (!prepared) return null;
  const seen = new Set<string>();
  let partial = Boolean(prepared.processingLimits?.length);
  const sourceBlocks = prepared.blocks ?? [];
  const blocks = sourceBlocks.flatMap(block => {
    if (seen.has(block.blockId) || !block.text.trim()) {
      if (block.text.trim()) partial = true;
      return [];
    }
    seen.add(block.blockId);
    return [{
      blockId: block.blockId,
      text: block.text,
      ...(block.kind ? { kind: block.kind } : {}),
    }];
  });
  if (!blocks.length) return null;
  const text = prepared.fullText?.trim() || blocks.map(block => block.text).join('\n\n');
  const fingerprint = createHash('sha256').update('knowledge-s2-v1\0').update(JSON.stringify(prepared)).digest('hex');
  return {
    fingerprint,
    document: { documentId: fingerprint.slice(0, 16), text, blocks },
    citations: new Map(sourceBlocks.flatMap(block => seen.has(block.blockId)
      ? [[block.blockId, { blockId: block.blockId, ...(block.sourceRef?.page ? { page: block.sourceRef.page } : {}) }] as const]
      : [])),
    partial,
  };
}

async function responseJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Réponse S2 vide.');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxS2ResponseBytes) {
        await reader.cancel();
        throw new Error('Réponse S2 trop volumineuse.');
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown;
}

export async function analyzeWithS2(port: number, body: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch('http://127.0.0.1:' + port + '/semantic/analyze', {
    method: 'POST', redirect: 'error', signal, body,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-execution-mode': 'mock',
    },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('S2 a refusé la demande.');
  }
  return await responseJson(response);
}
