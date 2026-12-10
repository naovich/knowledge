import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildS3Service } from '../../s3/src/server.ts';
import { buildApi } from '../src/server.ts';

/* E6-US07: a guided exercise answer is corrected by S3 on request, without any attempt, score or mastery. */

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };
const exercise = { question: 'Une plante est éclairée. Que devient l’eau ?', reference: 'L’eau est coupée et libère du dioxygène.', answer: 'Elle est coupée.' };

async function setup(t: test.TestContext, enabled: boolean) {
  const seen: unknown[] = [];
  const s3 = buildS3Service({ answerFeedbackModel: async input => { seen.push(input); return { verdict: 'partial', correctPoints: ['L’eau est coupée.'], errors: [], missing: ['Le dioxygène.'], nextStep: 'Relis la phase claire.' }; } });
  const s3Port = Number(new URL(await s3.listen({ host: '127.0.0.1', port: 0 })).port);
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-practice-'));
  const app = await buildApi({ dataDir, s1Port: 1, s3Port, webPort: 5173, s2Mode: 'off', ...(enabled ? { s3AnswerFeedbackModelEnabled: true } : {}) });
  t.after(async () => { await app.close(); await s3.close(); await rm(dataDir, { recursive: true, force: true }); });
  const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/practice/answer-feedback', headers, payload: JSON.stringify(payload) });
  return { post, seen };
}

test('a practice answer is corrected by the model and nothing else is accepted', async t => {
  const { post, seen } = await setup(t, true);
  const res = await post(exercise);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().feedback.verdict, 'partial');
  assert.deepEqual(seen, [exercise]);
  assert.equal((await post({ ...exercise, answer: ' ' })).statusCode, 400);
  assert.equal((await post({ ...exercise, score: 1 })).statusCode, 400);
  assert.equal((await post({ ...exercise, style: 'short' })).statusCode, 400);
});

test('practice correction is unavailable without the answer-feedback opt-in', async t => {
  const { post, seen } = await setup(t, false);
  assert.equal((await post(exercise)).statusCode, 503);
  assert.equal(seen.length, 0);
});
