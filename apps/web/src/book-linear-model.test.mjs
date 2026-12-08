import assert from 'node:assert/strict';
import test from 'node:test';
import {linearParts,linearChunkSize} from './book-linear-model.ts';

test('linear reading preserves every character and the original order across multiple parts',()=>{
  const fullText='🌿'.repeat(linearChunkSize)+'\nSuite  avec espaces.\nFin.';
  const parts=linearParts({fullText,blocks:[{blockId:'unrelated',text:'Must not replace full text'}]});
  assert.equal(parts.length,2);
  assert.equal(parts.map(part=>part.text).join(''),fullText);
  assert.equal(Array.from(parts[0].text).length,linearChunkSize);
});
test('without full text, uses the supplied blocks in S1 order and keeps only valid page refs',()=>{
  assert.deepEqual(linearParts({blocks:[
    {blockId:'b0020',text:'Début',sourceRef:{page:5}},
    {blockId:'b0003',text:'Suite',sourceRef:{page:-1}},
    {blockId:'vide',text:' '},
  ]}),[{blockId:'b0020',page:5,text:'Début'},{blockId:'b0003',text:'Suite'}]);
  assert.deepEqual(linearParts({}),[]);
});
