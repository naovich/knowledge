import assert from 'node:assert/strict';
import test from 'node:test';

import { isPrepared } from '../src/prepared-schema.ts';

test('validates persisted output used by the PDF and text detail views', () => {
  assert(isPrepared({}));
  assert(isPrepared({ fullText: '', blocks: [{ blockId: 'b0001', text: '', kind: 'image', sourceRef: { page: 1 } }] }));
  assert(isPrepared({
    fullText: 'texte',
    metadata: { title: 'Une source', wordCount: 1 },
    blocks: [{ blockId: 'b0001', text: 'texte', fullTextRange: { start: 0, end: 5, unit: 'character', format: 'plain' } }],
    tableOfContents: [{ kind: 'section', title: 'Partie', level: 1, blockId: 'b0001' }],
    processingLimits: [{ code: 'UNREADABLE_ZONE', message: 'Avertissement', sourceRef: { page: 3 } }],
  }));
  for (const invalid of [
    null, [], { fullText: 4 }, { blocks: {} }, { blocks: [null] },
    { blocks: [{ blockId: 'b0001', text: 10 }] }, { blocks: [{ blockId: 'b0001', text: '', kind: ['paragraph'] }] },
    { blocks: [{ blockId: 'b0001', text: '', sourceRef: { page: 0 } }] }, { tableOfContents: [{}] },
    { tableOfContents: [{ kind: 'page', blockId: 1 }] }, { processingLimits: [] , metadata: { wordCount: -1 } },
    { processingLimits: [{ code: 'UNREADABLE', message: false }] },
    { processingLimits: [{ code: 'UNREADABLE', message: 'x', sourceRef: 'wrong' }] },
    { fullText: 'court', blocks: [{ blockId: 'b0001', text: 'court', fullTextRange: { start: 0, end: 8, unit: 'character', format: 'plain' } }] },
  ]) assert.equal(isPrepared(invalid), false, JSON.stringify(invalid));
});
