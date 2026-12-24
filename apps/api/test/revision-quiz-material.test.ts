import { randomUUID } from 'node:crypto';
import { buildApi } from '../src/server.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import { revisionQuizMockGenerator } from '../../s3/src/revision-quiz-mock.ts';
import { revisionQuizContractVersion, type PreparedRevisionQuizQuestionV1, type RevisionQuizRequestV1 } from '../../s3/src/revision-quiz.ts';
import { generateRevisionQuiz, RevisionQuizGenerationError } from '../src/revision-quiz-generation.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { LearningPlanResultV1 } from '@knowledge/s3-learning-plan-contract';

import { makeCourseStructureStore } from '../src/course-structure.ts';
import { makeCourseStore } from '../src/courses.ts';
import { makeDomainStore } from '../src/domains.ts';
import type { Source } from '../src/model.ts';
import { makeNotionStore } from '../src/notions.ts';
import { buildRevisionQuizMaterial, RevisionQuizMaterialError } from '../src/revision-quiz-material.ts';
import { buildS3CourseAdoptionCandidate } from '../src/s3-course-adoption-plan.ts';
import { makeSourceStore } from '../src/storage.ts';

async function createFixtureEnv(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-quiz-material-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const domains = await makeDomainStore(root);
  const courses = await makeCourseStore(root, domains.get);
  const sources = await makeSourceStore(root);
  const structure = await makeCourseStructureStore(
    root,
    (domainId, courseId) => courses.get(domainId, courseId),
    async (sourceId, blockIds) => {
      const resolved = await sources.preparedReferences(sourceId, blockIds);
      return resolved.blocks.map(block => ({
        sourceId,
        sourceName: resolved.source.title ?? resolved.source.filename,
        blockId: block.blockId,
        preparedVersion: resolved.preparedVersion,
        ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }),
      }));
    },
  );
  const notions = await makeNotionStore(root, async (domainId, courseId, sectionId) => {
    const node = await structure.get(domainId, courseId, sectionId);
    if (node.kind !== 'section') throw new Error('Expected a section.');
    return node;
  });

  const domain = await domains.create({ name: 'Informatique' });
  const course = await courses.create(domain.id, { name: 'Protocoles HTTP', level: 'intermediate' });
  const otherCourse = await courses.create(domain.id, { name: 'Autre cours', level: 'beginner' });

  const createdSource = await sources.create(
    'http-cache.txt',
    'Support HTTP',
    new TextEncoder().encode('ETag et Cache-Control'),
    { kind: 'text', title: 'RFC Cache' },
  );
  const readyBlocks: NonNullable<NonNullable<Source['prepared']>['blocks']> = [
    { blockId: 'b0001', text: 'Cache-Control fixe la durée maximale de fraîcheur.', kind: 'section_title', sourceRef: { page: 2 } },
    { blockId: 'b0002', text: 'ETag permet la validation conditionnelle via If-None-Match.', kind: 'paragraph', sourceRef: { page: 3 } },
  ];
  await sources.save({
    ...createdSource,
    status: 'ready',
    error: undefined,
    prepared: { fullText: readyBlocks.map(b => b.text).join('\n'), blocks: readyBlocks },
  });

  const sourceSnapshot = await sources.preparedSnapshot(createdSource.id);
  const structureSnapshot = await structure.snapshot(domain.id, course.id);
  const plan: LearningPlanResultV1 = {
    contractVersion: '1',
    kind: 'learning_plan',
    targetLevel: 'intermediate',
    title: 'Plan HTTP',
    modules: [
      {
        moduleId: 'mod-1',
        title: 'Mise en cache',
        blocks: [
          {
            blockId: 'blk-1',
            title: 'Validation conditionnelle',
            learningObjective: 'Comprendre ETag.',
            provenance: {
              kind: 'source',
              references: [{ sourceId: createdSource.id, blockIds: ['b0001', 'b0002'] }],
            },
          },
        ],
      },
    ],
    warnings: [],
    unusableSources: [],
  };
  const candidate = buildS3CourseAdoptionCandidate(plan, {
    course: { id: course.id, revision: course.revision, level: course.level },
    structureRevision: structureSnapshot.structureRevision,
    corpusSourceIds: [createdSource.id],
    sourceVersions: [{ sourceId: createdSource.id, preparedVersion: sourceSnapshot.preparedVersion }],
    trustedSources: [
      {
        sourceId: createdSource.id,
        sourceName: 'RFC Cache',
        preparedVersion: sourceSnapshot.preparedVersion,
        blocks: readyBlocks.map(block => ({
          blockId: block.blockId,
          text: block.text,
          kind: block.kind,
          ...(block.sourceRef?.page === undefined ? {} : { page: block.sourceRef.page }),
        })),
      },
    ],
  });
  await structure.applyS3Candidate(domain.id, course.id, candidate);

  const nodes = await structure.list(domain.id, course.id);
  const s3Chapter = nodes.find(node => node.kind === 'chapter')!;
  const s3Section = nodes.find(node => node.kind === 'section')!;

  const s3Notion = await notions.create(domain.id, course.id, s3Section.id, {
    name: 'Validation ETag',
  });

  // Ordinary module/chapter/section (no S3 origin) plus another ordinary section under the S3 chapter.
  const plainModule = await structure.create(domain.id, course.id, {
    kind: 'module',
    parentId: course.id,
    name: 'Module manuel',
  });
  const plainChapter = await structure.create(domain.id, course.id, {
    kind: 'chapter',
    parentId: plainModule.id,
    name: 'Chapitre manuel',
  });
  const plainSection = await structure.create(domain.id, course.id, {
    kind: 'section',
    parentId: plainChapter.id,
    name: 'Section manuelle',
  });
  const plainNotion = await notions.create(domain.id, course.id, plainSection.id, {
    name: 'Notion libre',
  });

  const ordinarySectionUnderS3Chapter = await structure.create(domain.id, course.id, {
    kind: 'section',
    parentId: s3Chapter.id,
    name: 'Section ajoutée à la main',
  });
  const notionUnderS3Chapter = await notions.create(domain.id, course.id, ordinarySectionUnderS3Chapter.id, {
    name: 'Notion sous chapitre S3',
  });

  return {
    root,domain,
    course,
    otherCourse,
    sources,
    structure,
    notions,
    createdSource,
    sourceSnapshot,
    s3Chapter,
    s3Section,
    s3Notion,
    plainSection,
    plainNotion,
    ordinarySectionUnderS3Chapter,
    notionUnderS3Chapter,
  };
}


test('requires a deliberately picked, persisted source reference from the exact section and notion', async t => {
  const data = await createFixtureEnv(t);
  const scope = { domainId: data.domain.id, courseId: data.course.id, sectionId: data.s3Section.id, notionId: data.s3Notion.id };
  const b1 = { sourceId: data.createdSource.id, blockId: 'b0001' };
  const input = { ...scope, picks: [b1] };
  const result = await buildRevisionQuizMaterial(input, data);
  assert.equal(result.target.notionId, scope.notionId);
  assert.equal(result.target.label, data.s3Notion.name);
  assert.deepEqual(result.support, [{ sourceId: b1.sourceId, blocks: [{ blockId: b1.blockId,
    text: 'Cache-Control fixe la durée maximale de fraîcheur.' }] }]);
  const check = (code: string) => (error: unknown) => error instanceof RevisionQuizMaterialError && error.code === code;
  await assert.rejects(buildRevisionQuizMaterial({ ...input, picks: [] }, data), check('INVALID_PICKS'));
  await assert.rejects(buildRevisionQuizMaterial({ ...input, picks: Array(65).fill(b1) }, data), check('INVALID_PICKS'));
  await assert.rejects(buildRevisionQuizMaterial({ ...input, picks: Array(1) }, data), check('INVALID_PICKS'));

  await assert.rejects(buildRevisionQuizMaterial({ ...input, picks: [b1,b1] }, data), check('DUPLICATE_PICK'));
  await assert.rejects(buildRevisionQuizMaterial({ ...input, picks: [{ ...b1, preparedVersion: data.sourceSnapshot.preparedVersion }] }, data), check('INVALID_PICKS'));
  await assert.rejects(buildRevisionQuizMaterial({ ...input, picks: [{ ...b1, blockId: 'b0002' }] }, data), check('UNATTESTED_REF'));
  await assert.rejects(buildRevisionQuizMaterial({ ...input, courseId: data.otherCourse.id }, data));
  await assert.rejects(buildRevisionQuizMaterial({ ...input, sectionId: data.ordinarySectionUnderS3Chapter.id,
    notionId: data.notionUnderS3Chapter.id }, data), check('UNATTESTED_SECTION'));
  const ready = await data.sources.preparedSnapshot(b1.sourceId);
  const text = 'Préparation fictive modifiée.';
  await data.sources.save({ ...ready.source, prepared: { fullText: text,
    blocks: [{ blockId: 'b0001', text, kind: 'section_title' }] } });
  await assert.rejects(buildRevisionQuizMaterial(input, data), (error: unknown) =>
    error instanceof Error && 'code' in error && error.code === 'SOURCE_CHANGED');
});

function fakeQuestion(request: RevisionQuizRequestV1): PreparedRevisionQuizQuestionV1 {
  const firstSource = request.support[0]!;
  const firstBlock = firstSource.blocks[0]!;
  return {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_single_choice',
    questionId: 'q-1',
    targetNotionId: request.target.notionId,
    stem: `Quelle affirmation est exacte à propos de ${request.target.label} ?`,
    choices: [
      { choiceId: 'c1', text: 'Réponse attestée par le bloc source' },
      { choiceId: 'c2', text: 'Distracteur hors champ' },
      { choiceId: 'c3', text: 'Distracteur contradictoire' },
    ],
    correctChoiceId: 'c1',
    choiceExplanations: [
      { choiceId: 'c1', explanation: 'Correspond exactement au bloc cité.' },
      { choiceId: 'c2', explanation: 'Ne figure pas dans le support cité.' },
      { choiceId: 'c3', explanation: 'Contredit le support cité.' },
    ],
    improvementHint: 'Relire le passage cité de la section.',
    references: [{ sourceId: firstSource.sourceId, blockIds: [firstBlock.blockId] }],
  };
}


test('explicit generation uses verified material once and never returns a stale correction', async t => {
  const data = await createFixtureEnv(t);
  const input = { domainId: data.domain.id, courseId: data.course.id, sectionId: data.s3Section.id, notionId: data.s3Notion.id,
    picks: [{ sourceId: data.createdSource.id, blockId: 'b0001' }] };
  let calls = 0;
  const check = (code: string) => (error: unknown) => error instanceof RevisionQuizGenerationError && error.code === code;
  const transport = { async generate(request: RevisionQuizRequestV1) { calls++; return fakeQuestion(request); } };
  await assert.rejects(generateRevisionQuiz(input, data, transport), check('PERMISSION_DENIED'));
  const signal = AbortSignal.abort();
  await assert.rejects(generateRevisionQuiz(input, data, transport, { explicitPermission: true, signal }), check('ABORTED'));
  assert.equal(calls, 0);
  assert.equal((await generateRevisionQuiz(input, data, transport, { explicitPermission: true })).targetNotionId, input.notionId);
  assert.equal(calls, 1);
  await assert.rejects(generateRevisionQuiz(input, data, { async generate(request) {
    calls++;
    const source = await data.sources.preparedSnapshot(data.createdSource.id);
    const text='Nouveau bloc fictif.';
    await data.sources.save({ ...source.source, prepared: { fullText: text, blocks: [{ blockId:'b0001', text, kind:'section_title' }] } });
    return fakeQuestion(request);
  } }, { explicitPermission: true }), check('STALE_MATERIAL'));
  assert.equal(calls, 2);
});

test('runs an explicitly selected mock QCM from preparation through replay-safe correction', async t => {
  const d=await createFixtureEnv(t);
  const updated=await d.notions.update(d.domain.id,d.course.id,d.s3Section.id,d.s3Notion.id,{expectedRevision:d.s3Notion.revision,definition:'Une définition synthétique.'});
  const s3=buildS3Service({revisionQuizEnabled:true,revisionQuizGenerator:revisionQuizMockGenerator});
  const s3Port=Number(new URL(await s3.listen({host:'127.0.0.1',port:0})).port);
  t.after(()=>s3.close());
  const app=await buildApi({dataDir:d.root,s1Port:1,webPort:5173,s3Port,s3QuizMockEnabled:true,s2Mode:'off'});
  t.after(()=>app.close());
  const call=(method:'GET'|'POST',url:string,payload?:unknown)=>app.inject({method,url,headers:{
    host:'127.0.0.1:undefined',...(payload===undefined?{}:{'content-type':'application/json'}),
  },...(payload===undefined?{}:{payload:JSON.stringify(payload)})});
  const catalog=await call('GET','/api/revision/materials');
  const notion=catalog.json().courses.find((c:{id:string})=>c.id===d.course.id).notions.find((n:{id:string})=>n.id===updated.id);
  assert.deepEqual(notion.quizPicks,[{sourceId:d.createdSource.id,blockId:'b0001',sourceName:'RFC Cache'}]);
  const sid=randomUUID(), root='/api/revision/sessions';
  const base={sessionId:sid,courseId:d.course.id,notionIds:[updated.id],formatPreference:'quiz_single_choice'};
  // Without a chosen passage, the server takes the notion's own cited passage.
  assert.equal((await call('POST',root,{...base,sessionId:randomUUID()})).statusCode,201);
  const input={...base,quizPick:{sourceId:d.createdSource.id,blockId:'b0001'}};
  const prepared=await call('POST',root,input);
  assert.equal(prepared.statusCode,201,prepared.body);
  assert.deepEqual((await call('POST',root,input)).json(),prepared.json());
  assert.equal((await call('POST',root,{...input,quizPick:{...input.quizPick,blockId:'b0002'}})).statusCode,409);
  assert.equal(prepared.json().exercise,undefined);
  const started=await call('POST',root+'/'+sid+'/start',{expectedRevision:prepared.json().session.revision});
  assert.equal(started.statusCode,200,started.body);
  const turn=started.json();
  assert.equal(turn.exercise.kind,'quiz_single_choice');
  assert.deepEqual(Object.keys(turn.exercise).sort(),['choices','id','kind','notionId','prompt']);
  assert(turn.exercise.choices.every((choice:object)=>Object.keys(choice).sort().join(',')==='id,text'));
  assert.doesNotMatch(started.body,/correctChoiceId|choiceExplanations|improvementHint|preparedVersion/);
  const safeBody={submissionId:randomUUID(),exerciseId:turn.exercise.id,expectedRevision:turn.session.revision};
  const attempts=root+'/'+sid+'/attempts';
  assert.equal((await call('POST',attempts,{...safeBody,selectedChoiceId:'bad'})).statusCode,400);
  const chosen=turn.exercise.choices.find((choice:{text:string})=>choice.text.startsWith('Cache-Control'));
  assert.ok(chosen);
  const answer={...safeBody,selectedChoiceId:chosen.id};
  const corrected=await call('POST',attempts,answer);
  assert.equal(corrected.statusCode,200,corrected.body);
  assert.equal(corrected.json().quizFeedback.correct,true);
  assert.equal(corrected.json().quizFeedback.masteryEvidence.establishesMastery,false);
  assert.equal(corrected.json().quizFeedback.choiceFeedback.length,3);
  assert.deepEqual(corrected.json().quizFeedback.references,[{sourceId:d.createdSource.id,blockIds:['b0001']}]);
  const replay=await call('POST',attempts,answer);
  assert.equal(replay.statusCode,200,replay.body);
  assert.equal(replay.json().replayed,true);
  assert.deepEqual(replay.json().quizFeedback,corrected.json().quizFeedback);
  const history=(await call('GET',root+'/'+sid+'/history')).json();
  assert.equal(history.entries.length,1);
  assert.equal(history.entries[0].format,'quiz_single_choice');
  assert.equal(history.entries[0].outcome,'correct');
  assert.equal(history.status,'completed');

  const defaultApp=await buildApi({dataDir:d.root,s1Port:1,webPort:5173,s3Port,s2Mode:'off'});
  t.after(()=>defaultApp.close());
  const headers={host:'127.0.0.1:undefined'};
  const defaultCatalog=(await defaultApp.inject({method:'GET',url:'/api/revision/materials',headers})).json();
  const defaultNotion=defaultCatalog.courses.find((item:{id:string})=>item.id===d.course.id).notions.find((item:{id:string})=>item.id===updated.id);
  assert.equal(defaultNotion.quizPicks,undefined);
  const denied=await defaultApp.inject({method:'POST',url:root,headers:{...headers,'content-type':'application/json'},
    payload:{...input,sessionId:randomUUID()}});
  assert.equal(denied.statusCode,422);
  assert.deepEqual((await defaultApp.inject({method:'GET',url:root+'/'+sid+'/history',headers})).json(),history);
});

test('a notion adopted from a model plan uses only its own versioned passage, in a manual or sourced section',async t=>{
  const data=await createFixtureEnv(t);
  const b1={sourceId:data.createdSource.id,blockId:'b0001'};
  const b2={sourceId:data.createdSource.id,blockId:'b0002'};
  for(const section of [data.plainSection,data.s3Section]){
    const {notion}=await data.notions.createFromModelPlan(data.domain.id,data.course.id,section.id,
      {name:'Notion adoptée',definition:'Définition testée.'},{kind:'s3-model-plan',adoptionKey:'4'.repeat(64),
        refs:[{...b2,preparedVersion:data.sourceSnapshot.preparedVersion}]},async()=>{});
    const scope={domainId:data.domain.id,courseId:data.course.id,sectionId:section.id,notionId:notion.id};
    const request=await buildRevisionQuizMaterial({...scope,picks:[b2]},data);
    assert.deepEqual(request.support.flatMap(source=>source.blocks.map(block=>block.blockId)),['b0002']);
    await assert.rejects(buildRevisionQuizMaterial({...scope,picks:[b1]},data),
      (error:unknown)=>error instanceof RevisionQuizMaterialError&&error.code==='UNATTESTED_REF');
  }
});
