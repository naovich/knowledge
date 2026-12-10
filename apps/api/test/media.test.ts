import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { isPrepared } from '../src/prepared-schema.ts';
import type { Source } from '../src/model.ts';
import { projectPrepared } from '../src/s1.ts';
import { makeApi } from '../src/server.ts';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function close(server: Server) {
  server.closeIdleConnections();
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
}
const mp3 = Buffer.concat([Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1'), Buffer.alloc(300, 7)]);
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(300, 3)]);
const fullText = 'The Moon orbits the Earth. Its gravity causes the tides.';

test('keeps time spans only for audio and video transcripts', () => {
  const row = { fullText: 'abc', processingLimits: [], blocks: [{ blockId: 'b0001', fullTextRange: { start: 0, end: 3, unit: 'character', format: 'plain' }, sourceRef: { timestampStartSec: 1 } }] };
  assert.deepEqual(projectPrepared({ ...row, sourceKind: 'audio' }, 'audio').blocks?.[0]?.sourceRef, { startSec: 1 });
  assert.equal(projectPrepared({ ...row, sourceKind: 'text' }, 'text').blocks?.[0]?.sourceRef, undefined);
});

test('imports audio and video through S1 with a timestamped transcript and a seekable original', async () => {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-media-'));
  let mockError: unknown;
  const seen: { source: unknown; type: string }[] = [];
  const s1 = createServer((req, res) => {
    void (async () => {
      const body: Buffer[] = [];
      for await (const chunk of req) body.push(chunk as Buffer);
      const form = await new Response(Buffer.concat(body), { headers: { 'content-type': req.headers['content-type']! } }).formData();
      const file = form.get('file') as File;
      const source = JSON.parse(form.get('source') as string) as { kind: string };
      seen.push({ source, type: file.type });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        sourceKind: source.kind, fullText, metadata: { title: 'x', durationSec: 7.8 }, processingLimits: source.kind === 'video'
          ? [{ code: 'TRANSCRIPTION_PARTIAL', message: 'Whisper returned no usable timestamped segments.' }] : [],
        blocks: [
          { blockId: 'b0001', kind: 'transcript', fullTextRange: { start: 0, end: 26, unit: 'character', format: 'plain' },
            sourceRef: { elementType: 'segment', timestampStartSec: 0, timestampEndSec: 3.5 } },
          { blockId: 'b0002', kind: 'transcript', fullTextRange: { start: 27, end: fullText.length, unit: 'character', format: 'plain' },
            sourceRef: { elementType: 'segment', timestampStartSec: 3.5, timestampEndSec: 2 } },
        ],
        tableOfContents: [{ kind: 'cover', title: 'x', level: 1 }],
      }));
    })().catch(error => { mockError = error; res.statusCode = 500; res.end(); });
  });
  const s1Port = await listen(s1);
  const api = await makeApi({ dataDir: root, s1Port, webPort: 5173 });
  try {
    const port = await listen(api);
    const base = 'http://127.0.0.1:' + port + '/api/sources';
    const send = (name: string, type: string, bytes: Buffer) => {
      const form = new FormData();
      form.set('file', new Blob([bytes], { type }), name);
      form.set('context', ' Astronomie ');
      return fetch(base + '/media', { method: 'POST', body: form });
    };
    for (const [name, type, bytes] of [['faux.mp3', 'audio/mpeg', Buffer.from('pas un son, juste du texte')], ['lune.ogg', 'audio/ogg', mp3],
      ['lune.mp4', 'video/mp4', mp3], ['lune.mp3', 'text/plain', mp3]] as const) {
      const refused = await send(name, type, bytes);
      assert.equal(refused.status, 415, name);
      assert.equal((await refused.json() as { error: { code: string } }).error.code, 'INVALID_MEDIA');
    }

    const audio = (await (await send('lune.mp3', 'audio/mpeg', mp3)).json() as { source: Source }).source;
    assert.ifError(mockError);
    assert.equal(audio.kind, 'audio');
    assert.equal(audio.context, 'Astronomie');
    assert.equal(audio.status, 'ready');
    assert.deepEqual(seen[0], { source: { kind: 'audio', filename: 'lune.mp3', mimeType: 'audio/mpeg' }, type: 'audio/mpeg' });
    assert.equal(audio.prepared?.metadata?.durationSec, 7.8);
    assert.deepEqual(audio.prepared?.blocks?.map(block => [block.kind, block.sourceRef]), [
      ['transcript', { startSec: 0, endSec: 3.5 }], ['transcript', { startSec: 3.5 }]]);
    assert(isPrepared(audio.prepared));
    const stored = (await (await fetch(base + '/' + audio.id)).json() as { source: Source }).source;
    assert.deepEqual(stored.prepared, audio.prepared);

    const whole = await fetch(base + '/' + audio.id + '/original');
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get('content-type'), 'audio/mpeg');
    assert.equal(whole.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), mp3);
    const part = await fetch(base + '/' + audio.id + '/original', { headers: { range: 'bytes=10-19' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 10-19/' + mp3.length);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), mp3.subarray(10, 20));
    const tail = await fetch(base + '/' + audio.id + '/original', { headers: { range: 'bytes=-5' } });
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), mp3.subarray(-5));
    const reversed = await fetch(base + '/' + audio.id + '/original', { headers: { range: 'bytes=20-10' } });
    assert.equal(reversed.status, 200);
    assert.deepEqual(Buffer.from(await reversed.arrayBuffer()), mp3);
    const beyond = await fetch(base + '/' + audio.id + '/original', { headers: { range: 'bytes=9999-' } });
    assert.equal(beyond.status, 416);
    await beyond.body?.cancel();

    const video = (await (await send('lune.mp4', '', mp4)).json() as { source: Source }).source;
    assert.equal(video.kind, 'video');
    assert.equal(video.status, 'partial');
    assert.deepEqual(seen[1], { source: { kind: 'video', filename: 'lune.mp4', mimeType: 'video/mp4' }, type: 'video/mp4' });
    assert.equal(video.prepared?.processingLimits?.[0]?.code, 'TRANSCRIPTION_PARTIAL');
    const book = await fetch(base + '/' + video.id + '/book-targets');
    assert.equal((await book.json() as { error: { code: string } }).error.code, 'BOOK_DOCUMENT_REQUIRED');
  } finally {
    await close(api);
    await close(s1);
    await rm(root, { recursive: true, force: true });
  }
});
