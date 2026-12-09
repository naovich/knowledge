import assert from 'node:assert/strict';
import test from 'node:test';
import { findSourcedSectionHints } from '../src/s3-qualified-notions.ts';
import type { StructureNode, S3StructureOrigin } from '../src/course-structure.ts';

const sourceId='source-one';
const version='a'.repeat(64);
const ref=(blockId:string, source=sourceId, preparedVersion=version)=>({sourceId:source,sourceName:'Document fictif',blockId,preparedVersion});
const node=(id:string,kind:StructureNode['kind'],parentId:string,refs?:S3StructureOrigin['refs']):StructureNode=>({
  id,kind,parentId,name:id,description:'',goal:'',position:0,revision:1,
  ...(refs?{origin:{kind:'s3-learning-plan',proposalKind:'s3-mock-preview',executionMode:'mock',disclosure:'S3 mock — pas une IA',
    targetLevel:'beginner',planModuleId:'m',planBlockId:'b',provenanceKind:'source',refs}}:{}),
});

test('section hints only use current attested blocks in the selected source and course hierarchy',()=>{
  const rows=[
    node('Module','module','course'),node('Chapitre','chapter','Module'),
    node('a','section','Chapitre',[ref('same')]),
    node('b','section','Chapitre',[ref('same'),ref('both'),ref('same'),ref('ignored')]),
    node('old','section','Chapitre',[ref('same',sourceId,'b'.repeat(64))]),
    node('other source','section','Chapitre',[ref('same','source-two')]),
    node('missing parent','section','other course',[ref('same')]),
    node('wrong parent','section','Module',[ref('same')]),
    node('same title without provenance','section','Chapitre'),
  ];
  assert.deepEqual(findSourcedSectionHints(rows,sourceId,version,['same','both']),[
    {sectionId:'b',moduleName:'Module',chapterName:'Chapitre',sectionName:'b',matchedBlockIds:['both','same']},
    {sectionId:'a',moduleName:'Module',chapterName:'Chapitre',sectionName:'a',matchedBlockIds:['same']},
  ]);
  assert.deepEqual(findSourcedSectionHints(rows,sourceId,version,[]),[]);
});

test('only five hints are returned, with a deterministic order',()=>{
  const rows=[
    node('Module','module','course'),node('Chapitre','chapter','Module'),
    ...['g','f','e','d','c','b','a'].map(id=>node(id,'section','Chapitre',[ref('one')])),
  ];
  assert.deepEqual(findSourcedSectionHints(rows,sourceId,version,['one']).map(item=>item.sectionId),['a','b','c','d','e']);
});
