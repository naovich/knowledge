import assert from 'node:assert/strict';
import test from 'node:test';

import type { ConceptQualificationModel } from '../../s3/src/concept-qualification-model.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { makeDetectedNotionActions, makeQualifiedNotions } from '../src/s3-qualified-notions.ts';
import type { ConceptAnalysis } from '../src/semantic-analysis.ts';

const domainId = '11111111-1111-4111-8111-111111111111', courseId = '22222222-2222-4222-8222-222222222222';
const sourceId = '44444444-4444-4444-8444-444444444444', orbitId = '55555555-5555-4555-8555-555555555555';
const analysis: ConceptAnalysis = { status: 'ready', warnings: [], generatedAt: '2026-12-10T00:00:00.000Z', executionMode: 'mock', candidates: [
  { title: 'Révolution de la Terre', description: 'Mouvement annuel de la Terre autour du Soleil.', citations: [{ blockId: 'b0001' } as never] },
  { title: 'Trou noir', citations: [{ blockId: 'b0002' } as never] },
] };
const orbit = { id: orbitId, sectionId: '33333333-3333-4333-8333-333333333333', revision: 1, name: 'Orbite terrestre', definition: 'Trajectoire annuelle de la Terre autour du Soleil.' };

test('E2-US05/E2-US13: the course notions are classified by meaning when the model is enabled, with a fallback', async t => {
  let calls = 0, answer: 'good' | 'unknown-notion' | 'fail' = 'good';
  const model: ConceptQualificationModel = async request => {
    calls++;
    if (answer === 'fail') throw new Error('provider down');
    return [
      { index: 0, status: 'already_present', notionIds: [answer === 'unknown-notion' ? 'n-x' : request.existingNotions[0]!.notionId], rationale: 'La révolution annuelle est l’orbite terrestre.' },
      { index: 1, status: 'new_to_course', notionIds: [], rationale: 'Le cours ne parle pas des trous noirs.' },
    ];
  };
  const s3 = buildS3Service({ qualificationModel: model });
  const port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => s3.close());
  const deps: Parameters<typeof makeQualifiedNotions>[0] = {
    port, modelEnabled: true, decisions: { read: async () => ({ status: 'undecided', revision: 0 }) as never },
    readAnalysis: async () => ({ analysis }),
    readReferences: async () => ({ preparedVersion: 'v'.repeat(64), blocks: [{ blockId: 'b0001', sourceRef: { page: 1 } }, { blockId: 'b0002' }] }),
    readCourseContext: async () => ({ notions: [orbit as never], nodes: [], structureRevision: 1 }),
  };
  const qualify = makeQualifiedNotions(deps);
  const semantic = await qualify(sourceId, { domainId, courseId });
  assert.equal(semantic.mode, 'model');
  assert.deepEqual(semantic.notions.map(row => [row.title, row.status, row.matches.map(m => [m.name, m.matchKind])]), [
    ['Révolution de la Terre', 'already_present', [['Orbite terrestre', 'semantic_model']]], ['Trou noir', 'new_to_course', []]]);
  assert.match((semantic.notions[0] as { rationale?: string }).rationale!, /orbite terrestre/u);
  // Adopting or deciding re-reads the verdicts already shown and never calls the model.
  await qualify(sourceId, { domainId, courseId });
  assert.equal(calls, 1);
  const created: unknown[] = [];
  const actions = makeDetectedNotionActions(qualify, { get: async () => { throw new Error('unused'); },
    createFromDetection: async (...args: unknown[]) => { created.push(args); return { id: 'n2' } as never; } } as never,
    { read: async () => ({ status: 'undecided', revision: 0 }), set: async () => ({ status: 'pending', revision: 1 }) } as never);
  await actions.decide(sourceId, { domainId, courseId, candidateKey: semantic.notions[1]!.candidateKey, status: 'pending', expectedRevision: 0 });
  // « Already present » from the model is advice: the learner may still add it as another notion (no exact title match).
  await actions.adopt(sourceId, { domainId, courseId, sectionId: orbit.sectionId, candidateKey: semantic.notions[0]!.candidateKey, confirm: true,
    expectedDecisionRevision: 0, placement: 'manual', expectedStructureRevision: 1 }).catch(error => assert.equal(error.code, 'DETECTION_PLACEMENT_CHANGED'));
  assert.equal(calls, 1);
  const uncached = makeQualifiedNotions(deps);
  assert.equal((await uncached(sourceId, { domainId, courseId }, { semantic: 'cached' })).mode, 'mock', 'a cache miss uses the title match');
  assert.equal(calls, 1);

  // The title match alone (comparison of courses, or model off) misses the reformulation.
  const titles = await qualify(sourceId, { domainId, courseId }, { semantic: false });
  assert.equal(titles.mode, 'mock');
  assert.equal(titles.notions[0]!.status, 'new_to_course');

  // A verdict citing a notion outside the course, or a provider failure, falls back to the title match and says so.
  for (const failure of ['unknown-notion', 'fail'] as const) {
    answer = failure;
    const fresh = makeQualifiedNotions(deps);
    const fallback = await fresh(sourceId, { domainId, courseId });
    assert.deepEqual([fallback.mode, (fallback as { modelFallback?: boolean }).modelFallback, fallback.notions[0]!.status], ['mock', true, 'new_to_course']);
  }

  // An S3 without the model opt-in is remembered: no warning loop, no second model request.
  const plain = buildS3Service({});
  const plainPort = Number(new URL(await plain.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => plain.close());
  const off = makeQualifiedNotions({ ...deps, port: plainPort });
  const quiet = console.error;
  console.error = () => {};
  try {
    const first = await off(sourceId, { domainId, courseId });
    const second = await off(sourceId, { domainId, courseId });
    assert.deepEqual([first.mode, 'modelFallback' in first, second.mode, 'modelFallback' in second], ['mock', false, 'mock', false]);
  } finally { console.error = quiet; }
});
