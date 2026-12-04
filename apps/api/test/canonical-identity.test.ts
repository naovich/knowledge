import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeCanonicalIdentityResolver } from '../src/canonical-identity.ts';
import { makeDomainStore } from '../src/domains.ts';
import { makeCourseStore } from '../src/courses.ts';
import { makeCourseStructureStore } from '../src/course-structure.ts';
import { ApiError } from '../src/model.ts';
import { makeNotionStore } from '../src/notions.ts';

async function tempRoot(fn: (path: string) => Promise<void>) {
  const root=await mkdtemp(join(tmpdir(),'knowledge-canonical-identity-test-'));
  try { await fn(root); }
  finally { await rm(root,{force:true,recursive:true}); }
}

async function fileState(path: string): Promise<string[]> {
  const rows: string[]=[];
  for(const entry of (await readdir(path,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const full=join(path,entry.name);
    if(entry.isDirectory())rows.push(full,...await fileState(full));
    else rows.push(full+':'+createHash('sha256').update(await readFile(full)).digest('hex'));
  }
  return rows;
}

async function stores(root: string) {
  const domains=await makeDomainStore(root);
  const courses=await makeCourseStore(root,domains.get);
  const structure=await makeCourseStructureStore(root,courses.get);
  const notions=await makeNotionStore(root,async (d,c,s)=>{
    const node=await structure.get(d,c,s);
    if(node.kind!=='section')throw new ApiError(404,'SECTION_NOT_FOUND','Inconnue');
    return node;
  });
  return {domains,courses,structure,notions};
}

async function branch(library: Awaited<ReturnType<typeof stores>>, domainId: string) {
  const course=await library.courses.create(domainId,{name:'Mécanique',level:'beginner'});
  const module=await library.structure.create(domainId,course.id,{kind:'module',parentId:course.id,name:'Mouvement'});
  const chapter=await library.structure.create(domainId,course.id,{kind:'chapter',parentId:module.id,name:'Mouvement'});
  const section=await library.structure.create(domainId,course.id,{kind:'section',parentId:chapter.id,name:'Mouvement'});
  const notion=await library.notions.create(domainId,course.id,section.id,{name:'Mouvement'});
  return { course,module,chapter,section,notion };
}

test('resolves all six types by ID without confusing homonyms in different domains/courses or writing data',async()=>{
  await tempRoot(async root=>{
    const library=await stores(root);
    const a=await library.domains.create({name:'Physique'});
    const b=await library.domains.create({name:'Physique',confirmDuplicate:true});
    const first=await branch(library,a.id);
    const second=await branch(library,b.id);
    const resolve=makeCanonicalIdentityResolver(library);
    const before=await fileState(root);
    assert.deepEqual(await resolve({kind:'domain',id:a.id}),
      {status:'found',scope:{kind:'domain',id:a.id,name:a.name,domainId:a.id}});
    const ctx={domainId:b.id,courseId:second.course.id};
    assert.deepEqual(await resolve({kind:'course',id:second.course.id}),{status:'found',scope:{
      kind:'course',id:second.course.id,name:second.course.name,...ctx,parentId:b.id,
    }});
    const mod={...ctx,moduleId:second.module.id};
    assert.deepEqual(await resolve({kind:'module',id:second.module.id}),{status:'found',scope:{
      kind:'module',id:second.module.id,name:second.module.name,...mod,parentId:second.course.id,
    }});
    const chap={...mod,chapterId:second.chapter.id};
    assert.deepEqual(await resolve({kind:'chapter',id:second.chapter.id}),{status:'found',scope:{
      kind:'chapter',id:second.chapter.id,name:second.chapter.name,...chap,parentId:second.module.id,
    }});
    const sec={...chap,sectionId:second.section.id};
    assert.deepEqual(await resolve({kind:'section',id:second.section.id}),{status:'found',scope:{
      kind:'section',id:second.section.id,name:second.section.name,...sec,parentId:second.chapter.id,
    }});
    assert.deepEqual(await resolve({kind:'notion',id:second.notion.id}),{status:'found',scope:{
      kind:'notion',id:second.notion.id,name:second.notion.name,...sec,parentId:second.section.id,
    }});
    assert.equal(first.notion.name,second.notion.name);
    assert.deepEqual(await resolve({kind:'section',id:second.notion.id}),{status:'not_found'});
    assert.deepEqual(await resolve({kind:'notion',id:randomUUID()}),{status:'not_found'});
    await assert.rejects(resolve({kind:'notion',id:'../elsewhere'}),(error:unknown)=>
      error instanceof ApiError&&error.code==='INVALID_CONTENT_IDENTITY');
    assert.deepEqual(await fileState(root),before);
  });
});

test('refuses partial or contradictory scans, even after seeing a matching item',async()=>{
  await tempRoot(async root=>{
    const library=await stores(root);
    const a=await library.domains.create({name:'A'}),b=await library.domains.create({name:'B'});
    const first=await branch(library,a.id);
    const second=await branch(library,b.id);
    const asked={kind:'notion',id:second.notion.id} as const;
    const budgeted=makeCanonicalIdentityResolver(library,{maxCollections:4});
    assert.deepEqual(await budgeted(asked),{status:'unreliable',reason:'scan_limit'});
    assert.deepEqual(await makeCanonicalIdentityResolver(library,{maxRows:1})(asked),
      {status:'unreliable',reason:'scan_limit'});
    assert.deepEqual(await makeCanonicalIdentityResolver(library,{maxCollections:1})({kind:'domain',id:b.id}),
      {status:'found',scope:{kind:'domain',name:b.name,id:b.id,domainId:b.id}});

    const unavailable=makeCanonicalIdentityResolver({...library,notions:{async list(d,c,s){
      if(d!==b.id)throw new Error('Détail privé disque');
      return await library.notions.list(d,c,s);
    }}});
    assert.deepEqual(await unavailable(asked),{status:'unreliable',reason:'store_unavailable'});
    const dropped=makeCanonicalIdentityResolver({...library,notions:{async list(d,c,s){
      if(d!==b.id)throw new ApiError(404,'SECTION_NOT_FOUND','Parent disparu');
      return await library.notions.list(d,c,s);
    }}});
    assert.deepEqual(await dropped(asked),{status:'unreliable',reason:'inconsistent_hierarchy'});

    const duplicate=makeCanonicalIdentityResolver({...library,notions:{async list(d,c,s){
      if(d===a.id)return [{...first.notion,id:second.notion.id}];
      return await library.notions.list(d,c,s);
    }}});
    assert.deepEqual(await duplicate(asked),{status:'unreliable',reason:'ambiguous_identity'});
    const impossible=makeCanonicalIdentityResolver({...library,structure:{async list(d,c){
      if(d===a.id)return [first.chapter];
      return await library.structure.list(d,c);
    }}});
    assert.deepEqual(await impossible(asked),{status:'unreliable',reason:'inconsistent_hierarchy'});
  });
});
