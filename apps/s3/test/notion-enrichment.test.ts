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

test('lessons follow their approach: three to seven sections, and an 80/20 lesson starts with the essential part', () => {
  const sections = [
    { heading: 'L’idée', text: 'La lumière fournit l’énergie.' },
    { heading: 'Le vocabulaire', text: 'Chlorophylle : pigment vert.\n\nATP : réserve d’énergie.' },
    { heading: 'En résumé', text: 'Lumière, eau, énergie.' },
  ];
  assert.deepEqual(checkEnrichmentProposal({ kind: 'lesson_initial', sections }, 'lesson_initial'), { kind: 'lesson_initial', sections });
  assert.equal(checkEnrichmentProposal({ kind: 'lesson_initial', sections: sections.slice(0, 2) }, 'lesson_initial'), null);
  assert.equal(checkEnrichmentProposal({ kind: 'lesson_deep', sections }, 'lesson_initial'), null);
  const tiered = sections.map((item, index) => ({ ...item, tier: (['essentiel', 'essentiel', 'utile'] as const)[index] }));
  assert.ok(checkEnrichmentProposal({ kind: 'lesson_essentials', sections: tiered }, 'lesson_essentials'));
  assert.equal(checkEnrichmentProposal({ kind: 'lesson_essentials', sections }, 'lesson_essentials'), null, 'tier required');
  assert.equal(checkEnrichmentProposal({ kind: 'lesson_essentials', sections: [...tiered].reverse() }, 'lesson_essentials'), null, 'essential first');
  assert.equal(checkEnrichmentProposal({ kind: 'lesson_initial', sections: tiered }, 'lesson_initial'), null, 'no tier outside 80/20');
  assert.match(enrichmentInstructions(readEnrichmentInput({ context, level: 'beginner', kind: 'lesson_initial' })!), /starts from zero/u);
  assert.match(enrichmentInstructions(readEnrichmentInput({ context, level: 'expert', kind: 'lesson_deep' })!), /nuances, limits/u);
});

test('a model lesson loses Markdown bold markers', async () => {
  const lesson = { kind: 'lesson_deep', sections: ['Un', 'Deux', 'Trois'].map(heading => ({ heading, text: 'Le **NADPH** porte des électrons.' })) };
  const enrich = makeModelNotionEnrichment(model(JSON.stringify(lesson)), undefined, () => {});
  const proposal = await enrich(readEnrichmentInput({ context, level: 'expert', kind: 'lesson_deep' })!, new AbortController().signal);
  assert.equal(proposal.kind === 'lesson_deep' && proposal.sections[0]!.text, 'Le NADPH porte des électrons.');
  const code = { kind: 'practical_case', context: 'Calcule une aire.', instruction: 'Écris la formule.', criteria: ['Formule juste'],
    referenceAnswer: 'aire = a**2 + b**2', hint: 'Pense aux carrés.' };
  const kept = await makeModelNotionEnrichment(model(JSON.stringify(code)), undefined, () => {})(
    readEnrichmentInput({ context, level: 'expert', kind: 'practical_case' })!, new AbortController().signal);
  assert.equal(kept.kind === 'practical_case' && kept.referenceAnswer, 'aire = a**2 + b**2', 'only lessons are cleaned');
});

test('a guided exercise has a statement, two to five steps with a hint each, and a solution it does not reveal', () => {
  const exercise = { kind: 'exercise', statement: 'Une plante est éclairée pendant une heure.', solution: 'La lumière coupe l’eau et libère du dioxygène, d’où les bulles.',
    steps: [{ instruction: 'Repère où a lieu la phase claire.', hint: 'Pense aux chloroplastes.' }, { instruction: 'Dis ce que devient l’eau.', hint: 'Elle est coupée.' }] };
  assert.deepEqual(checkEnrichmentProposal(exercise, 'exercise'), exercise);
  assert.equal(checkEnrichmentProposal({ ...exercise, steps: exercise.steps.slice(0, 1) }, 'exercise'), null);
  assert.equal(checkEnrichmentProposal({ ...exercise, steps: [{ instruction: 'x' }, ...exercise.steps] }, 'exercise'), null);
  assert.equal(checkEnrichmentProposal({ ...exercise, steps: [...exercise.steps, { instruction: 'Conclus.', hint: exercise.solution }] }, 'exercise'), null, 'a hint cannot give the solution');
  const restated = { ...exercise, solution: 'Repère où a lieu la phase claire.\nDans les thylakoïdes, la lumière coupe l’eau.' };
  assert.deepEqual(checkEnrichmentProposal(restated, 'exercise'), restated, 'the solution may restate a step');
  assert.equal(checkEnrichmentProposal(exercise, 'practical_case'), null);
  assert.match(enrichmentInstructions(readEnrichmentInput({ context, level: 'beginner', kind: 'exercise' })!), /guided exercise/u);
});

test('a proposal whose root key is "type" instead of "kind" is accepted for the kind asked for only', async () => {
  const ask = (payload: unknown) => makeModelNotionEnrichment(model(JSON.stringify(payload)), undefined, () => {})(
    readEnrichmentInput({ context, level: 'beginner', kind: 'examples' })!, new AbortController().signal);
  const examples = [{ type: 'analogie', text: 'Comme une usine.' }];
  assert.deepEqual(await ask({ type: 'examples', examples }), { kind: 'examples', examples });
  await assert.rejects(ask({ type: 'sheet', examples }));
  await assert.rejects(ask({ kind: 'examples', type: 'examples', examples }));
});
