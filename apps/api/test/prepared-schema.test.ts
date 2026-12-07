import assert from 'node:assert/strict';
import test from 'node:test';

import { isPrepared } from '../src/prepared-schema.ts';
import { projectPrepared } from '../src/s1.ts';

test('preserves verified character offsets from the real S1 PDF block shape', () => {
  const fullText = 'Titre PDF\n\nPassage vérifiable.';
  const prepared = projectPrepared({
    sourceKind: 'file', fileFormat: 'pdf', fullText, processingLimits: [],
    blocks: [{
      blockId: 'b0001', kind: 'paragraph', sourceRef: { page: 2 },
      fullTextRange: { start: 11, end: fullText.length, unit: 'character', format: 'plain' },
    }],
    tableOfContents: [],
  }, 'pdf');
  assert.deepEqual(prepared.blocks, [{
    blockId: 'b0001', kind: 'paragraph', sourceRef: { page: 2 }, text: 'Passage vérifiable.',
    fullTextRange: { start: 11, end: fullText.length, unit: 'character', format: 'plain' },
  }]);
  assert.equal(fullText.slice(prepared.blocks![0]!.fullTextRange!.start, prepared.blocks![0]!.fullTextRange!.end), prepared.blocks![0]!.text);
});

test('keeps legacy trimmed block text without claiming mismatched provenance offsets', () => {
  const fullText = '  Passage entouré  ';
  const prepared = projectPrepared({
    sourceKind: 'file', fileFormat: 'pdf', fullText, processingLimits: [],
    blocks: [{
      blockId: 'b0001', kind: 'paragraph',
      fullTextRange: { start: 0, end: fullText.length, unit: 'character', format: 'plain' },
    }],
    tableOfContents: [],
  }, 'pdf');
  assert.equal(prepared.blocks![0]!.text, 'Passage entouré');
  assert.equal(prepared.blocks![0]!.fullTextRange, undefined);
});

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
