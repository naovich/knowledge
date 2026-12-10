import assert from 'node:assert/strict';
import test from 'node:test';

import { buildS3Service } from '../../s3/src/server.ts';
import { makeDetectedNotionActions, makeQualifiedNotions } from '../src/s3-qualified-notions.ts';
import type { ConceptAnalysis } from '../src/semantic-analysis.ts';
import type { StructureNode } from '../src/course-structure.ts';

const domainId = '11111111-1111-4111-8111-111111111111', courseId = '22222222-2222-4222-8222-222222222222';
const sectionId = '33333333-3333-4333-8333-333333333333', sourceId = '44444444-4444-4444-8444-444444444444';
const analysis = (title: string, blockId: string): ConceptAnalysis => ({ status: 'ready', warnings: [], generatedAt: '2026-12-10T00:00:00.000Z',
  executionMode: 'mock', candidates: [{ title, description: title + ' décrite par le livre.', citations: [{ blockId } as never] }] });
const node = (id: string, kind: StructureNode['kind'], parentId: string): StructureNode =>
  ({ id, kind, parentId, name: kind + ' ' + id.slice(0, 4), description: '', goal: '', position: 0, revision: 1 });

test('E11-US07: the notions of one book chapter are compared and added to a course with their source passage', async t => {
  const s3 = buildS3Service({});
  const port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  t.after(() => s3.close());
  const read: Array<string | undefined> = [];
  const deps: Parameters<typeof makeQualifiedNotions>[0] = {
    port, decisions: { read: async () => ({ status: 'undecided', revision: 0 }) as never },
    readAnalysis: async (_id, partId) => {
      read.push(partId);
      return { analysis: partId === 'outline-1' ? analysis('Planète', 'b0004') : partId === undefined ? analysis('Étoile', 'b0002') : null };
    },
    readReferences: async () => ({ preparedVersion: 'v'.repeat(64), blocks: [{ blockId: 'b0002', sourceRef: { page: 1 } }, { blockId: 'b0004', sourceRef: { page: 2 } }] }),
    readCourseContext: async () => ({ notions: [], structureRevision: 3,
      nodes: [node('m0000000', 'module', courseId), node('c0000000', 'chapter', 'm0000000'), { ...node(sectionId, 'section', 'c0000000') }] }),
  };
  const qualify = makeQualifiedNotions(deps);
  const chapter = await qualify(sourceId, { domainId, courseId, partId: 'outline-1' });
  assert.deepEqual([chapter.partId, chapter.notions.map(item => item.title), chapter.notions[0]!.references], ['outline-1', ['Planète'], [{ blockId: 'b0004', page: 2 }]]);
  const whole = await qualify(sourceId, { domainId, courseId });
  assert.deepEqual(['partId' in whole, whole.notions.map(item => item.title)], [false, ['Étoile']]);
  assert.notEqual(chapter.notions[0]!.candidateKey, whole.notions[0]!.candidateKey, 'different candidates, different keys');
  // The same candidate found on the whole source and on its chapter shares one key, so one decision and one adoption.
  const same = makeQualifiedNotions({ ...deps, readAnalysis: async () => ({ analysis: analysis('Planète', 'b0004') }) });
  assert.equal((await same(sourceId, { domainId, courseId })).notions[0]!.candidateKey, chapter.notions[0]!.candidateKey);
  await assert.rejects(qualify(sourceId, { domainId, courseId, partId: 'outline-9' }), { code: 'S2_CONCEPTS_REQUIRED' });
  await assert.rejects(qualify(sourceId, { domainId, courseId, partId: '../x' }), { code: 'INVALID_QUALIFICATION_SCOPE' });
  await assert.rejects(qualify(sourceId, { domainId, courseId, partId: 'outline-1', extra: 1 }), { code: 'INVALID_QUALIFICATION_SCOPE' });

  const created: unknown[] = [];
  const actions = makeDetectedNotionActions(qualify, {
    get: async () => { throw new Error('not used'); },
    createFromDetection: async (...args: unknown[]) => { created.push(args); return { id: 'n1' } as never; },
  } as never, { read: async () => ({ status: 'undecided', revision: 0 }), set: async () => ({}) } as never);
  const adoption = { domainId, courseId, sectionId, candidateKey: chapter.notions[0]!.candidateKey, confirm: true, expectedDecisionRevision: 0,
    placement: 'manual', expectedStructureRevision: 3 };
  await assert.rejects(actions.adopt(sourceId, adoption), { code: 'S3_QUALIFICATION_STALE' }, 'this chapter candidate is not in the whole-source analysis');
  await actions.adopt(sourceId, { ...adoption, partId: 'outline-1' });
  const [, , , input, origin] = created[0] as [string, string, string, { name: string }, { sourceId: string; blockIds: string[]; partId?: string }];
  assert.deepEqual([input.name, origin.sourceId, origin.blockIds, origin.partId], ['Planète', sourceId, ['b0004'], 'outline-1']);
  assert.ok(read.includes('outline-1'));
});
