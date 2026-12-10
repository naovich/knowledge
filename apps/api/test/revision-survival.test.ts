import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildApi } from '../src/server.ts';

/* E14-US06: a survival session chains revisions until its end or the first error. */

const headers = { host: '127.0.0.1:undefined', 'content-type': 'application/json' };

test('a survival session ends at the first missed card and stays readable', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'knowledge-survival-'));
  const app = await buildApi({ dataDir, s1Port: 1, webPort: 5173, s2Mode: 'off' });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const send = async (method: 'POST' | 'PATCH' | 'GET', url: string, payload?: unknown, status?: number) => {
    const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
    if (status !== undefined) assert.equal(res.statusCode, status, res.body);
    else assert([200, 201].includes(res.statusCode), res.body);
    return res.json();
  };
  const { domain } = await send('POST', '/api/domains', { name: 'Biologie' });
  const root = '/api/domains/' + domain.id + '/courses';
  const { course } = await send('POST', root, { name: 'Photosynthèse', level: 'beginner' });
  const path = root + '/' + course.id + '/structure';
  const { node: module } = await send('POST', path, { kind: 'module', parentId: course.id, name: 'Module' });
  const { node: chapter } = await send('POST', path, { kind: 'chapter', parentId: module.id, name: 'Chapitre' });
  const { node: section } = await send('POST', path, { kind: 'section', parentId: chapter.id, name: 'Section' });
  const notions = root + '/' + course.id + '/sections/' + section.id + '/notions';
  const ids: string[] = [];
  for (const name of ['Chlorophylle', 'Photolyse', 'Calvin']) {
    const { notion } = await send('POST', notions, { name });
    await send('PATCH', notions + '/' + notion.id, { definition: 'Définition de ' + name + '.', expectedRevision: notion.revision });
    ids.push(notion.id);
  }
  const body = { courseId: course.id, notionIds: ids, formatPreference: 'flashcard', survival: true };
  await send('POST', '/api/revision/sessions', { ...body, formatPreference: 'open_question' }, 400);
  await send('POST', '/api/revision/sessions', { ...body, survival: false }, 400);
  const sessionId = randomUUID();
  const { session } = await send('POST', '/api/revision/sessions', { ...body, sessionId });
  assert.equal(session.survival, true);
  await send('POST', '/api/revision/sessions', { ...body, sessionId, survival: undefined }, 409);
  let turn = await send('POST', '/api/revision/sessions/' + sessionId + '/start', { expectedRevision: session.revision });
  const answer = (selfAssessment: string) => send('POST', '/api/revision/sessions/' + sessionId + '/attempts',
    { submissionId: randomUUID(), exerciseId: turn.exercise.id, selfAssessment, expectedRevision: turn.session.revision });
  const first = await answer('remembered');
  assert.equal(first.session.status, 'active');
  turn = { session: first.session, exercise: first.nextExercise };
  const second = await answer('missed');
  assert.equal(second.session.status, 'completed', 'the first error ends the survival');
  assert.equal(second.session.attempts.length, 2);
  assert.equal(second.nextExercise, undefined);
  const read = await send('GET', '/api/revision/sessions/' + sessionId);
  assert.equal((read.session ?? read).status, 'completed', 'the shortened session is still valid when read back');
  // A run with no error goes to its end; a failure on the last card is a normal end, still readable.
  const fullId = randomUUID();
  const full = (await send('POST', '/api/revision/sessions', { ...body, sessionId: fullId })).session;
  turn = await send('POST', '/api/revision/sessions/' + fullId + '/start', { expectedRevision: full.revision });
  for (const [index, selfAssessment] of ['remembered', 'hesitated', 'missed'].entries()) {
    const result = await send('POST', '/api/revision/sessions/' + fullId + '/attempts',
      { submissionId: randomUUID(), exerciseId: turn.exercise.id, selfAssessment, expectedRevision: turn.session.revision });
    assert.equal(result.session.status, index < 2 ? 'active' : 'completed', 'a hesitation does not end the run');
    turn = { session: result.session, exercise: result.nextExercise };
  }
  assert.equal((await send('GET', '/api/revision/sessions/' + fullId)).session.attempts.length, 3);
});
