import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,readFile,rm,stat,writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';
import type { AttachmentRole, AttachmentTarget, AttachmentTargetRef, SourceAttachment } from '../src/source-attachments.ts';

const sourcePath = (id: string) => '/api/sources/' + id;
const attachments = (id: string) => sourcePath(id) + '/attachments';
const reverse = (target: AttachmentTargetRef) =>
  '/api/source-attachments?' + new URLSearchParams(Object.entries(target)).toString();
async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function stop(server: Server) {
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-attachments-'));
  let fullText='Une référence de test.';
  const s1 = createServer((req, res) => {
    req.resume();
    req.once('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        sourceKind: 'file', fileFormat: 'pdf', fullText,
        blocks: [
          { blockId:'b0001', kind:'paragraph', fullTextRange:{ start:0,end:fullText.length }, sourceRef:{ page:1 } },
          { blockId:'b0002', kind:'image' },
        ],
        tableOfContents: [{ kind:'page', title:'Page de synthèse', sourceRef:{ page:2 } }],
        processingLimits: [{ code:'UNREADABLE_ZONE', message:'Zone fictive', sourceRef:{ page:3 } }],
      }));
    });
  });
  const s1Port = await listen(s1);
  const config = { dataDir:root, s1Port, webPort:5173 };
  let api = await makeApi(config);
  let origin = 'http://127.0.0.1:' + await listen(api);
  async function request(method: string, route: string, data?: unknown) {
    return await fetch(origin + route, {
      method,
      ...(data === undefined ? {} : { headers:{'content-type':'application/json'}, body:JSON.stringify(data) }),
    });
  }
  async function write<T>(route: string, input: unknown, key: string): Promise<T> {
    const response = await request('POST', route, input);
    assert.equal(response.status, 201);
    return (await response.json() as Record<string,T>)[key]!;
  }
  async function list(route: string) {
    const response = await request('GET', route);
    assert.equal(response.status, 200);
    return (await response.json() as { attachments:SourceAttachment[] }).attachments;
  }
  async function createTargets(domainName = 'Sciences') {
    const domain = await write<{ id:string }>('/api/domains',{name:domainName},'domain');
    const scope = '/api/domains/' + domain.id;
    const course = await write<{ id:string }>(scope+'/courses',{name:'Optique',level:'beginner'},'course');
    const coursePath = scope + '/courses/' + course.id;
    const structure = coursePath + '/structure';
    const module = await write<{ id:string }>(structure,{kind:'module',parentId:course.id,name:'Rayons'},'node');
    const chapter = await write<{ id:string }>(structure,{kind:'chapter',parentId:module.id,name:'Lentilles'},'node');
    const section = await write<{ id:string }>(structure,{kind:'section',parentId:chapter.id,name:'Convergence'},'node');
    const notion = await write<{ id:string }>(coursePath+'/sections/'+section.id+'/notions',{name:'Focale'},'notion');
    const context = { domainId:domain.id, courseId:course.id };
    return {
      course:{...context,kind:'course',id:course.id},
      module:{...context,kind:'module',id:module.id},
      chapter:{...context,kind:'chapter',id:chapter.id},
      section:{...context,kind:'section',id:section.id},
      notion:{...context,kind:'notion',id:notion.id,sectionId:section.id},
    } satisfies Record<string,AttachmentTargetRef>;
  }
  async function upload() {
    // Upload boundary checks are tested separately against a native PDF fixture;
    // this small synthetic payload hits the real HTTP route with a stub S1 result.
    const form = new FormData();
    form.set('file', new Blob(['%PDF-1.4\n%%EOF\n'], { type:'application/pdf' }), 'fictif.pdf');
    const response = await fetch(origin + '/api/sources', { method:'POST', body:form });
    assert.equal(response.status, 201);
    const { source } = await response.json() as { source:Source };
    assert.equal(source.status, 'partial');
    return source;
  }
  return {
    root, request, write, list, createTargets, upload,
    usePreparedText(value:string){fullText=value;},
    async restart() { await stop(api); api = await makeApi(config); origin = 'http://127.0.0.1:' + await listen(api); },
    async dispose() { await stop(api); s1.closeAllConnections(); await stop(s1); await rm(root,{force:true,recursive:true}); },
  };
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal((await response.json() as { error:{ code:string } }).error.code, code);
}
test('attaches a source to all five target levels and shows both directions, including a real preparation reference', async () => {
  const f = await fixture();
  try {
    const source = await f.upload();
    const candidates = sourcePath(source.id) + '/attachment-candidates';
    assert.deepEqual(await (await f.request('GET', candidates)).json(), { targets:[] });
    const target = await f.createTargets();
    const response = await f.request('GET', candidates);
    assert.equal(response.status, 200);
    const { targets } = await response.json() as { targets:AttachmentTarget[] };
    assert.deepEqual(targets.map(item=>item.kind), ['course','module','chapter','section','notion']);
    assert.deepEqual(targets.at(-1), {
      ...target.notion,name:'Focale',domainName:'Sciences',courseName:'Optique',
      moduleName:'Rayons',chapterName:'Lentilles',sectionName:'Convergence',
    });

    const examples: [AttachmentTargetRef, AttachmentRole][] = [
      [target.course,'primary'],[target.module,'supplementary'],[target.chapter,'justification'],
      [target.section,'deeper_dive'],[target.notion,'reference'],
    ];
    for (const [item, role] of examples) {
      const attached = await f.write<SourceAttachment>(attachments(source.id),{
        target:item,role,...(role==='reference'?{reference:{blockId:'b0001'}}:{}),
      },'attachment');
      assert.deepEqual(attached.source, { id:source.id,filename:source.filename });
      assert.equal(attached.role, role);
      if (role==='reference') assert.deepEqual(attached.reference,{ blockId:'b0001',page:1 });
      assert.deepEqual(await f.list(reverse(item)),[attached]);
    }
    const original = await f.request('GET', sourcePath(source.id)+'/original');
    assert.equal(original.headers.get('content-type'),'application/pdf');
    assert.equal(await original.text(),'%PDF-1.4\n%%EOF\n');
    const before = await f.list(attachments(source.id));
    assert.equal(before.length,5);
    await f.restart();
    assert.deepEqual(await f.list(attachments(source.id)),before);
    assert.equal((await stat(join(f.root,'source-attachments','attachments.json'))).mode & 0o777, 0o600);
  } finally { await f.dispose(); }
});

test('rejects invalid roles, forged target scopes and invented passages; serializes duplicate attachments', async () => {
  const f = await fixture();
  try {
    const source = await f.upload();
    const target = await f.createTargets();
    const other = await f.createTargets('Autre domaine');
    const endpoint = attachments(source.id);
    await expectError(await f.request('POST', endpoint, { target:target.notion }), 400, 'INVALID_SOURCE_ATTACHMENT');
    await expectError(await f.request('POST', endpoint, { target:target.notion, role:'prerequisite' }), 400, 'INVALID_SOURCE_ATTACHMENT');
    await expectError(await f.request('POST', endpoint, { target:{...target.notion,sectionId:other.section.id},role:'reference' }),
      404,'ATTACHMENT_TARGET_NOT_FOUND');
    await expectError(await f.request('POST', endpoint, { target:{...target.module,kind:'chapter'},role:'reference' }),
      404,'ATTACHMENT_TARGET_NOT_FOUND');
    for (const reference of [{ blockId:'b0099' },{ page:99 },{ blockId:'b0001',page:3 }]) {
      await expectError(await f.request('POST', endpoint, { target:target.notion,role:'example',reference }),
        400,'INVALID_SOURCE_REFERENCE');
    }
    const first = await Promise.all([
      f.request('POST', endpoint, { target:target.notion,role:'example',reference:{page:2} }),
      f.request('POST', endpoint, { target:target.notion,role:'example',reference:{page:2} }),
    ]);
    assert.deepEqual(first.map(item=>item.status).sort(),[201,409]);
    await expectError(first.find(item=>item.status===409)!,409,'DUPLICATE_SOURCE_ATTACHMENT');
    const added = await f.write<SourceAttachment>(endpoint,{ target:target.notion,role:'reference' }, 'attachment');
    assert.equal(added.reference, undefined);
    const forTarget = await f.list(reverse(target.notion));
    assert.equal(forTarget.length,2);
    assert.deepEqual(forTarget.find(item=>item.role==='example')?.reference,{page:2});
    await expectError(await f.request('GET',reverse(target.notion)+'&id='+target.notion.id),400,'INVALID_SOURCE_ATTACHMENT');
    assert(decodeURIComponent(reverse(target.notion)).includes(target.notion.sectionId));
  } finally { await f.dispose(); }
});

test('does not advertise a missing original from the attached knowledge element', async () => {
  const f = await fixture();
  try {
    const source = await f.upload();
    const target = await f.createTargets();
    await f.write<SourceAttachment>(attachments(source.id),{ target:target.course,role:'primary' }, 'attachment');
    assert.equal((await f.list(reverse(target.course))).length,1);
    await rm(join(f.root,source.id,'original.pdf'));
    assert.deepEqual(await f.list(reverse(target.course)),[]);
    await expectError(await f.request('GET',attachments(source.id)),404,'SOURCE_NOT_FOUND');
  } finally { await f.dispose(); }
});

test('changed or unproved attached passages remain visible without unsafe locators in either GET direction',async()=>{
  const f=await fixture();
  try{
    const source=await f.upload(),target=await f.createTargets();
    const endpoint=attachments(source.id),reverseEndpoint=reverse(target.notion);
    const snap=join(f.root,'source-attachments','attachments.json');
    const attach=(role:AttachmentRole,reference?:{blockId?:string;page?:number})=>
      f.write<SourceAttachment>(endpoint,{target:target.notion,role,...(reference?{reference}:{})},'attachment');
    const block=await attach('reference',{blockId:'b0001'});
    const page=await attach('example',{page:1});
    const unchanged=await attach('deeper_dive',{page:2});
    const unproved=await attach('justification',{page:2});
    const bare=await attach('primary');
    assert.deepEqual(block.reference,{blockId:'b0001',page:1});
    assert.deepEqual(page.reference,{page:1});

    const stored=JSON.parse(await readFile(snap,'utf8')) as {attachments:{id:string;fingerprint?:string}[]};
    assert.match(stored.attachments.find(item=>item.id===block.id)?.fingerprint??'',/^[a-f0-9]{64}$/);
    delete stored.attachments.find(item=>item.id===unproved.id)!.fingerprint;
    await writeFile(snap,JSON.stringify(stored));
    const legacy=await readFile(snap,'utf8');
    for(const direction of [endpoint,reverseEndpoint]){
      const entries=await f.list(direction);
      const historical=entries.find(row=>row.id===unproved.id)!;
      assert.equal(historical.referenceStale,true,'legacy locators cannot be proven even if page is still present');
      assert.equal(Object.hasOwn(historical,'reference'),false);
      assert.equal(historical.source.id,unproved.source.id);
    }
    assert.equal(await readFile(snap,'utf8'),legacy);

    f.usePreparedText('Un texte différent réutilise le même identifiant de bloc.');
    assert.equal((await f.request('POST',sourcePath(source.id)+'/prepare')).status,200);
    for(const direction of [endpoint,reverseEndpoint]){
      const entries=await f.list(direction);
      assert.equal(entries.length,5);
      for(const row of [block,page,unproved]){
        const returned=entries.find(item=>item.id===row.id)!;
        assert.equal(returned.referenceStale,true);
        assert.equal(Object.hasOwn(returned,'reference'),false);
        assert.equal(returned.source.id,source.id);assert.equal(returned.target.id,target.notion.id);
      }
      assert.deepEqual(entries.find(row=>row.id===unchanged.id),unchanged);
      assert.deepEqual(entries.find(row=>row.id===bare.id),bare);
    }

    const {preparedVersion}=JSON.parse(await readFile(join(f.root,source.id,'metadata.json'),'utf8')) as {preparedVersion:string};
    await writeFile(join(f.root,source.id,'prepared-'+preparedVersion+'.json'),'{ corrupt preparation');
    for(const direction of [endpoint,reverseEndpoint]){
      const entries=await f.list(direction);
      assert.equal(entries.length,5);
      const selected=entries.find(row=>row.id===unchanged.id)!;
      assert.equal(selected.referenceStale,true);assert.equal(Object.hasOwn(selected,'reference'),false);
    }
    assert.equal(await readFile(snap,'utf8'),legacy,'GET does not rewrite legacy or stale proofs');
  }finally{await f.dispose();}
});

test('non-PDF S1 metadata cannot create an invented PDF page link',async()=>{
  const f=await fixture();
  try{
    const store=await makeSourceStore(f.root),target=await f.createTargets();
    const source=await store.create('test.txt','',Buffer.from('Texte local'),{kind:'text'});
    await store.save({...source,status:'ready',prepared:{fullText:'Texte local',
      blocks:[{blockId:'b0001',text:'Texte local',sourceRef:{page:9}}]}});
    const endpoint=attachments(source.id);
    for(const reference of [{page:9},{blockId:'b0001',page:9}])
      await expectError(await f.request('POST',endpoint,{target:target.notion,role:'example',reference}),400,'INVALID_SOURCE_REFERENCE');
    const added=await f.write<SourceAttachment>(endpoint,{target:target.notion,role:'example',reference:{blockId:'b0001'}},'attachment');
    assert.deepEqual(added.reference,{blockId:'b0001'});
    assert.deepEqual(await f.list(endpoint),[added]);assert.deepEqual(await f.list(reverse(target.notion)),[added]);
  }finally{await f.dispose();}
});

test('proof load budget keeps every original attachment visible even when some locators cannot be revalidated',async()=>{
  const f=await fixture();
  try{
    const target=await f.createTargets();
    for(let i=0;i<9;i++){
      const source=await f.upload();
      await f.write<SourceAttachment>(attachments(source.id),{target:target.notion,role:'example',reference:{blockId:'b0001'}},'attachment');
    }
    const before=await readFile(join(f.root,'source-attachments','attachments.json'),'utf8');
    const rows=await f.list(reverse(target.notion));
    assert.equal(rows.length,9);assert.equal(rows.filter(row=>row.reference?.page===1).length,8);
    assert.equal(rows.filter(row=>row.referenceStale&&row.reference===undefined).length,1);
    assert.equal(await readFile(join(f.root,'source-attachments','attachments.json'),'utf8'),before);
  }finally{await f.dispose();}
});

test('chooser token rejects a reused block from a changed preparation and allows an explicit refresh',async()=>{
  const f=await fixture();
  try{
    type VersionedSource=Source&{attachmentPreparationVersion?:string};
    const imported=await f.upload() as VersionedSource,target=await f.createTargets();
    const id=imported.id,sourceURL=sourcePath(id),endpoint=attachments(id);
    const get=async()=>(await (await f.request('GET',sourceURL)).json() as {source:VersionedSource}).source;
    const displayed=await get();
    const before=displayed.attachmentPreparationVersion!;
    assert.match(before,/^[a-f0-9]{64}$/);assert.equal(imported.attachmentPreparationVersion,before);
    assert.deepEqual(displayed.prepared?.blocks?.map(row=>row.blockId),['b0001','b0002']);
    const index=await readFile(join(f.root,id,'metadata.json'),'utf8');
    assert(!index.includes('attachmentPreparationVersion'));
    const other=await f.upload() as VersionedSource;
    assert.notEqual(other.attachmentPreparationVersion,before,'source identity is part of the token');

    const payload={target:target.notion,role:'example',reference:{blockId:'b0001'}};
    await expectError(await f.request('POST',endpoint,{...payload,expectedPreparationVersion:'malformed'}),400,'INVALID_SOURCE_ATTACHMENT');
    await expectError(await f.request('POST',endpoint,{target:target.notion,role:'example',expectedPreparationVersion:before}),400,'INVALID_SOURCE_ATTACHMENT');
    await expectError(await f.request('POST',endpoint,{...payload,expectedPreparationVersion:other.attachmentPreparationVersion}),409,'STALE_SOURCE_ATTACHMENT_PREPARATION');

    f.usePreparedText('Nouveau passage avec un ancien identifiant.');
    const prepare=await f.request('POST',sourceURL+'/prepare');
    assert.equal(prepare.status,200);
    const updated=(await prepare.json() as {source:VersionedSource}).source;
    assert.match(updated.attachmentPreparationVersion??'',/^[a-f0-9]{64}$/);
    assert.notEqual(updated.attachmentPreparationVersion,before);
    assert.deepEqual(updated.prepared?.blocks?.map(row=>row.blockId),['b0001','b0002']);
    await expectError(await f.request('POST',endpoint,{...payload,expectedPreparationVersion:before}),409,'STALE_SOURCE_ATTACHMENT_PREPARATION');
    assert.deepEqual(await f.list(endpoint),[]);

    const refreshed=await get();
    assert.equal(refreshed.attachmentPreparationVersion,updated.attachmentPreparationVersion);
    const saved=await f.write<SourceAttachment>(endpoint,{...payload,expectedPreparationVersion:refreshed.attachmentPreparationVersion},'attachment');
    assert.deepEqual(saved.reference,{blockId:'b0001',page:1});
    assert.equal(Object.hasOwn(saved,'expectedPreparationVersion'),false);
    assert.deepEqual(await f.list(reverse(target.notion)),[saved]);
    const bare=await f.write<SourceAttachment>(endpoint,{target:target.notion,role:'primary'},'attachment');
    assert.equal(Object.hasOwn(bare,'reference'),false);
    const legacy=await f.write<SourceAttachment>(endpoint,{...payload,role:'supplementary'},'attachment');
    assert.deepEqual(legacy.reference,saved.reference);
    const snapshot=await readFile(join(f.root,'source-attachments','attachments.json'),'utf8');
    assert(!snapshot.includes('expectedPreparationVersion')&&!snapshot.includes(refreshed.attachmentPreparationVersion!));
    const store=await makeSourceStore(f.root);
    const current=await store.get(id);
    await store.save({...current,status:'empty',prepared:null});
    assert.equal(Object.hasOwn(await get(),'attachmentPreparationVersion'),false);
    await expectError(await f.request('POST',endpoint,{...payload,expectedPreparationVersion:refreshed.attachmentPreparationVersion}),409,'STALE_SOURCE_ATTACHMENT_PREPARATION');
  }finally{await f.dispose();}
});
