import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readdir,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {learningNoteScope,makeLearningNoteStore} from '../src/learning-notes.ts';

const domainId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',courseId='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const sectionId='cccccccc-cccc-cccc-cccc-cccccccccccc',notionId='dddddddd-dddd-dddd-dddd-dddddddddddd';
const path='/api/domains/'+domainId+'/courses/'+courseId;
test('parses only exact scope paths',()=>{
  assert.deepEqual(learningNoteScope(path+'/learning-note'),{domainId,courseId});
  assert.deepEqual(learningNoteScope(path+'/sections/'+sectionId+'/notions/'+notionId+'/learning-note'),{domainId,courseId,sectionId,notionId});
  assert.equal(learningNoteScope(path+'/notions/'+notionId+'/learning-note'),null);
  assert.equal(learningNoteScope(path+'/learning-note?other=1'),null);
});

test('persists independent notes with private permissions; empty GET writes no note',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-note-test-'));
  try{
    const course={domainId,courseId};
    const section={...course,sectionId};
    const store=await makeLearningNoteStore(root);
    assert.deepEqual(await store.read(course),{scope:course,text:'',revision:0,updatedAt:null});
    const dir=join(root,'learning-notes');
    assert.deepEqual(await readdir(dir),[]);
    assert.equal((await stat(dir)).mode&0o777,0o700);
    const saved=await store.save(section,{text:'  Première ligne\nDeuxième ligne  ',expectedRevision:0});
    assert.equal(saved.revision,1);
    assert.equal((await store.read(course)).revision,0);
    const files=await readdir(dir);
    assert.equal(files.length,1);
    assert.equal((await stat(join(dir,files[0]!))).mode&0o777,0o600);
    const reopened=await makeLearningNoteStore(root);
    assert.deepEqual(await reopened.read(section),saved);
    assert.deepEqual(await reopened.save(section,{text:saved.text,expectedRevision:1}),saved);
  }finally{await rm(root,{recursive:true,force:true});}
});
