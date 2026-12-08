import assert from 'node:assert/strict';
import test from 'node:test';
import {answerPhotoMaxBytes,inspectAnswerPhoto} from './revision-photo.ts';

function png(width,height){
  const header=Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000','hex');
  header.writeUInt32BE(width,16);header.writeUInt32BE(height,20);
  return new Blob([header],{type:'image/png'});
}
test('checks supported photo headers and bounds before showing a preview',async()=>{
  await inspectAnswerPhoto(png(4032,3024));
  const jpeg=Buffer.from('ffd8ffe000040000ffc00008080001000101','hex');
  await inspectAnswerPhoto(new Blob([jpeg],{type:'image/jpeg'}));
  await assert.rejects(inspectAnswerPhoto(new Blob([jpeg],{type:'image/png'})),/n’est pas lisible/);
  await assert.rejects(inspectAnswerPhoto(png(6000,6000)),/trop grande en pixels/);
  await assert.rejects(inspectAnswerPhoto(png(0,200)),/n’est pas lisible/);
  await assert.rejects(inspectAnswerPhoto(new Blob([Buffer.alloc(answerPhotoMaxBytes+1)],{type:'image/png'})),/8 Mio/);
  await assert.rejects(inspectAnswerPhoto(new Blob([],{type:'image/png'})),/vide/);
  await assert.rejects(inspectAnswerPhoto(new Blob(['fake image'],{type:'image/svg+xml'})),/JPEG ou PNG/);
});
