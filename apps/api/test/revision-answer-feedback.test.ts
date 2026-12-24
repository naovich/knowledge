import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';

import { buildS3Service, listenOnLoopback } from '../../s3/src/server.ts';
import { makeRevisionAnswerFeedback } from '../src/revision-answer-feedback.ts';

const input = { question: 'Explique la réfraction.', reference: 'La lumière change de direction en changeant de milieu.', answer: 'La lumière est déviée.' };
const readBody = async (req: http.IncomingMessage) => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer); return Buffer.concat(chunks); };
const feedback = { verdict: 'partial' as const, correctPoints: ['La déviation.'], errors: [], missing: ['Le changement de milieu.'], nextStep: 'Relis la définition.' };

async function call(handler: ReturnType<typeof makeRevisionAnswerFeedback>, method: string, url: string) {
  const server = http.createServer(async (req, res) => {
    try { const value = await handler(req, res); res.end(JSON.stringify(value)); }
    catch (error) { res.statusCode = (error as { status?: number }).status ?? 500; res.end(JSON.stringify({ code: (error as { code?: string }).code })); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}${url}`,
      method === 'POST' ? { method, headers: { 'content-type': 'application/json' }, body: '{}' } : { method });
    return { status: response.status, body: await response.json() };
  } finally { server.close(); server.closeAllConnections(); }
}

test('answer feedback: off without S3, then the model feedback for a saved written answer', async t => {
  const path = `/api/revision/sessions/${randomUUID()}/attempts/${randomUUID()}/answer-feedback`;
  const off = makeRevisionAnswerFeedback({ readBody, readSubmittedAnswer: async () => input });
  assert.deepEqual((await call(off, 'GET', '/api/revision/answer-feedback')).body, { enabled: false });
  assert.equal((await call(off, 'POST', path)).status, 503);
  let reply: unknown = feedback;
  const saved: unknown[] = [];
  const app = buildS3Service({ answerFeedbackModel: async () => reply as typeof feedback });
  t.after(() => app.close());
  const port = Number(new URL(await listenOnLoopback(app, 0)).port);
  let kept = true;
  const on = makeRevisionAnswerFeedback({ port, readBody, readSubmittedAnswer: async () => input,
    recordVerdict: async (...args) => { saved.push(args); return kept; } });
  assert.deepEqual((await call(on, 'GET', '/api/revision/answer-feedback')).body, { enabled: true });
  assert.deepEqual((await call(on, 'POST', path)).body, { mode: 'model', feedback, counted: true });
  assert.equal((saved[0] as unknown[])[2], feedback.verdict);
  kept = false;
  assert.equal(((await call(on, 'POST', path)).body as { counted?: boolean }).counted, false, 'another verdict was kept earlier');
  saved.length = 1;
  reply = { ...feedback, verdict: 'uncertain' };
  assert.equal(((await call(on, 'POST', path)).body as { counted?: boolean }).counted, false);
  assert.equal(saved.length, 1, 'an uncertain correction is not kept');
  reply = { ...feedback, score: 18 };
  assert.equal((await call(on, 'POST', path)).status, 502);
});
