import assert from 'node:assert/strict';
import test from 'node:test';
import {revisionPhotoOcrEnabledFromEnv} from '../src/revision-photo-config.ts';

test('photo OCR is explicitly opt-in and requires a separately specified native loopback S1 port',()=>{
  assert.equal(revisionPhotoOcrEnabledFromEnv({}),false);
  assert.equal(revisionPhotoOcrEnabledFromEnv({KNOWLEDGE_S1_PORT:'4331'}),false);
  assert.equal(revisionPhotoOcrEnabledFromEnv({KNOWLEDGE_REVISION_PHOTO_OCR:'0',KNOWLEDGE_S1_PORT:'4331'}),false);
  for(const flag of ['','true','yes',' 1']){
    assert.throws(()=>revisionPhotoOcrEnabledFromEnv({KNOWLEDGE_REVISION_PHOTO_OCR:flag,KNOWLEDGE_S1_PORT:'4331'}),/doit valoir 0 ou 1/);
  }
  for(const port of [undefined,'','0','65536','http://example.test',' 4331']){
    assert.throws(()=>revisionPhotoOcrEnabledFromEnv({KNOWLEDGE_REVISION_PHOTO_OCR:'1',KNOWLEDGE_S1_PORT:port}),/KNOWLEDGE_S1_PORT explicite et valide/);
  }
  assert.equal(revisionPhotoOcrEnabledFromEnv({KNOWLEDGE_REVISION_PHOTO_OCR:'1',KNOWLEDGE_S1_PORT:'4331'}),true);
});
