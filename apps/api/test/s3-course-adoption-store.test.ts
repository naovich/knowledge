import assert from 'node:assert/strict';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { LearningPlanResultV1 } from '@knowledge/s3-learning-plan-contract';

import { makeCourseStructureStore } from '../src/course-structure.ts';
import { makeCourseStore } from '../src/courses.ts';
import { makeDomainStore } from '../src/domains.ts';
import { ApiError, type Source } from '../src/model.ts';
import { buildS3CourseAdoptionCandidate } from '../src/s3-course-adoption-plan.ts';
import { makeS3CourseProposalRegistry } from '../src/s3-course-proposal-registry.ts';
import { makeSourceStore } from '../src/storage.ts';

const expectError = (code: string) => (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === code;
const expectInvalid = (error: unknown) => error instanceof ApiError && error.status === 400 && error.code === 'INVALID_STRUCTURE_FIELDS';

test('explicitly and atomically appends an attested S3 candidate once on empty temporary storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-s3-adoption-store-'));
  try {
    const domains = await makeDomainStore(root);
    const courses = await makeCourseStore(root, domains.get);
    const sources = await makeSourceStore(root);
    const domain = await domains.create({ name: 'Sciences' });
    let course = await courses.create(domain.id, { name: 'Physique', level: 'beginner' });
    const createdSource = await sources.create('manuel.txt', 'Cours attesté', new TextEncoder().encode('Mouvement et contenu.'),
      { kind: 'text', title: 'Manuel initial' });
    const ready = (blocks: NonNullable<NonNullable<Source['prepared']>['blocks']>): Source => ({
      ...createdSource, status: 'ready', error: undefined, prepared: { fullText: blocks.map(block => block.text).join('\n'), blocks },
    });
    await sources.save(ready([
      { blockId: 'b0001', text: 'Position et trajectoire', kind: 'section_title', sourceRef: { page: 4 } },
      { blockId: 'b0002', text: 'Contenu démontré', kind: 'paragraph', sourceRef: { page: 5 } },
    ]));
    const requireCourse = (domainId: string, courseId: string) => courses.get(domainId, courseId);
    const resolutions: string[][] = [];
    const resolveReferences = async (sourceId: string, blockIds: readonly string[]) => {
      resolutions.push([...blockIds]);
      const { source, blocks, preparedVersion } = await sources.preparedReferences(sourceId, blockIds);
      return blocks.map(block => ({ sourceId, sourceName: source.title ?? source.filename, blockId: block.blockId, preparedVersion,
        ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }) }));
    };
    const store = await makeCourseStructureStore(root, requireCourse, resolveReferences);
    const existing = await store.create(domain.id, course.id, { kind: 'module', parentId: course.id, name: 'Module existant' });
    const snapshotPath = join(root, 'course-structure', `${domain.id}-${course.id}.json`);
    assert.equal((JSON.parse(await readFile(snapshotPath, 'utf8')) as { schemaVersion: number }).schemaVersion, 2,
      'a structure without S3 data stays readable by the previous schema reader');

    const result = (title: string): LearningPlanResultV1 => ({
      contractVersion: '1', kind: 'learning_plan', targetLevel: 'advanced', title,
      modules: [{ moduleId: 'module-1', title: 'Mécanique', blocks: [
        { blockId: 'plan-block-1', title: 'Repères', learningObjective: 'Choisir un repère adapté.', provenance: {
          kind: 'source', references: [{ sourceId: createdSource.id, blockIds: ['b0001', 'b0002'] }],
        } },
        { blockId: 'plan-block-2', title: 'Exercice guidé', learningObjective: 'Comparer deux modèles.', provenance: {
          kind: 'generated', disclosure: 'generated_without_source',
        } },
      ] }], warnings: [], unusableSources: [],
    });
    const candidate = async (title: string, expectedCourse = course) => {
      const source = await sources.preparedSnapshot(createdSource.id);
      const structure = await store.snapshot(domain.id, course.id);
      return buildS3CourseAdoptionCandidate(result(title), {
        course: { id: expectedCourse.id, revision: expectedCourse.revision, level: expectedCourse.level },
        structureRevision: structure.structureRevision,
        corpusSourceIds: [createdSource.id],
        sourceVersions: [{ sourceId: createdSource.id, preparedVersion: source.preparedVersion }],
        trustedSources: [{ sourceId: createdSource.id, sourceName: 'Nom présenté', preparedVersion: source.preparedVersion,
          blocks: source.prepared.blocks!.map(block => ({ blockId: block.blockId, text: block.text, kind: block.kind,
            ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }) })) }],
      });
    };

    const built = await candidate('Adoption initiale');
    const registry = makeS3CourseProposalRegistry();
    const recorded = registry.register({ domainId: domain.id, courseId: course.id, candidate: built });
    const retained = registry.get({ domainId: domain.id, courseId: course.id, proposalId: recorded.proposalId,
      courseRevision: course.revision, structureRevision: built.course.expectedStructureRevision });
    const payload = retained.candidate;
    assert.deepEqual(payload, built, 'the real backend-built candidate survives storage in the registry');
    const forged = JSON.parse(JSON.stringify(payload)) as { modules: { chapters: { origin: { provenance: { refs: { blockId: unknown }[] } } }[] }[] };
    forged.modules[0]!.chapters[0]!.origin.provenance.refs[0]!.blockId = ['b0001'];
    await assert.rejects(store.applyS3Candidate(domain.id, course.id, forged), expectInvalid, 'a non-string block ID is never coerced');
    await assert.rejects(store.applyS3Candidate(domain.id, course.id, { ...payload,
      notices: [{ code: ['S3_WARNING'], message: 'Avertissement' }],
    }), expectInvalid, 'a non-string notice code is never coerced');
    await assert.rejects(store.applyS3Candidate(domain.id, course.id, { ...payload,
      notices: Array.from({ length: 65 }, () => ({ code: 'S3_WARNING', message: 'Avertissement' })),
    }), expectInvalid, 'notices are bounded before serialization');
    const otherCourse = await courses.create(domain.id, { name: 'Chimie', level: 'beginner' });
    await assert.rejects(store.applyS3Candidate(domain.id, otherCourse.id, payload), expectInvalid, 'a candidate is bound to its course');
    const [first, replay] = await Promise.all([
      store.applyS3Candidate(domain.id, course.id, payload),
      store.applyS3Candidate(domain.id, course.id, payload),
    ]);
    assert.deepEqual(new Set([first.replayed, replay.replayed]), new Set([false, true]));
    assert.deepEqual(resolutions, [['b0001', 'b0002']], 'the authoritative prepared snapshot is read once immediately before the first write');
    const snapshot = await store.snapshot(domain.id, course.id);
    assert.equal(snapshot.structureRevision, 2);
    assert.equal(snapshot.nodes.length, 5);
    assert.equal(snapshot.nodes[0]?.id, existing.id, 'existing nodes are preserved');
    assert.deepEqual(snapshot.nodes.map(node => node.kind), ['module', 'module', 'chapter', 'section', 'chapter']);
    assert.equal(snapshot.nodes[3]?.name, 'Position et trajectoire');
    assert.deepEqual(snapshot.nodes[3]?.origin, {
      kind: 's3-learning-plan', proposalKind: 's3-mock-preview', executionMode: 'mock', disclosure: 'S3 mock — pas une IA',
      targetLevel: 'advanced', planModuleId: 'module-1', planBlockId: 'plan-block-1', provenanceKind: 'source',
      refs: [{ sourceId: createdSource.id, sourceName: 'Manuel initial', blockId: 'b0001', preparedVersion: payload.sourceVersions[0]!.preparedVersion, page: 4 }],
    }, 'only the attested section is appended and its browser-facing evidence is replaced by the current authoritative reference');
    assert.equal(snapshot.nodes[4]?.origin?.kind, 's3-learning-plan');
    assert.equal(snapshot.nodes[4]?.origin?.targetLevel, 'advanced');
    assert.equal((await courses.get(domain.id, course.id)).level, 'beginner', 'the S3 target level never changes the course');

    const disk = JSON.parse(await readFile(snapshotPath, 'utf8')) as { schemaVersion: number; appliedS3Candidates: object };
    assert.equal(disk.schemaVersion, 3);
    assert.equal(Object.keys(disk.appliedS3Candidates).length, 1);
    assert.equal((await lstat(snapshotPath)).mode & 0o777, 0o600);
    const reopened = await makeCourseStructureStore(root, requireCourse, resolveReferences);
    assert.equal((await reopened.applyS3Candidate(domain.id, course.id, payload)).replayed, true);
    assert.equal(resolutions.length, 1, 'a persisted exact replay does not depend on later source reads');

    const staleStructurePayload = await candidate('Structure périmée');
    await store.create(domain.id, course.id, { kind: 'module', parentId: course.id, name: 'Ajout concurrent' });
    const beforeStaleStructure = await store.snapshot(domain.id, course.id);
    await assert.rejects(store.applyS3Candidate(domain.id, course.id, staleStructurePayload), expectError('STALE_STRUCTURE_REVISION'));
    assert.deepEqual(await store.snapshot(domain.id, course.id), beforeStaleStructure);

    const unverifiablePayload = await candidate('Cours non vérifiable');
    const blind = await makeCourseStructureStore(root, async () => undefined, resolveReferences);
    await assert.rejects(blind.applyS3Candidate(domain.id, course.id, unverifiablePayload), expectError('STALE_S3_COURSE_REVISION'),
      'the course revision check fails closed when the current course cannot be inspected');
    assert.deepEqual(await store.snapshot(domain.id, course.id), beforeStaleStructure);

    const staleCoursePayload = await candidate('Cours périmé');
    course = await courses.update(domain.id, course.id, { expectedRevision: course.revision, level: 'intermediate' });
    const beforeStaleCourse = await store.snapshot(domain.id, course.id);
    await assert.rejects(store.applyS3Candidate(domain.id, course.id, staleCoursePayload), expectError('STALE_S3_COURSE_REVISION'));
    assert.deepEqual(await store.snapshot(domain.id, course.id), beforeStaleCourse);

    const staleSourcePayload = await candidate('Source périmée');
    await sources.save(ready([
      { blockId: 'b0001', text: 'Titre modifié', kind: 'section_title', sourceRef: { page: 4 } },
      { blockId: 'b0002', text: 'Contenu démontré', kind: 'paragraph', sourceRef: { page: 5 } },
    ]));
    const beforeStaleSource = await store.snapshot(domain.id, course.id);
    await assert.rejects(store.applyS3Candidate(domain.id, course.id, staleSourcePayload), expectError('STALE_S3_SOURCE'));
    assert.deepEqual(await store.snapshot(domain.id, course.id), beforeStaleSource, 'failed validation cannot publish a partial append');

    const tampered = JSON.parse(await readFile(snapshotPath, 'utf8')) as { nodes: { kind: string; origin?: { provenanceKind?: string } }[] };
    tampered.nodes.find(node => node.kind === 'section')!.origin!.provenanceKind = 'module';
    await writeFile(snapshotPath, JSON.stringify(tampered));
    await assert.rejects(store.list(domain.id, course.id), /fichier de structure Knowledge est invalide/,
      'an S3 origin inconsistent with its node kind is rejected on read');
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
