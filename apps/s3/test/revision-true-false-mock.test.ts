import assert from 'node:assert/strict';
import test from 'node:test';
import { correctMockTrueFalse, prepareMockTrueFalse } from '../src/revision-true-false-mock.ts';

const target = { notionId: 'cache', label: 'Cache' };
const blocks = [
  { blockId: 'a', text: 'Le cache conserve temporairement un résultat.' },
  { blockId: 'b', text: 'L’invalidation retire une entrée devenue obsolète.' },
];
const support = [{ sourceId: 's1', blocks }];

test('quotes only exact passages and keeps feedback distinct from the prompt', () => {
  for (const variant of ['matching', 'different'] as const) {
    const prepared = prepareMockTrueFalse(target, support, variant)!;
    assert.equal(prepared.prompt.target.notionId, target.notionId);
    assert.deepEqual(Object.keys(prepared.prompt).sort(), ['assertion', 'kind', 'passage', 'questionId', 'target']);
    assert.equal(prepared.prompt.assertion, `Ce passage commence par : « ${blocks[variant === 'matching' ? 0 : 1]!.text} ».`);
    const result = correctMockTrueFalse(prepared, { choice: variant === 'matching', justification: 'Le texte ne correspond pas toujours.' });
    assert.equal(result.kind, 'revision_true_false_feedback');
    if (result.kind !== 'revision_true_false_feedback') throw new Error('Expected feedback');
    assert.equal(result.correct, true);
    assert.equal(result.primaryQuote, blocks[0]!.text);
    assert.equal(result.quotedFrom.blockId, variant === 'matching' ? 'a' : 'b');
    assert.equal(result.justificationAssessed, false);
    assert.equal(result.establishesMastery, false);
  }
});

test('rejects empty or substantively identical material instead of making up a passage', () => {
  assert.equal(prepareMockTrueFalse(target, [], 'matching'), null);
  assert.equal(prepareMockTrueFalse(target, [{ sourceId: 's1', blocks: [blocks[0]!] }], 'different'), null);
  assert.equal(prepareMockTrueFalse(target, [{ sourceId: 's1', blocks: [blocks[0]!, { blockId: 'b', text: blocks[0]!.text + ' Fin.' }] }], 'different'), null);
});

test('requires a decision and nonempty bounded justification before revealing correction', () => {
  const q = prepareMockTrueFalse(target, support, 'different')!;
  assert.deepEqual(correctMockTrueFalse(q, { choice: true, justification: '  ' }), { kind: 'unanswered' });
  assert.deepEqual(correctMockTrueFalse(q, { choice: null, justification: 'Texte' }), { kind: 'unanswered' });
  assert.deepEqual(correctMockTrueFalse(q, { choice: false, justification: 'a'.repeat(4_001) }), { kind: 'unanswered' });
  const result = correctMockTrueFalse(q, { choice: true, justification: 'Ma justification' });
  assert.equal(result.kind, 'revision_true_false_feedback');
  if (result.kind === 'revision_true_false_feedback') assert.equal(result.correct, false);
});
