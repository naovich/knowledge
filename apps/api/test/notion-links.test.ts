import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Course } from '../src/courses.ts';
import type { Domain } from '../src/domains.ts';
import type { NotionLink, NotionRef, NotionTarget } from '../src/notion-links.ts';
import type { Notion } from '../src/notions.ts';
import { makeApi } from '../src/server.ts';

const scoped = (ref: NotionRef) => '/api/domains/' + ref.domainId + '/courses/' + ref.courseId +
  '/sections/' + ref.sectionId + '/notions/' + ref.notionId;
const linksPath = (ref: NotionRef) => scoped(ref) + '/links';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-link-test-'));
  let server = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173 });
  let origin = '';
  async function start() {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  }
  async function stop() {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  }
  async function request(method: string, route: string, data?: unknown) {
    return await fetch(origin + route, {
      method,
      ...(data === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }),
    });
  }
  async function write<T>(route: string, input: unknown, key: string, status = 201): Promise<T> {
    const response = await request('POST', route, input);
    assert.equal(response.status, status);
    return (await response.json() as Record<string, T>)[key]!;
  }
  async function list(ref: NotionRef) {
    const response = await request('GET', linksPath(ref));
    assert.equal(response.status, 200);
    return (await response.json() as { links: NotionLink[] }).links;
  }
  async function createNotion(domainName: string, sources: Notion['sources'] = []) {
    const domain = await write<Domain>('/api/domains', { name: domainName }, 'domain');
    const domainPath = '/api/domains/' + domain.id;
    const course = await write<Course>(domainPath + '/courses', { name: 'Cours ' + domainName, level: 'beginner' }, 'course');
    const structure = domainPath + '/courses/' + course.id + '/structure';
    const module = await write<{ id: string }>(structure, { kind:'module', name:'Module ' + domainName, parentId:course.id }, 'node');
    const chapter = await write<{ id: string }>(structure, { kind:'chapter', name:'Chapitre ' + domainName, parentId:module.id }, 'node');
    const section = await write<{ id: string }>(structure, { kind:'section', name:'Section ' + domainName, parentId:chapter.id }, 'node');
    const collection = domainPath + '/courses/' + course.id + '/sections/' + section.id + '/notions';
    const created = await write<Notion>(collection, { name:'Énergie' }, 'notion');
    const ref = { domainId:domain.id, courseId:course.id, sectionId:section.id, notionId:created.id };
    if (sources.length) {
      const updated = await request('PATCH', scoped(ref), { expectedRevision:created.revision, sources });
      assert.equal(updated.status, 200);
    }
    return ref;
  }
  try {
    await start();
    return {
      root, request, createNotion, list,
      async restart() { await stop(); server = await makeApi({ dataDir: root, s1Port: 1, webPort: 5173 }); await start(); },
      async dispose() { await stop(); await rm(root, { force:true, recursive:true }); },
    };
  } catch (error) {
    await stop();
    await rm(root, { force:true, recursive:true });
    throw error;
  }
}

async function error(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal((await response.json() as { error:{ code:string } }).error.code, code);
}
const relation = async (response: Response) => (await response.json() as { link:NotionLink }).link;

test('links existing notions across domains once and resolves only direct, disambiguated connections', async () => {
  const f = await fixture();
  try {
    const source = { kind:'book' as const, label:'Ouvrage fictif', locator:'p. 10' };
    const a = await f.createNotion('Physique');
    const b = await f.createNotion('Bio', [source]);
    const c = await f.createNotion('Chimie');
    assert.deepEqual(await f.list(a), []);
    const candidates = await f.request('GET', scoped(a) + '/link-candidates');
    assert.equal(candidates.status, 200);
    const { notions } = await candidates.json() as { notions: NotionTarget[] };
    assert.deepEqual(new Set(notions.map(notion => notion.notionId)), new Set([b.notionId, c.notionId]));
    assert(notions.every(notion => notion.name === 'Énergie'));
    assert.equal(notions.find(notion => notion.notionId === b.notionId)?.sectionName, 'Section Bio');
    await error(await f.request('POST', linksPath(a), { target:a }), 400, 'SELF_NOTION_LINK');
    await error(await f.request('POST', linksPath(a), { target:{ ...b, notionId:'00000000-0000-0000-0000-000000000001' } }), 404, 'NOTION_NOT_FOUND');
    await error(await f.request('POST', linksPath(a), { target:b, type:'prerequisite' }), 400, 'INVALID_NOTION_LINK');

    const responses = await Promise.all([
      f.request('POST', linksPath(a), { target:b, note:'Contexte commun' }),
      f.request('POST', linksPath(b), { target:a, note:'Contexte commun' }),
    ]);
    assert.deepEqual(responses.map(res => res.status).sort(), [201,409]);
    await error(responses.find(res=>res.status===409)!, 409, 'DUPLICATE_NOTION_LINK');
    const connection = await relation(responses.find(res=>res.status===201)!);
    const [ab] = await f.list(a);
    const [ba] = await f.list(b);
    assert.equal(ab?.id, connection.id);
    assert.equal(ba?.id, connection.id);
    assert.equal(ab?.target.notionId, b.notionId);
    assert.equal(ba?.target.notionId, a.notionId);
    assert.deepEqual(ab?.target.sources, [source]);
    assert.deepEqual([
      ab?.target.domainName, ab?.target.courseName, ab?.target.moduleName, ab?.target.chapterName, ab?.target.sectionName,
    ], ['Bio', 'Cours Bio', 'Module Bio', 'Chapitre Bio', 'Section Bio']);
    assert(!('kind' in connection));
    assert(!('mastery' in ab!.target));

    assert.equal((await f.request('POST', linksPath(b), { target:c })).status,201);
    assert.deepEqual((await f.list(a)).map(link=>link.target.notionId),[b.notionId]);
    const location=join(f.root,'notion-links','links.json');
    const historical=JSON.parse(await readFile(location,'utf8'));
    for(const entry of historical.links)delete entry.relation;
    await writeFile(location,JSON.stringify(historical));
    await f.restart();
    assert.deepEqual((await f.list(a)).map(link=>link.id), [connection.id]);
    assert.equal((await f.list(a))[0]?.relation,'related');
    assert.equal((await stat(join(f.root,'notion-links'))).mode & 0o777, 0o700);
    assert.equal((await stat(join(f.root,'notion-links','links.json'))).mode & 0o777, 0o600);
  } finally { await f.dispose(); }
});

test('updates only the note with optimistic concurrency, supports blank and deletes from either side', async () => {
  const f = await fixture();
  try {
    const a = await f.createNotion('Un');
    const b = await f.createNotion('Deux');
    const c = await f.createNotion('Trois');
    const link = await relation(await f.request('POST', linksPath(a), { target:b }));
    assert.equal(link.note, '');
    assert.equal(link.revision, 1);
    const pa = linksPath(a) + '/' + link.id, pb = linksPath(b) + '/' + link.id;
    await error(await f.request('PATCH', pa, { note:'x'.repeat(4001), expectedRevision:1 }), 400, 'INVALID_NOTION_LINK');
    await error(await f.request('PATCH', pa, { note:'Substitution', target:c, expectedRevision:1 }), 400, 'INVALID_NOTION_LINK');
    await error(await f.request('DELETE', linksPath(c) + '/' + link.id, { expectedRevision:1 }), 404, 'NOTION_LINK_NOT_FOUND');
    const results = await Promise.all([
      f.request('PATCH', pa, { note:'Première note', expectedRevision:1 }),
      f.request('PATCH', pb, { note:'Autre note', expectedRevision:1 }),
    ]);
    assert.deepEqual(results.map(res=>res.status).sort(),[200,409]);
    await error(results.find(res=>res.status===409)!, 409, 'STALE_REVISION');
    const changed = await relation(results.find(res=>res.status===200)!);
    assert.equal(changed.revision, 2);
    const cleared = await relation(await f.request('PATCH', pb, { note:'', expectedRevision:2 }));
    assert.equal(cleared.revision, 3);
    assert.equal(cleared.note, '');
    assert.equal((await f.list(a))[0]?.note, '');
    await error(await f.request('DELETE', pb, { expectedRevision:2 }), 409, 'STALE_REVISION');
    const deleted = await f.request('DELETE', pb, { expectedRevision:3 });
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { deleted:true });
    for (const ref of [a,b]) {
      assert.deepEqual(await f.list(ref), []);
      assert.equal((await f.request('GET', scoped(ref))).status,200);
    }
  } finally { await f.dispose(); }
});

test('does not expose relations to a notion removed from the active library', async () => {
  const f = await fixture();
  try {
    const a = await f.createNotion('Actif');
    const b = await f.createNotion('Retiré');
    assert.equal((await f.request('POST', linksPath(a), { target:b })).status,201);
    assert.equal((await f.list(a)).length,1);
    const snapshot = join(f.root,'notions',b.domainId+'-'+b.courseId+'-'+b.sectionId+'.json');
    await writeFile(snapshot,JSON.stringify({ schemaVersion:1, notions:[] }));
    assert.deepEqual(await f.list(a), []);
    const response = await f.request('GET', scoped(a)+'/link-candidates');
    assert.deepEqual(await response.json(), { notions:[] });
    await error(await f.request('GET', linksPath(b)), 404, 'NOTION_NOT_FOUND');
  } finally { await f.dispose(); }
});

test('typed links are inverted by viewer and update without changing the note or counterpart',async()=>{
  const f=await fixture();
  try{
    const a=await f.createNotion('Capacité avancée'),b=await f.createNotion('Notion de base');
    await error(await f.request('POST',linksPath(a),{target:b,relation:'__proto__'}),400,'INVALID_NOTION_LINK');
    const created=await f.request('POST',linksPath(a),{target:b,relation:'prerequisite',note:'Ordre défini manuellement.'});
    assert.equal(created.status,201);
    const link=await relation(created);
    assert.equal(link.relation,'prerequisite');
    const reverse=(await f.list(b))[0]!;
    assert.equal(reverse.relation,'prerequisite_for');
    assert.equal(reverse.id,link.id);
    assert.equal(reverse.note,'Ordre défini manuellement.');
    const patch=await f.request('PATCH',linksPath(b)+'/'+link.id,{relation:'basis_of',expectedRevision:link.revision});
    assert.equal(patch.status,200);
    assert.equal((await relation(patch)).relation,'basis_of');
    const [forward]=(await f.list(a));
    assert.equal(forward?.relation,'based_on');
    assert.equal(forward?.target.notionId,b.notionId);
    assert.equal(forward?.note,'Ordre défini manuellement.');
    assert.equal(forward?.revision,2);
    await error(await f.request('PATCH',linksPath(a)+'/'+link.id,{relation:'contradicts',expectedRevision:1}),409,'STALE_REVISION');
    await f.restart();
    assert.equal((await f.list(a))[0]?.relation,'based_on');
    assert.equal((await f.list(b))[0]?.relation,'basis_of');
  }finally{await f.dispose();}
});

test('declares a citation only from a linked notion and preserves its reciprocal snapshot independently of note edits',async()=>{
  const f=await fixture();
  try{
    const doc={kind:'document',label:'Manuel de test',url:'https://example.test/manuel#page=8',locator:'page 8, paragraphe 2'} as const;
    const ai={kind:'ai',label:'Exemple généré, non vérifié'} as const;
    const a=await f.createNotion('Source A',[doc]);
    const b=await f.createNotion('Source B',[ai]);
    const c=await f.createNotion('Ancien dossier',[{...doc,label:'Pas lié'}]);
    assert(c.notionId);
    await error(await f.request('POST',linksPath(a),{target:b,citation:{...doc,label:'Pas lié'}}),409,'RELATION_SOURCE_CHANGED');
    assert.equal((await f.list(a)).length,0);
    const first=await f.request('POST',linksPath(a),{target:b,relation:'based_on',citation:doc});
    assert.equal(first.status,201);
    const link=await relation(first);
    assert.deepEqual(link.citation,doc);
    const reverse=(await f.list(b))[0]!;
    assert.equal(reverse.relation,'basis_of');
    assert.deepEqual(reverse.citation,doc);
    await f.restart();
    const update=await f.request('PATCH',linksPath(b)+'/'+link.id,{expectedRevision:link.revision,citation:ai,note:'À vérifier'});
    assert.equal(update.status,200);
    const changed=await relation(update);
    assert.deepEqual(changed.citation,ai);
    await error(await f.request('PATCH',linksPath(a)+'/'+link.id,{expectedRevision:link.revision,citation:null}),409,'STALE_REVISION');
    const before=(await f.list(a))[0]!;
    assert.deepEqual(before.citation,ai);
    const noteOnly=await f.request('PATCH',linksPath(a)+'/'+link.id,{expectedRevision:before.revision,note:'Note corrigée'});
    assert.deepEqual((await relation(noteOnly)).citation,ai);
    const after=(await f.list(a))[0]!;
    const clear=await f.request('PATCH',linksPath(a)+'/'+link.id,{expectedRevision:after.revision,citation:null});
    assert.equal(clear.status,200);
    assert.equal((await f.list(b))[0]?.citation,undefined);
    assert.deepEqual((await f.list(a))[0]?.target.sources,[ai]);
  }finally{await f.dispose();}
});
