import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';

import { buildS3Service, listenOnLoopback } from '../../s3/src/server.ts';
import { makeNotionTutor, notionTutorText } from '../src/notion-tutor.ts';
import type { Notion } from '../src/notions.ts';

const notion = { id: randomUUID(), sectionId: randomUUID(), name: 'Phase claire', title: '', definition: 'La lumière coupe l’eau.', explanation: '',
  example: '', caution: 'Pas de glucose ici.', blocks: [{ kind: 'list', items: ['ATP', 'NADPH'] }], revision: 1, createdAt: '', updatedAt: '' } as unknown as Notion;
const readBody = async (req: http.IncomingMessage) => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer); return Buffer.concat(chunks); };
const readContext = async () => ({ domain: 'Biologie', course: 'Photosynthèse', section: 'Phase claire', level: 'beginner' as const, notion });

async function call(handler: ReturnType<typeof makeNotionTutor>, method: string, url: string, body?: unknown) {
  const server = http.createServer(async (req, res) => {
    try { res.end(JSON.stringify(await handler(req, res))); }
    catch (error) { res.statusCode = (error as { status?: number }).status ?? 500; res.end(JSON.stringify({ code: (error as { code?: string }).code })); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}${url}`,
      body === undefined ? { method } : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  } finally { server.close(); server.closeAllConnections(); }
}

test('the tutor sends the saved notion text and the conversation, and returns the model reply', async t => {
  assert.equal(notionTutorText(notion), 'Définition : La lumière coupe l’eau.\n\nPoint de vigilance : Pas de glucose ici.\n\n- ATP\n- NADPH');
  const path = `/api/domains/${randomUUID()}/courses/${randomUUID()}/sections/${randomUUID()}/notions/${randomUUID()}/tutor`;
  const off = makeNotionTutor({ readBody, readContext });
  assert.equal((await call(off, 'GET', '/api/tutor')).body.enabled, false);
  let seen: unknown;
  const app = buildS3Service({ tutorModel: async input => { seen = input; return 'Que capte la plante ?'; } });
  t.after(() => app.close());
  const port = Number(new URL(await listenOnLoopback(app, 0)).port);
  const on = makeNotionTutor({ port, readBody, readContext });
  const ok = await call(on, 'POST', path, { mode: 'socratic', messages: [{ role: 'user', content: 'Guide-moi.' }] });
  assert.deepEqual(ok.body, { mode: 'model', reply: 'Que capte la plante ?' });
  assert.equal((seen as { level: string }).level, 'beginner');
  assert.equal((seen as { context: { text: string } }).context.text, notionTutorText(notion));
  assert.equal((await call(on, 'POST', path, { mode: 'socratic', messages: [] })).status, 400);
  assert.equal((await call(on, 'POST', path, { mode: 'socratic', messages: [{ role: 'user', content: 'x' }], extra: 1 })).status, 400);
});
