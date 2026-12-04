import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';

async function localPilot(root: string) {
  const config = { dataDir: root, s1Port: 1, webPort: 5173 };
  let api = await makeApi(config);
  let base = '';
  async function listen() {
    api.listen(0, '127.0.0.1');
    await once(api, 'listening');
    base = 'http://127.0.0.1:' + (api.address() as AddressInfo).port;
  }
  async function stop() {
    if (api.listening) await new Promise<void>(resolve => api.close(() => resolve()));
  }
  await listen();
  const request = (method: string, route: string, data?: unknown, requestOrigin?: string) =>
    fetch(base + route, {
      method,
      headers: { ...(data === undefined ? {} : { 'content-type': 'application/json' }), ...(requestOrigin ? { origin: requestOrigin } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
  return { request, stop, async restart() { await stop(); api = await makeApi(config); await listen(); } };
}

type Pilot = Awaited<ReturnType<typeof localPilot>>;
async function result<T>(response: Response, status: number): Promise<T> {
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  return payload as T;
}

async function seed(pilot: Pilot, marker: string) {
  const { request } = pilot;
  const create = async (route: string, data: unknown, key: string) =>
    (await result<Record<string,{id:string}>>(await request('POST', route, data), 201))[key]!.id;
  await result(await request('PATCH', '/api/workspace', { expectedRevision: 0, name: marker + ' workspace' }), 200);
  const domain = await create('/api/domains', { name: marker + ' domain' }, 'domain');
  const courses = '/api/domains/' + domain + '/courses';
  const course = await create(courses, { name: 'Common course', level: 'beginner' }, 'course');
  const structure = courses + '/' + course + '/structure';
  const module = await create(structure, { kind: 'module', parentId: course, name: 'Common module' }, 'node');
  const chapter = await create(structure, { kind: 'chapter', parentId: module, name: 'Common chapter' }, 'node');
  const section = await create(structure, { kind: 'section', parentId: chapter, name: 'Common section' }, 'node');
  const notionRoute = courses + '/' + course + '/sections/' + section + '/notions';
  const notion = await create(notionRoute, { name: marker + ' notion' }, 'notion');
  const noteQuery = new URLSearchParams({ kind: 'notion', domainId: domain, courseId: course, sectionId: section, id: notion });
  const note = await create('/api/study-notes?' + noteQuery, { mode: 'note', text: marker + ' study note' }, 'note');
  const source = await create('/api/sources/text', { title: marker + ' source', text: marker + ' source text' }, 'source');
  await result(await request('POST','/api/learning-activity',{
    target:{ kind:'notion', domainId:domain, courseId:course, sectionId:section, notionId:notion },
  }),201);
  return {
    domain, notion, note, source, notionItem: notionRoute + '/' + notion,
    noteItem: '/api/study-notes/' + note + '?' + noteQuery,
  };
}

test('two configured private roots isolate ordinary data and instance-local export capabilities', { timeout: 20_000 }, async t => {
  const rootA = await mkdtemp(join(tmpdir(), 'knowledge-private-root-a-'));
  const rootB = await mkdtemp(join(tmpdir(), 'knowledge-private-root-b-'));
  t.after(() => Promise.all([rootA, rootB].map(root => rm(root, { recursive: true, force: true }))));
  for (const root of [rootA, rootB]) assert.equal((await stat(root)).mode & 0o777, 0o700);
  const a = await localPilot(rootA), b = await localPilot(rootB);
  t.after(() => Promise.all([a.stop(), b.stop()]));
  const [aa, bb] = await Promise.all([seed(a, 'Lavender'), seed(b, 'Cedar')]);
  const checkNoForeign = async (owner: Pilot, foreign: Awaited<ReturnType<typeof seed>>) => {
    for (const route of ['/api/sources/' + foreign.source, foreign.notionItem, foreign.noteItem]) {
      const response = await owner.request('GET', route);
      assert.equal(response.status, 404, route);
      await response.json();
    }
  };
  await checkNoForeign(a, bb);
  await checkNoForeign(b, aa);
  const editWorkspace = async (pilot: Pilot, label: string) =>
    result(await pilot.request('PATCH', '/api/workspace', { expectedRevision: 1, name: label }), 200);
  const editNote = async (pilot: Pilot, route: string, text: string) =>
    result(await pilot.request('PATCH', route, { expectedRevision: 1, text }), 200);
  await Promise.all([
    editWorkspace(a, 'Lavender edited workspace'), editWorkspace(b, 'Cedar edited workspace'),
    editNote(a, aa.noteItem, 'Lavender edited study note'), editNote(b, bb.noteItem, 'Cedar edited study note'),
  ]);
  assert.equal((await a.request('PATCH', '/api/workspace', { expectedRevision: 1, name: 'stale' })).status, 409);
  assert.equal((await b.request('PATCH', bb.noteItem, { expectedRevision: 1, text: 'stale' })).status, 409);

  const prepare = async (pilot: Pilot) => {
    const payload = await result<{ downloadPath: string; createdAt: string; expiresAt: string }>(
      await pilot.request('POST', '/api/data-export', {}, 'http://127.0.0.1:5173'), 201);
    assert(Date.parse(payload.expiresAt) - Date.parse(payload.createdAt) >= 600_000);
    return payload.downloadPath;
  };
  const [capA, capB] = await Promise.all([prepare(a), prepare(b)]);
  assert.notEqual(capA, capB);
  async function checkLocal(pilot: Pilot, cap: string, marker: string, otherMarker: string, fixture: typeof aa) {
    const archive = await result<{
      workspace: { name: string; revision: number }; library: { id: string }[];
      studyNotes: { id: string; text: string }[]; readings: { target: { notionId: string } }[];
    }>(await pilot.request('GET', cap), 200);
    assert.equal(archive.workspace.name, marker + ' edited workspace');
    assert.equal(archive.workspace.revision, 2);
    assert.equal(archive.library.length, 6);
    assert(archive.library.some(node => node.id === fixture.notion));
    assert.deepEqual(archive.studyNotes.map(note => [note.id, note.text]), [[fixture.note, marker + ' edited study note']]);
    assert.deepEqual(archive.readings.map(read => read.target.notionId), [fixture.notion]);
    assert(!JSON.stringify(archive).includes(otherMarker));
  }
  await checkLocal(a, capA, 'Lavender', 'Cedar', aa);
  await checkLocal(b, capB, 'Cedar', 'Lavender', bb);
  async function checkUnavailable(pilot: Pilot, path: string) {
    assert.equal((await result<{ error: { code: string } }>(await pilot.request('GET', path), 410)).error.code, 'DATA_EXPORT_EXPIRED');
  }
  await checkUnavailable(a, capB);
  await checkUnavailable(b, capA);
  await a.restart();
  await checkUnavailable(a, capA); // Restart retires A's in-memory capability, not its library.
  await checkLocal(a, await prepare(a), 'Lavender', 'Cedar', aa);
  await checkLocal(b, capB, 'Cedar', 'Lavender', bb);
});
