import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';

import { buildS3Service, listenOnLoopback } from '../../s3/src/server.ts';
import { makeNotionEnrichment } from '../src/notion-enrichment.ts';
import type { Notion } from '../src/notions.ts';

const notion = { id: randomUUID(), sectionId: randomUUID(), name: 'Phase claire', title: '', definition: 'La lumière coupe l’eau et libère du dioxygène.',
  explanation: '', example: '', caution: '', blocks: [], sources: [], revision: 1, createdAt: '', updatedAt: '' } as unknown as Notion;
const readBody = async (req: http.IncomingMessage) => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer); return Buffer.concat(chunks); };
const readContext = async () => ({ domain: 'Biologie', course: 'Photosynthèse', section: 'Phase claire', level: 'beginner' as const, notion });

async function call(handler: ReturnType<typeof makeNotionEnrichment>, url: string, body?: unknown) {
  const server = http.createServer(async (req, res) => {
    try { res.end(JSON.stringify(await handler(req, res))); }
    catch (error) { res.statusCode = (error as { status?: number }).status ?? 500; res.end(JSON.stringify({ code: (error as { code?: string }).code })); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}${url}`,
      body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  } finally { server.close(); server.closeAllConnections(); }
}

test('enrichment proposes content and refuses a practical case that reveals its reference answer', async t => {
  const path = `/api/domains/${randomUUID()}/courses/${randomUUID()}/sections/${randomUUID()}/notions/${randomUUID()}/enrich`;
  assert.deepEqual((await call(makeNotionEnrichment({ readBody, readContext }), '/api/notion-enrichment')).body, { enabled: false });
  const reference = 'La lumière sert à couper les molécules d’eau, ce qui libère du dioxygène et produit de l’ATP.';
  let proposal: unknown = { kind: 'practical_case', context: 'Un maraîcher éclaire sa serre la nuit.', instruction: 'Explique-lui ce que la lumière déclenche.',
    criteria: ['Situe la phase claire.', 'Nomme les produits.'], referenceAnswer: reference, hint: 'Pense à l’eau.' };
  const app = buildS3Service({ enrichmentModel: async () => proposal as never });
  t.after(() => app.close());
  const port = Number(new URL(await listenOnLoopback(app, 0)).port);
  const on = makeNotionEnrichment({ port, readBody, readContext });
  const ok = await call(on, path, { kind: 'practical_case' });
  assert.equal(ok.status, 200);
  assert.equal((ok.body.proposal as { kind: string }).kind, 'practical_case');
  assert.equal(ok.body.level, 'beginner');
  proposal = { ...(proposal as object), context: 'Rappel : ' + reference };
  assert.equal((await call(on, path, { kind: 'practical_case' })).status, 502);
  assert.equal((await call(on, path, { kind: 'poem' })).status, 400);
});
