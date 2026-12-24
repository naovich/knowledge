import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLearningEvidence } from '../src/learning-evidence.ts';

const scope={courseId:'course',notionId:'one',targetLevel:'intermediate'} as const;

test('only displays self-assessed recall for the exact notion, wherever it was studied; never assigns a score',()=>{
  const past={courseId:'course',notionId:'one',occurredAt:'2026-12-01T10:00:00Z',outcome:'remembered',selfAssessed:true} as const;
  const recent={...past,occurredAt:'2026-12-02T10:00:00Z',outcome:'hesitated'} as const;
  const checkedByAi={...recent,selfAssessed:false};
  const rows=[checkedByAi,past,{...recent,courseId:'other'},{...recent,notionId:'other'},{...recent,occurredAt:'broken'},recent];
  const result=buildLearningEvidence(scope,rows);
  assert.equal(result.mastery.score,null,'recall rows alone are not scored; assessments are');
  assert.equal(result.targetLevel,'intermediate');
  // A notion ID is unique: recall recorded before a move to another course still belongs to it (E1-US07).
  assert.equal(result.recall.total,3);
  assert.deepEqual(result.recall.recent,[{occurredAt:recent.occurredAt,outcome:'hesitated'},{occurredAt:recent.occurredAt,outcome:'hesitated'},
    {occurredAt:past.occurredAt,outcome:'remembered'}]);
  assert.equal(rows[1],past);
});

test('missing recall is unknown mastery, never zero; current level is contextual only',()=>{
  const result=buildLearningEvidence({...scope,targetLevel:'advanced'},[]);
  assert.equal(result.mastery.state,'not-started');
  assert.equal(result.mastery.score,null);
  assert.equal(result.targetLevel,'advanced');
  assert.equal(result.recall.total,0);
});
