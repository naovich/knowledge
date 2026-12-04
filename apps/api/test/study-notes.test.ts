import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeApi } from '../src/server.ts';
import type { StudyNote, StudyTarget } from '../src/study-notes.ts';

const noteQuery = (target: StudyTarget,id?:string) => '/api/study-notes'+(id?'/'+id:'')+'?'+new URLSearchParams(Object.entries(target)).toString();
async function close(server: Awaited<ReturnType<typeof makeApi>>) {
  if (server.listening) await new Promise<void>(resolve=>server.close(()=>resolve()));
}
async function fixture() {
  const root=await mkdtemp(join(tmpdir(),'knowledge-study-note-'));
  const config={dataDir:root,s1Port:1,webPort:5173};
  let server=await makeApi(config);
  let origin='';
  async function listen(){
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  }
  const req=async(method:string,path:string,body?:unknown)=>await fetch(origin+path,{
    method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  const create=async(path:string,data:unknown,key:string)=>{
    const response=await req('POST',path,data);
    assert.equal(response.status,201);
    return (await response.json() as Record<string,{id:string}>)[key]!.id;
  };
  try {
    await listen();
    const domainId=await create('/api/domains',{name:'Physique'},'domain');
    const courseId=await create('/api/domains/'+domainId+'/courses',{name:'Lumière',level:'beginner'},'course');
    const coursePath='/api/domains/'+domainId+'/courses/'+courseId, structure=coursePath+'/structure';
    const moduleId=await create(structure,{kind:'module',parentId:courseId,name:'Rayons'},'node');
    const chapterId=await create(structure,{kind:'chapter',parentId:moduleId,name:'Lentilles'},'node');
    const sectionId=await create(structure,{kind:'section',parentId:chapterId,name:'Objectif'},'node');
    const notions=coursePath+'/sections/'+sectionId+'/notions';
    const notionId=await create(notions,{name:'Focale'},'notion');
    const base={domainId,courseId};
    const targets={
      course:{...base,kind:'course',id:courseId},
      chapter:{...base,kind:'chapter',id:chapterId},
      section:{...base,kind:'section',id:sectionId},
      notion:{...base,kind:'notion',id:notionId,sectionId},
    } satisfies Record<string,StudyTarget>;
    return {
      root,req,targets,coursePath,moduleId,notionPath:notions+'/'+notionId,
      async restart(){await close(server);server=await makeApi(config);await listen();},
      async dispose(){await close(server);await rm(root,{force:true,recursive:true});},
    };
  } catch(error) {
    await close(server);
    await rm(root,{force:true,recursive:true});
    throw error;
  }
}
async function expectError(response: Response,status:number,code:string) {
  assert.equal(response.status,status);
  assert.equal((await response.json() as {error:{code:string}}).error.code,code);
}
const note = async(response:Response)=>(await response.json() as {note:StudyNote}).note;

test('stores personal notes only in the actual consulted scope and restores mode, identity and time',async()=>{
  const f=await fixture();
  try{
    const beforeCourse=await (await f.req('GET',f.coursePath)).json();
    const beforeNotion=await (await f.req('GET',f.notionPath)).json();
    const notes:StudyNote[]=[];
    for(const target of Object.values(f.targets)){
      assert.deepEqual(await (await f.req('GET',noteQuery(target))).json(),{notes:[]});
      const text='  Perso : '+target.kind+'\r\nContinuer ici.  ';
      const mode=target.kind==='notion'?'note':'reading';
      const response=await f.req('POST',noteQuery(target),{text,mode});
      assert.equal(response.status,201);
      const saved=await note(response);
      assert.equal(saved.revision,1);
      assert.equal(saved.mode,mode);
      assert.equal(saved.text,text);
      assert.deepEqual(saved.target,target);
      assert.equal(saved.createdAt,saved.updatedAt);
      assert(Number.isFinite(Date.parse(saved.createdAt)));
      notes.push(saved);
    }
    await f.restart();
    for(const saved of notes){
      assert.deepEqual(await (await f.req('GET',noteQuery(saved.target))).json(),{notes:[saved]});
    }
    assert.deepEqual(await (await f.req('GET',f.coursePath)).json(),beforeCourse);
    assert.deepEqual(await (await f.req('GET',f.notionPath)).json(),beforeNotion);
    const dir=join(f.root,'study-notes');
    assert.equal((await stat(dir)).mode & 0o777,0o700);
    const files=await readdir(dir);
    assert.equal(files.length,4);
    for(const file of files) assert.equal((await stat(join(dir,file))).mode & 0o777,0o600);
  } finally { await f.dispose(); }
});

test('rejects fake content or unsupported modes, scopes autosaves and protects the last valid edit',async()=>{
  const f=await fixture();
  try{
    const { course,notion }=f.targets;
    const endpoint=noteQuery(course);
    await expectError(await f.req('POST',endpoint,{text:' \t ',mode:'reading'}),400,'INVALID_STUDY_NOTE');
    await expectError(await f.req('POST',endpoint,{text:'x'.repeat(12_001),mode:'reading'}),400,'INVALID_STUDY_NOTE');
    await expectError(await f.req('POST',endpoint,{text:'Texte valide',mode:'audio'}),400,'INVALID_STUDY_NOTE');
    await expectError(await f.req('POST',endpoint,{text:'\u0000',mode:'reading'}),400,'INVALID_STUDY_NOTE');
    await expectError(await f.req('GET',endpoint+'&kind=course'),400,'INVALID_STUDY_SCOPE');
    await expectError(await f.req('GET',endpoint.replace('kind=course','kind=module')),400,'INVALID_STUDY_SCOPE');
    const {sectionId:_sectionId,...unscopedNotion}=notion;
    await expectError(await f.req('GET',noteQuery(unscopedNotion)),400,'INVALID_STUDY_SCOPE');
    await expectError(await f.req('GET',noteQuery({...course,kind:'chapter',id:f.moduleId})),404,'STUDY_TARGET_NOT_FOUND');

    const createdResponse=await f.req('POST',endpoint,{text:'À revoir',mode:'reading'});
    assert.equal(createdResponse.status,201);
    const created=await note(createdResponse);
    await expectError(await f.req('PATCH',noteQuery(notion,created.id),{text:'Mauvais contexte',expectedRevision:1}),404,'STUDY_NOTE_NOT_FOUND');
    const attempts=await Promise.all([
      f.req('PATCH',noteQuery(course,created.id),{text:'A',expectedRevision:1}),
      f.req('PATCH',noteQuery(course,created.id),{text:'B',expectedRevision:1}),
    ]);
    assert.deepEqual(attempts.map(response=>response.status).sort(),[200,409]);
    await expectError(attempts.find(response=>response.status===409)!,409,'STALE_REVISION');
    const saved=await note(attempts.find(response=>response.status===200)!);
    assert.equal(saved.id,created.id);
    assert.equal(saved.createdAt,created.createdAt);
    assert.equal(saved.revision,2);
    const unchanged=await note(await f.req('PATCH',noteQuery(course,created.id),{text:saved.text,expectedRevision:2}));
    assert.deepEqual(unchanged,saved);
    const cleared=await note(await f.req('PATCH',noteQuery(course,created.id),{text:'',expectedRevision:2}));
    assert.equal(cleared.revision,3);
    assert.equal(cleared.text,'');
    assert.deepEqual(cleared.target,course);
    assert.equal(cleared.mode,'reading');
    assert.deepEqual(await (await f.req('GET',endpoint)).json(),{notes:[cleared]});
  } finally { await f.dispose(); }
});
