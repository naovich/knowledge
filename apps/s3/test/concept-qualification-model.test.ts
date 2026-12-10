import assert from 'node:assert/strict';
import test from 'node:test';

import { MockLanguageModelV3 } from 'ai/test';

import { makeModelConceptQualification } from '../src/concept-qualification-llm.ts';
import { checkModelVerdicts, qualifyConceptsWithModel } from '../src/concept-qualification-model.ts';
import { buildS3Service } from '../src/server.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = (text: string) => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }),
});
const request = {
  sourceId: 'src-1', courseId: 'course-1',
  candidates: [
    { title: 'Révolution de la Terre', description: 'Mouvement de la Terre autour du Soleil en un an.', blockIds: ['b0001'] },
    { title: 'Marée', description: 'Montée et descente de la mer dues à la Lune.', blockIds: ['b0002'] },
    { title: 'Noyau', description: 'Partie centrale de la cellule qui contient l’ADN.', blockIds: ['b0003'] },
    { title: 'Trou noir', blockIds: ['b0004'] },
  ],
  existingNotions: [
    { notionId: 'n-orbite', courseId: 'course-1', title: 'Orbite terrestre', definition: 'Trajectoire annuelle de la Terre autour du Soleil.' },
    { notionId: 'n-lune', courseId: 'course-1', title: 'Phases de la Lune' },
    { notionId: 'n-noyau', courseId: 'course-1', title: 'Noyau', definition: 'Centre de la Terre, fait de fer et de nickel.' },
  ],
};
const verdicts = { verdicts: [
  { index: 0, status: 'already_present', notionIds: ['n-orbite'], rationale: 'La révolution est le parcours annuel déjà décrit par l’orbite terrestre.' },
  { index: 1, status: 'close_to_existing', notionIds: ['n-lune'], rationale: 'Les marées dépendent de la Lune, sans être ses phases.' },
  { index: 2, status: 'uncertain', notionIds: ['n-noyau'], rationale: 'Même mot, mais noyau cellulaire et noyau terrestre diffèrent.' },
  { index: 3, status: 'new_to_course', notionIds: [], rationale: 'Aucune notion du cours ne traite des trous noirs.' },
] };

test('model verdicts are checked against the course and the status rules', () => {
  assert.equal(checkModelVerdicts(verdicts, request)?.length, 4);
  const broken = (change: (rows: typeof verdicts.verdicts) => void) => {
    const copy = structuredClone(verdicts); change(copy.verdicts); return checkModelVerdicts(copy, request);
  };
  assert.equal(broken(rows => { rows[0]!.notionIds = ['n-inconnue']; }), null);
  assert.equal(broken(rows => { rows[3]!.notionIds = ['n-lune']; }), null);
  assert.equal(broken(rows => { rows[1]!.notionIds = []; }), null);
  assert.equal(broken(rows => { rows[0]!.notionIds = ['n-orbite', 'n-lune']; }), null);
  assert.equal(broken(rows => { rows[1]!.index = 0; }), null);
  assert.equal(broken(rows => { rows.pop(); }), null);
  assert.equal(broken(rows => { rows[2]!.status = 'unqualified'; }), null);
  assert.equal(broken(rows => { rows[2]!.rationale = ''; }), null);
});

test('semantic qualification recognises a reformulation the title match misses, and the route needs the opt-in', async t => {
  const qualify = makeModelConceptQualification(model(JSON.stringify(verdicts)), undefined, () => {});
  const result = await qualifyConceptsWithModel(request, qualify, new AbortController().signal);
  assert.equal(result.executionMode, 'model');
  assert.deepEqual(result.notions.map(row => [row.noveltyStatus, row.closestNotions.map(n => n.notionId)]), [
    ['already_present', ['n-orbite']], ['close_to_existing', ['n-lune']], ['uncertain', ['n-noyau']], ['new_to_course', []]]);
  assert.deepEqual(result.notions[0]!.blockIds, ['b0001']);
  assert.equal(result.notions[0]!.closestNotions[0]!.matchKind, 'semantic_model');
  assert.match(result.notions[2]!.rationale, /noyau cellulaire/u);

  const plain = buildS3Service({});
  const app = buildS3Service({ qualificationModel: qualify });
  t.after(async () => { await plain.close(); await app.close(); });
  const inject = (service: typeof app, mode: string) => service.inject({ method: 'POST', url: '/concepts/qualify', payload: request, headers: { 'x-knowledge-s3-mode': mode } });
  assert.equal((await inject(plain, 'model')).statusCode, 400);
  const mock = await inject(app, 'mock');
  assert.equal(mock.headers['x-knowledge-s3-mode'], 'mock');
  assert.equal(mock.json().notions[0].noveltyStatus, 'new_to_course', 'the title match alone misses the reformulation');
  const real = await inject(app, 'model');
  assert.equal(real.headers['x-knowledge-s3-mode'], 'model');
  assert.equal(real.json().notions[0].noveltyStatus, 'already_present');
  const failing = buildS3Service({ qualificationModel: makeModelConceptQualification(model('{"verdicts":[]}'), undefined, () => {}) });
  t.after(() => failing.close());
  assert.equal((await inject(failing, 'model')).statusCode, 502);
});
