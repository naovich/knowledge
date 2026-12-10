import { createHash } from 'node:crypto';

import type { Prepared } from './model.ts';

export type S2Citation = { blockId: string; page?: number };
export type S2ExecutionMode = 'mock' | 'llm' | 'off';
export type S2Input = {
  fingerprint: string;
  document: {
    documentId: string;
    fullText: string;
    fullTextFormat: 'plain';
    blocks: Array<{ blockId: string; kind: string; order: number; fullTextRange: { start: number; end: number; unit: 'character'; format: 'plain' } }>;
    processingLimits: Array<{ code: string; message: string }>;
  };
  citations: Map<string, S2Citation>;
  partial: boolean;
};

export const maxS2RequestBytes = 1024 * 1024;
export const maxS2ResponseBytes = 2 * 1024 * 1024;

export function projectS2Input(prepared: Prepared | null): S2Input | null {
  if (!prepared) return null;
  const citations = new Map<string, S2Citation>();
  const processingLimits = (prepared.processingLimits ?? []).map(({ code, message }) => ({ code, message }));
  let partial = processingLimits.length > 0;
  let fullText = '';
  const blocks: S2Input['document']['blocks'] = [];
  for (const block of prepared.blocks ?? []) {
    if (!block.text.trim()) continue;
    if (citations.has(block.blockId) || !/^b\d{4,}$/.test(block.blockId)) {
      partial = true;
      continue;
    }
    if (blocks.length) fullText += '\n\n';
    const start = fullText.length;
    fullText += block.text;
    blocks.push({ blockId: block.blockId, order: blocks.length, kind: block.kind ?? 'paragraph',
      fullTextRange: { start, end: fullText.length, unit: 'character', format: 'plain' } });
    citations.set(block.blockId, { blockId: block.blockId, ...(block.sourceRef?.page ? { page: block.sourceRef.page } : {}) });
  }
  if (!blocks.length) return null;
  const fingerprint = createHash('sha256').update('knowledge-s2-v2\0').update(JSON.stringify(prepared)).digest('hex');
  return {
    fingerprint,
    document: { documentId: fingerprint.slice(0, 16), fullText, fullTextFormat: 'plain', blocks, processingLimits },
    citations,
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

export async function analyzeWithS2(port: number, mode: Exclude<S2ExecutionMode, 'off'>, body: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch('http://127.0.0.1:' + port + '/v1/semantic/analyze', {
    method: 'POST', redirect: 'error', signal, body,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-execution-mode': mode,
    },
  });
  if (!response.ok) {
    if (response.status === 503 && await s2ErrorCode(response) === 'LLM_PROVIDER_NOT_CONFIGURED')
      throw new S2ProviderNotConfiguredError();
    await response.body?.cancel();
    throw new Error('S2 a refusé la demande.');
  }
  return await responseJson(response);
}

/** S2 has no API key for its active LLM provider; nothing was sent to a provider. */
export class S2ProviderNotConfiguredError extends Error {
  constructor() { super('S2 n’a pas de clé pour son fournisseur actif.'); }
}

async function s2ErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body = await responseJson(response) as { error?: { code?: unknown } } | null;
    return typeof body?.error?.code === 'string' ? body.error.code : undefined;
  } catch {
    return undefined;
  }
}
