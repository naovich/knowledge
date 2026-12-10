import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { checkEnrichmentProposal, enrichmentInstructions, readEnrichmentInput } from '../src/notion-enrichment.ts';
import { makeModelNotionEnrichment } from '../src/revision-quiz-model.ts';
import { buildS3Service } from '../src/server.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (text: string) => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
});
const context = { domain: 'Biologie', course: 'Photosynthèse', section: 'Phase claire', notion: 'Phase claire', text: 'La lumière coupe l’eau.' };
const sheet = { kind: 'sheet', keyPoints: ['La lumière  coupe l’eau.'], definitions: [{ term: 'ATP', definition: 'Réserve d’énergie.' }], examples: [], pitfalls: [], questions: ['Que produit la phase claire ?'] };

test('enrichment input and proposals are checked strictly for each kind', () => {
  assert.ok(readEnrichmentInput({ context, level: 'beginner', kind: 'sheet' }));
  assert.equal(readEnrichmentInput({ context, level: 'beginner', kind: 'poem' }), null);
  assert.match(enrichmentInstructions(readEnrichmentInput({ context, level: 'expert', kind: 'practical_case' })!), /reference answer/u);
  assert.ok(checkEnrichmentProposal({ kind: 'examples', examples: [{ type: 'analogie', text: 'Comme une usine.' }] }, 'examples'));
  assert.equal(checkEnrichmentProposal({ kind: 'examples', examples: [{ type: 'poème', text: 'x' }] }, 'examples'), null);
  assert.equal(checkEnrichmentProposal({ ...sheet, questions: [] }, 'sheet'), null);
  assert.equal(checkEnrichmentProposal(sheet, 'examples'), null);
  assert.equal(checkEnrichmentProposal({ kind: 'practical_case', context: 'c', instruction: 'i', criteria: [], referenceAnswer: 'r', hint: 'h' }, 'practical_case'), null);
});

test('the model proposal is tidied, and the route answers only in model mode', async t => {
  const enrich = makeModelNotionEnrichment(model(JSON.stringify(sheet)), undefined, () => {});
  const proposal = await enrich(readEnrichmentInput({ context, level: 'beginner', kind: 'sheet' })!, new AbortController().signal);
  assert.deepEqual(proposal.kind === 'sheet' && proposal.keyPoints, ['La lumière coupe l’eau.']);
  const app = buildS3Service({ enrichmentModel: enrich });
  t.after(() => app.close());
  const request = { method: 'POST' as const, url: '/notion/enrich', payload: { context, level: 'beginner', kind: 'sheet' } };
  assert.equal((await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'mock' } })).statusCode, 400);
  assert.equal((await app.inject({ ...request, headers: { 'x-knowledge-s3-mode': 'model' } })).json().proposal.kind, 'sheet');
});
