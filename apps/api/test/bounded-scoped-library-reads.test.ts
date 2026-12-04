import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {mkdtemp,open,rm,writeFile,type FileHandle} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

import {makeCourseStructureStore} from '../src/course-structure.ts';
import {ApiError} from '../src/model.ts';
import {makeNotionStore} from '../src/notions.ts';

const id=(n:number)=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');

test('scoped list/get carry one shared budget through prerequisite reads and never fall back after failure',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-budget-scoped-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const domain=id(1),course=id(2);
  const marker=join(dir,'parent-private-snapshot.json');
  await writeFile(marker,'{"parent":true}',{mode:0o600});
  let usedByCourse:object|undefined,usedBySection:object|undefined;
  const structure=await makeCourseStructureStore(dir,async(d,c,budget)=>{
    usedByCourse=budget;
    if(d!==domain||c!==course)throw new ApiError(404,'COURSE_NOT_FOUND','Incorrect scope');
    if(!budget)return;
    const file=await open(marker,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{assert.deepEqual(JSON.parse(await budget.readUtf8(file)),{parent:true});}finally{await file.close();}
  });
  const module=await structure.create(domain,course,{kind:'module',parentId:course,name:'Module'});
  const chapter=await structure.create(domain,course,{kind:'chapter',parentId:module.id,name:'Chapitre'});
  const section=await structure.create(domain,course,{kind:'section',parentId:chapter.id,name:'Section'});
  const notions=await makeNotionStore(dir,async(d,c,s,budget)=>{
    usedBySection=budget;
    const node=await structure.get(d,c,s,budget);
    if(node.kind!=='section')throw new ApiError(404,'SECTION_NOT_FOUND','Incorrect section');
  });
  const notion=await notions.create(domain,course,section.id,{name:'Notion ciblée'});
  const fail=new Error('cumulative read cap');
  function track(canRead:number){
    const files:FileHandle[]=[];
    const budget={async readUtf8(file:FileHandle){
      files.push(file);
      if(files.length>canRead)throw fail;
      return await file.readFile('utf8');
    }};
    return {budget,files};
  }
  for(const operation of [
    (budget:ReturnType<typeof track>['budget'])=>notions.list(domain,course,section.id,budget),
    (budget:ReturnType<typeof track>['budget'])=>notions.get(domain,course,section.id,notion.id,budget),
  ]){
    const success=track(3);
    await operation(success.budget);
    assert.equal(usedByCourse,success.budget);
    assert.equal(usedBySection,success.budget);
    assert.deepEqual(success.files.map(file=>file.fd),[-1,-1,-1]);
    for(const allowance of [0,1,2]){
      const failure=track(allowance);
      await assert.rejects(operation(failure.budget),error=>error===fail);
      assert.equal(failure.files.length,allowance+1);
      assert(failure.files.every(file=>file.fd===-1));
    }
  }
  for(const operation of [
    (budget:ReturnType<typeof track>['budget'])=>structure.list(domain,course,budget),
    (budget:ReturnType<typeof track>['budget'])=>structure.get(domain,course,section.id,budget),
  ]){
    const read=track(1);
    await assert.rejects(operation(read.budget),error=>error===fail);
    assert.deepEqual(read.files.map(file=>file.fd),[-1,-1]);
  }
  const rejectedScope=track(4);
  await assert.rejects(notions.list(id(999),course,section.id,rejectedScope.budget),{code:'COURSE_NOT_FOUND'});
  assert.equal(rejectedScope.files.length,0);
  await assert.rejects(notions.list(domain,course,module.id,rejectedScope.budget),{code:'SECTION_NOT_FOUND'});
  assert.deepEqual(rejectedScope.files.map(file=>file.fd),[-1,-1]);
  // Omitted budgets preserve existing read calls and return values.
  assert.equal((await notions.get(domain,course,section.id,notion.id)).name,'Notion ciblée');
  assert.equal(usedBySection,undefined);
  assert.equal(usedByCourse,undefined);
});

test('budgeted snapshots cannot hang opening a named pipe or enter the byte reader before regular-file validation',
  {skip:process.platform==='win32',timeout:3000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'knowledge-budget-fifo-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const domain=id(1),course=id(2),section=id(3);
    const structure=await makeCourseStructureStore(dir,async()=>{});
    const notions=await makeNotionStore(dir,async()=>{});
    const fifo=promisify(execFile);
    await fifo('mkfifo',['-m','600',join(dir,'course-structure',domain+'-'+course+'.json')]);
    await fifo('mkfifo',['-m','600',join(dir,'notions',domain+'-'+course+'-'+section+'.json')]);
    const budget={async readUtf8(){throw new Error('must not read the pipe');}};
    await assert.rejects(structure.list(domain,course,budget),/doit être privé/);
    await assert.rejects(notions.list(domain,course,section,budget),/doit être privé/);
  });
