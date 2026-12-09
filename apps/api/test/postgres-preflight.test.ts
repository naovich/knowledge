import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test,{type TestContext} from 'node:test';
import {inspectPostgresFilePreflight} from '../src/postgres-preflight.ts';

const idA='10000000-0000-4000-8000-000000000001',idB='10000000-0000-4000-8000-000000000002';
const courseId='10000000-0000-4000-8000-000000000003',otherId='10000000-0000-4000-8000-000000000004';
const at='2026-01-15T00:00:00.000Z';
const shared={description:'Texte fictif à ne pas afficher',goal:'',createdAt:at,updatedAt:at};
const named=(id:string)=>({id,name:'Domaine confidentiel de démonstration',revision:1,...shared});
const course=(parent:string,id=courseId)=>({id,domainId:parent,name:'Cours confidentiel de démonstration',level:'beginner',...shared});
async function fixture(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'knowledge-pg-preflight-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'domains'),{mode:0o700});
  await mkdir(join(root,'courses'),{mode:0o700});
  const put=(name:string,value:unknown)=>writeFile(join(root,name),JSON.stringify(value),{mode:0o600});
  await put('domains/index.json',{schemaVersion:1,domains:[named(idA),named(idB)]});
  return {root,put};
}

test('reads only a private synthetic snapshot, counts legacy revisions, never writes and never outputs names',async t=>{
  const {root,put}=await fixture(t);
  await put('courses/'+idA+'.json',{schemaVersion:1,courses:[course(idA)]});
  const path=join(root,'domains','index.json'),before=await readFile(path);
  const items=await readdir(root);
  const report=await inspectPostgresFilePreflight(root);
  assert.deepEqual(report,{scope:'domains_and_courses',readyForScope:true,counts:{domains:2,courses:1,legacyRevisions:1},blockers:[],otherDataUnchanged:true});
  assert(!JSON.stringify(report).includes('confidentiel'));
  assert.deepEqual(await readdir(root),items);
  assert.deepEqual(await readFile(path),before);
});

test('flags orphaned snapshots and globally reused course IDs without revealing file names',async t=>{
  const {root,put}=await fixture(t);
  await put('courses/'+idA+'.json',{schemaVersion:1,courses:[course(idA)]});
  await put('courses/'+idB+'.json',{schemaVersion:1,courses:[course(idB)]});
  await put('courses/'+otherId+'.json',{schemaVersion:1,courses:[]});
  const report=await inspectPostgresFilePreflight(root);
  assert.equal(report.readyForScope,false);
  assert.deepEqual(report.blockers,['DUPLICATE_COURSE_ID','ORPHAN_COURSE_SNAPSHOT']);
  assert(!JSON.stringify(report).includes(otherId));
});

test('does not follow a linked file and refuses an already marked database directory',async t=>{
  const {root,put}=await fixture(t);
  await put('outside.json',{schemaVersion:1,courses:[course(idA)]});
  await symlink(join(root,'outside.json'),join(root,'courses',idA+'.json'));
  assert.deepEqual((await inspectPostgresFilePreflight(root)).blockers,['INVALID_COURSE_SNAPSHOT']);
  await mkdir(join(root,'.knowledge-postgres'));
  await assert.rejects(inspectPostgresFilePreflight(root),/appartient déjà/);
});

test('an empty directory cannot be mistaken for an initialized file store',async t=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-pg-empty-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const report=await inspectPostgresFilePreflight(root);
  assert.equal(report.readyForScope,false);
  assert.deepEqual(report.blockers,['NO_FILE_STORE']);
  assert.deepEqual(await readdir(root),[]);
});
