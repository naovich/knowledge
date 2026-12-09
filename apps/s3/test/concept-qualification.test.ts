import {buildS3Service,s3ModeHeader} from '../src/server.ts';
import {hasDisjointQualificationContext,parseConceptQualificationRequestV1,qualifyConceptsMock,ConceptQualificationValidationError} from '../src/concept-qualification.ts';
import test from 'node:test';
import assert from 'node:assert/strict';

test('exact folded match + multiple alternatives retained + block IDs capped unchanged', () => {
  const blockIds = Array.from({ length: 10 }, (_, i) => `blk_${i + 1}`);
  const req = parseConceptQualificationRequestV1({
    sourceId: 'src_01',
    courseId: 'course_ml',
    candidates: [
      {
        title: 'Dérivée partielle',
        description: 'Variation selon une variable.',
        blockIds,
      },
      {
        title: 'Gradient Descent',
        blockIds: ['blk_99'],
      },
      {
        title: 'Régularisation L2',
        blockIds: [],
      },
    ],
    existingNotions: [
      { notionId: 'n_1', courseId: 'course_ml', title: 'derivee partielle' },
      { notionId: 'n_2', courseId: 'course_ml', title: 'Derivee seconde' },
      { notionId: 'n_3', courseId: 'course_ml', title: 'Stochastic Gradient Descent' },
      { notionId: 'n_4', courseId: 'course_ml', title: 'Gradient Boosting' },
    ],
  }, 'mock');

  const res = qualifyConceptsMock(req);
  assert.equal(res.executionMode, 'mock');
  assert.equal(res.status, 'ready');

  // 1) Exact folded match retains multiple alternatives (exact + token overlap)
  assert.equal(res.notions[0].noveltyStatus, 'already_present');
  assert.deepEqual(
    res.notions[0].closestNotions.map((n) => [n.notionId, n.matchKind]),
    [['n_1', 'exact_folded'], ['n_2', 'token_overlap']],
  );
  // Original block IDs capped at 8 and unchanged verbatim
  assert.deepEqual(res.notions[0].blockIds, blockIds.slice(0, 8));

  // 2) Token overlap retains multiple alternatives in deterministic score order
  assert.equal(res.notions[1].noveltyStatus, 'close_to_existing');
  assert.deepEqual(
    res.notions[1].closestNotions.map((n) => n.notionId),
    ['n_3', 'n_4'],
  );

  // 3) No overlap -> new_to_course, no mastery field emitted
  assert.equal(res.notions[2].noveltyStatus, 'new_to_course');
  assert.equal('mastery' in res.notions[2], false);
});

test('empty candidates and missing existing notions produce explicit states without mutation', () => {
  const emptyCandidatesRes = qualifyConceptsMock(
    parseConceptQualificationRequestV1({
      sourceId: 'src_02',
      courseId: 'course_ml',
      candidates: [],
      existingNotions: [{ notionId: 'n_1', courseId: 'course_ml', title: 'Matrices' }],
    }),
  );
  assert.equal(emptyCandidatesRes.status, 'empty');
  assert.deepEqual(emptyCandidatesRes.notions, []);

  const input = {
    sourceId: 'src_03',
    courseId: 'course_ml',
    candidates: [{ title: 'Vecteur propre', blockIds: ['blk_a'] }],
    existingNotions: [],
  };
  const snapshot = JSON.stringify(input);
  const noContextRes = qualifyConceptsMock(parseConceptQualificationRequestV1(input));
  assert.equal(noContextRes.notions[0].noveltyStatus, 'unqualified');
  assert.equal(noContextRes.warnings.length, 1);
  assert.equal(JSON.stringify(input), snapshot);
});

test('validation rejects bad IDs, cross-course notions, oversized input, and model mode', () => {
  assert.throws(
    () =>
      parseConceptQualificationRequestV1(
        { sourceId: '../bad', courseId: 'course_ml', candidates: [], existingNotions: [] },
        'mock',
      ),
    ConceptQualificationValidationError,
  );

  assert.throws(
    () =>
      parseConceptQualificationRequestV1(
        {
          sourceId: 'src_01',
          courseId: 'course_ml',
          candidates: [],
          existingNotions: [{ notionId: 'n_1', courseId: 'other_course', title: 'Wrong course' }],
        },
        'mock',
      ),
    ConceptQualificationValidationError,
  );

  assert.throws(() => parseConceptQualificationRequestV1(
    { sourceId:'src_01', courseId:'course_ml', candidates:[], existingNotions:[] }, 'model'),
    ConceptQualificationValidationError);
});

test('uses the loopback mock endpoint without falling back to model mode', async t=>{
  const app=buildS3Service();
  t.after(()=>app.close());
  const payload={sourceId:'src_01',courseId:'course_ml',candidates:[],existingNotions:[]};
  const inject=(host:string,mode:string)=>app.inject({method:'POST',url:'/concepts/qualify',headers:{host,[s3ModeHeader]:mode},payload});
  const result=await inject('127.0.0.1:4300','mock');
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.json().status,'empty');
  assert.equal(result.json().executionMode,'mock');
  assert.equal((await inject('127.0.0.1:4300','model')).statusCode,400);
  assert.equal((await inject('example.invalid','mock')).statusCode,403);
});

test('flags context only when both homonymous labels have sufficient disjoint descriptive terms',()=>{
  const geometry='Sphère angle rayon rotation.';
  const finance='Obligation crédit emprunt rendement.';
  assert.equal(hasDisjointQualificationContext('Capital',geometry,finance),true);
  assert.equal(hasDisjointQualificationContext('Capital',geometry,'Sphère axe angle diamètre.'),false);
  assert.equal(hasDisjointQualificationContext('Capital',undefined,finance),false);
  assert.equal(hasDisjointQualificationContext('Capital','Capital 123',finance),false);
});

test('identical labels with disjoint definitions or multiple plausible matches remain uncertain', () => {
  const request = {
    sourceId: 'src', courseId: 'course',
    candidates: [{title:'Étoile',description:'Fusion hydrogène rayonnement stellaire.',blockIds:['b1']}],
    existingNotions: [
      {notionId:'n1',courseId:'course',title:'Etoile',definition:'Notation hôtel confort classement.'},
      {notionId:'n2',courseId:'course',title:'Étoile géante'},
    ],
  };
  const entry = qualifyConceptsMock(parseConceptQualificationRequestV1(request)).notions[0];
  assert.equal(entry.noveltyStatus,'uncertain');
  assert.deepEqual(entry.blockIds,['b1']);
  assert.deepEqual(entry.closestNotions.map(match=>match.matchKind),['homonym_uncertain','token_overlap']);
  const ambiguous = {...request,existingNotions:[
    {notionId:'n3',courseId:'course',title:'Etoile',definition:'Réaction de fusion et rayonnement.'},
    {notionId:'n4',courseId:'course',title:'Nom équivalent',aliases:['Étoile']},
  ]};
  const duplicate = qualifyConceptsMock(parseConceptQualificationRequestV1(ambiguous)).notions[0];
  assert.equal(duplicate.noveltyStatus,'uncertain');
  assert.deepEqual(duplicate.closestNotions.map(match=>match.matchKind),['homonym_uncertain','homonym_uncertain']);
  const exact=qualifyConceptsMock(parseConceptQualificationRequestV1({...request,existingNotions:ambiguous.existingNotions.slice(0,1)})).notions[0];
  assert.equal(exact.noveltyStatus,'already_present');
  assert.throws(()=>parseConceptQualificationRequestV1({...request,existingNotions:[{...request.existingNotions[0],definition:'A'.repeat(601)}]}),ConceptQualificationValidationError);
});
