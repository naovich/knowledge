import test from 'node:test';
import assert from 'node:assert/strict';
import {pathStations} from './path-model.ts';

const summary=(mastered,notions,extra={})=>({mastered,notions,fragile:0,score:null,coverage:null,...extra});
const chapter=(id,s,notions=[],validated=false,bossBeaten=false)=>({chapterId:id,name:id,summary:s,validated,bossBeaten,notions});
test('E16-US09: chapters become stations to do, in progress or validated, with their boss and the current one',()=>{
  const stations=pathStations({chapters:[
    chapter('c1',summary(2,2),[{notionId:'n1',sectionId:'s1',state:'mastered'}],true,true),
    chapter('c2',summary(0,2),[{notionId:'n2',sectionId:'s2',state:'mastered'},{notionId:'n3',sectionId:'s3',state:'fragile'}]),
    chapter('c3',summary(0,1),[{notionId:'n4',sectionId:'s4',state:'not-started'}]),
    chapter('c4',summary(0,3,{score:40}),[]),
  ]});
  assert.deepEqual(stations.map(item=>[item.id,item.state,item.current,item.bossBeaten,item.sectionId]),[
    ['c1','done',false,true,'s1'],['c2','doing',true,false,'s3'],['c3','todo',false,false,'s4'],['c4','doing',false,false,undefined]]);
});
