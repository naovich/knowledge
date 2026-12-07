import assert from 'node:assert/strict';
import test from 'node:test';

import {
  correctRevisionQuizSubmissionV1,
  createRevisionQuizPromptV1,
  generateRevisionQuizQuestionV1,
  parsePreparedRevisionQuizQuestionV1,
  parseRevisionQuizRequestV1,
  revisionQuizContractVersion,
  RevisionQuizValidationError,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizGeneratorV1,
  type RevisionQuizRequestV1,
} from '../src/revision-quiz.ts';

function request(): RevisionQuizRequestV1 {
  return {
    contractVersion: revisionQuizContractVersion,
    task: 'revision_quiz_single_choice',
    target: { notionId: 'notion-alpha', label: 'Synthetic alpha rule' },
    support: [
      {
        sourceId: 'source-alpha',
        blocks: [
          { blockId: 'shared-block', text: 'Synthetic alpha premise.' },
          { blockId: 'alpha-effect', text: 'Synthetic alpha consequence.' },
        ],
      },
      {
        sourceId: 'source-beta',
        blocks: [{ blockId: 'shared-block', text: 'Synthetic beta contrast.' }],
      },
    ],
  };
}

function prepared(): PreparedRevisionQuizQuestionV1 {
  return {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_single_choice',
    questionId: 'question-alpha-1',
    targetNotionId: 'notion-alpha',
    stem: 'Which statement follows from the synthetic alpha rule?',
    choices: [
      { choiceId: 'choice-a', text: 'The alpha consequence follows.' },
      { choiceId: 'choice-b', text: 'The beta contrast replaces the alpha premise.' },
      { choiceId: 'choice-c', text: 'No consequence can be drawn.' },
    ],
    correctChoiceId: 'choice-a',
    choiceExplanations: [
      { choiceId: 'choice-a', explanation: 'This is the consequence stated by the prepared alpha support.' },
      { choiceId: 'choice-b', explanation: 'This distractor mixes a separate beta source into the alpha rule.' },
      { choiceId: 'choice-c', explanation: 'This distractor ignores the explicit alpha consequence.' },
    ],
    improvementHint: 'Compare each proposed consequence with the cited premise before choosing.',
    references: [{ sourceId: 'source-alpha', blockIds: ['shared-block', 'alpha-effect'] }],
  };
}

function issueCodes(operation: () => unknown): RevisionQuizValidationError['issues'] {
  let captured: RevisionQuizValidationError['issues'] = [];
  assert.throws(operation, (error: unknown) => {
    assert(error instanceof RevisionQuizValidationError);
    captured = error.issues;
    return true;
  });
  return captured;
}

test('validates bounded request and generated question contracts and uses only the injected generator', async () => {
  const calls: RevisionQuizRequestV1[] = [];
  const fake: RevisionQuizGeneratorV1 = {
    async generate(candidate) {
      calls.push(candidate);
      return prepared();
    },
  };

  assert.deepEqual(parseRevisionQuizRequestV1(request()), request());
  assert.deepEqual(await generateRevisionQuizQuestionV1(fake, request()), prepared());
  assert.deepEqual(calls, [request()]);
});

test('keeps the authoritative target unchanged if an injected generator mutates its request copy', async () => {
  const fake: RevisionQuizGeneratorV1 = {
    async generate(candidate) {
      (candidate.target as { notionId: string }).notionId = 'mutated-by-fake';
      return prepared();
    },
  };

  assert.deepEqual(await generateRevisionQuizQuestionV1(fake, request()), prepared());
});

test('rejects non-data inputs without invoking accessors', () => {
  let getterCalls = 0;
  const candidate = request() as unknown as Record<string, unknown>;
  Object.defineProperty(candidate, 'task', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return 'revision_quiz_single_choice';
    },
  });

  assert(issueCodes(() => parseRevisionQuizRequestV1(candidate))
    .some(issue => issue.code === 'NON_DATA_PROPERTY' && issue.path === '$.task'));
  assert.equal(getterCalls, 0);
});

test('keeps the pre-answer prompt separate from the answer key and correction', () => {
  const prompt = createRevisionQuizPromptV1(prepared(), request());

  assert.deepEqual(prompt, {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_prompt',
    questionId: 'question-alpha-1',
    target: { notionId: 'notion-alpha', label: 'Synthetic alpha rule' },
    stem: prepared().stem,
    choices: prepared().choices,
  });
  assert.equal('correctChoiceId' in prompt, false);
  assert.equal('choiceExplanations' in prompt, false);
  assert.equal('improvementHint' in prompt, false);
});

test('returns an explicit correction for the right choice without claiming mastery', () => {
  const correction = correctRevisionQuizSubmissionV1(prepared(), request(), {
    contractVersion: revisionQuizContractVersion,
    questionId: 'question-alpha-1',
    selectedChoiceId: 'choice-a',
  });

  assert.equal(correction.answered, true);
  assert.equal(correction.correct, true);
  assert.equal(correction.correctChoiceId, 'choice-a');
  assert.deepEqual(correction.choiceFeedback.map(item => [item.choiceId, item.status]), [
    ['choice-a', 'correct_choice'],
    ['choice-b', 'distractor'],
    ['choice-c', 'distractor'],
  ]);
  assert(correction.choiceFeedback.every(item => item.explanation.length > 0));
  assert.deepEqual(correction.masteryEvidence, {
    kind: 'single_quiz_attempt',
    establishesMastery: false,
    reason: 'single_correct_answer_is_insufficient',
  });
});

test('treats a null selection as unanswered and still supplies the complete correction', () => {
  const correction = correctRevisionQuizSubmissionV1(prepared(), request(), {
    contractVersion: revisionQuizContractVersion,
    questionId: 'question-alpha-1',
    selectedChoiceId: null,
  });

  assert.equal(correction.answered, false);
  assert.equal(correction.correct, false);
  assert.equal(correction.selectedChoiceId, null);
  assert.equal(correction.choiceFeedback.length, prepared().choices.length);
  assert.equal(correction.references[0]?.sourceId, 'source-alpha');
});

test('rejects unknown and cross-source block references while scoping identical block IDs by source', () => {
  assert.deepEqual(parsePreparedRevisionQuizQuestionV1(prepared(), request()), prepared());

  const crossSource = {
    ...prepared(),
    references: [{ sourceId: 'source-beta', blockIds: ['alpha-effect'] }],
  };
  assert(issueCodes(() => parsePreparedRevisionQuizQuestionV1(crossSource, request()))
    .some(issue => issue.code === 'UNKNOWN_BLOCK' && issue.path === '$.references[0].blockIds[0]'));

  const unknownSource = {
    ...prepared(),
    references: [{ sourceId: 'source-unknown', blockIds: ['shared-block'] }],
  };
  assert(issueCodes(() => parsePreparedRevisionQuizQuestionV1(unknownSource, request()))
    .some(issue => issue.code === 'UNKNOWN_SOURCE'));
});

test('rejects duplicate IDs, duplicate choice text, incomplete distractor feedback, and unknown fields', () => {
  const invalid = {
    ...prepared(),
    choices: [
    { choiceId: 'choice-a', text: 'Same answer' },
      { choiceId: 'choice-b', text: ' same answer ' },
    ],
    correctChoiceId: 'choice-missing',
    choiceExplanations: [
      { choiceId: 'choice-a', explanation: 'First duplicate explanation.' },
      { choiceId: 'choice-a', explanation: 'Second duplicate explanation.' },
    ],
    providerMetadata: { model: 'must-not-leak' },
  };

  const issues = issueCodes(() => parsePreparedRevisionQuizQuestionV1(invalid, request()));
  assert(issues.some(issue => issue.code === 'DUPLICATE_ID'));
  assert(issues.some(issue => issue.code === 'DUPLICATE_CHOICE'));
  assert(issues.some(issue => issue.code === 'UNKNOWN_CHOICE'));
  assert(issues.some(issue => issue.code === 'REFERENCE_COVERAGE'));
  assert(issues.some(issue => issue.code === 'UNKNOWN_FIELD'));
});

test('rejects wrong target, malformed IDs and out-of-contract submissions with stable errors', () => {
  const wrongTarget = { ...prepared(), targetNotionId: 'another-notion' };
  assert(issueCodes(() => parsePreparedRevisionQuizQuestionV1(wrongTarget, request()))
    .some(issue => issue.code === 'TARGET_MISMATCH'));

  const malformedRequest = { ...request(), target: { ...request().target, notionId: 'not valid' } };
  assert(issueCodes(() => parseRevisionQuizRequestV1(malformedRequest))
    .some(issue => issue.code === 'ID_FORMAT'));

  assert.throws(() => correctRevisionQuizSubmissionV1(prepared(), request(), {
    contractVersion: revisionQuizContractVersion,
    questionId: 'question-alpha-1',
    selectedChoiceId: 'choice-unknown',
  }), (error: unknown) => error instanceof RevisionQuizValidationError &&
    error.message === 'REVISION_QUIZ_VALIDATION_FAILED' &&
    error.issues.some(issue => issue.code === 'UNKNOWN_CHOICE'));
});

test('explains a selected distractor without counting it as correct or as mastery', () => {
  const correction = correctRevisionQuizSubmissionV1(prepared(), request(), {
    contractVersion: revisionQuizContractVersion,
    questionId: 'question-alpha-1',
    selectedChoiceId: 'choice-b',
  });
  assert.equal(correction.answered, true);
  assert.equal(correction.correct, false);
  assert.equal(correction.masteryEvidence.establishesMastery, false);
  const selected = correction.choiceFeedback.find(choice => choice.choiceId === correction.selectedChoiceId);
  assert.equal(selected?.status, 'distractor');
  assert.match(selected?.explanation ?? '', /separate beta source/u);
});
