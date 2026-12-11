import test from 'node:test';
import assert from 'node:assert/strict';
import {creationContext,detectFileKind,move,nameProblem,notionsToAdd,readCreationJob,reviewCounts,reviewFromPlan,saveCreationJob,selectionOf,suggestedCourseName} from './creation-model.ts';

test('E16-US03: the file format is recognised without asking',()=>{
  assert.equal(detectFileKind({name:'Cours.PDF'}),'pdf');
  assert.equal(detectFileKind({name:'notes.doc'}),'docx');
  assert.equal(detectFileKind({name:'scan.jpeg'}),'image');
  assert.equal(detectFileKind({name:'cours.m4a'}),'media');
  assert.equal(detectFileKind({name:'sans-extension',type:'application/pdf'}),'pdf');
  assert.equal(detectFileKind({name:'archive.zip',type:'application/zip'}),null);
});
test('E16-US03: the course name is prefilled from what the learner gave',()=>{
  assert.equal(suggestedCourseName({kind:'file',fileName:'optique_geometrique-chapitre1.pdf'}),'Optique geometrique chapitre1');
  assert.equal(suggestedCourseName({kind:'web',url:'https://fr.wikipedia.org/wiki/R%C3%A9fraction'}),'Réfraction');
  assert.equal(suggestedCourseName({kind:'web',url:'https://www.example.org/'}),'example.org');
  assert.equal(suggestedCourseName({kind:'text',text:'\n# la lumière\nElle se propage.'}),'La lumière');
  assert.equal(suggestedCourseName({kind:'topic',topic:'  la photosynthèse '}),'La photosynthèse');
  assert.ok(suggestedCourseName({kind:'text',text:'x'.repeat(400)}).length<=160);
});
test('E16-US03: the creation journal survives a reload and tags its document',()=>{
  const memory=new Map();const store={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
  const job={version:1,id:'abcdef12-0000',startedAt:'2026-12-11T10:00:00.000Z',input:{kind:'text',label:'Optique'},courseName:'Optique',level:'beginner',
    domain:{newName:'Sciences'},context:creationContext('Optique','abcdef12-0000'),step:'analysis',sourceId:'s1'};
  assert.equal(saveCreationJob(job,store),true);
  assert.deepEqual(readCreationJob(store),job);
  assert.match(job.context,/Optique.*abcdef12/);
  store.setItem('knowledge.course-creation','{"version":2}');
  assert.equal(readCreationJob(store),null);
});
const plan=[
  {id:'m1',title:'Bases',items:[
    {id:'c1',title:'Lumière',description:'',provenance:'source',refs:[{sourceId:'s',sourceName:'Optique.pdf',page:3},{sourceId:'s',sourceName:'Optique.pdf',page:2}],
      suggestedNotions:[{id:'n1',label:'Rayon',refs:[{sourceId:'s',sourceName:'Optique.pdf',page:3}]}]},
    {id:'c2',title:'Pour aller plus loin',description:'',provenance:'generated',refs:[]}]},
  {id:'m2',title:'Applications',items:[{id:'c3',title:'Lentilles',description:'',provenance:'source',refs:[{sourceId:'s',sourceName:'Optique.pdf'}]}]},
];
const outline=[{name:'Bases',moduleId:'m1',chapters:[{name:'Lumière',blockId:'c1',origin:'source',sections:['Lumière']},{name:'Pour aller plus loin',blockId:'c2',origin:'generated',sections:[]}]},
  {name:'Applications',moduleId:'m2',chapters:[{name:'Lentilles',blockId:'c3',origin:'source',sections:['Lentilles']}]}];
test('E16-US04: everything is selected by default, with its origin and pages',()=>{
  const review=reviewFromPlan(plan,outline);
  assert.deepEqual(review[0].chapters[0].pages,[2,3]);
  assert.equal(review[0].chapters[1].origin,'generated');
  assert.deepEqual(reviewCounts(review),{modules:2,chapters:3,sections:2,notions:1});
  assert.deepEqual(selectionOf(review),[
    {moduleId:'m1',chapters:[{blockId:'c1',sections:[{index:0}]},{blockId:'c2',sections:[]}]},
    {moduleId:'m2',chapters:[{blockId:'c3',sections:[{index:0}]}]}]);
});
test('E16-US04: unchecked, renamed and reordered items shape the selection',()=>{
  let review=reviewFromPlan(plan,outline);
  review=move(review,1,-1);
  review[1]={...review[1],name:'  Les bases ',chapters:move(review[1].chapters,1,-1)};
  review[1].chapters[0]={...review[1].chapters[0],checked:false};
  review[1].chapters[1]={...review[1].chapters[1],name:'La lumière',sections:[{...review[1].chapters[1].sections[0],name:'Propagation'}]};
  assert.deepEqual(selectionOf(review),[
    {moduleId:'m2',chapters:[{blockId:'c3',sections:[{index:0}]}]},
    {moduleId:'m1',name:'Les bases',chapters:[{blockId:'c1',name:'La lumière',sections:[{index:0,name:'Propagation'}]}]}]);
  assert.deepEqual(notionsToAdd(review),[{notionId:'n1',label:'Rayon',moduleId:'m1',blockId:'c1'}]);
  review[1].chapters[1]={...review[1].chapters[1],sections:[{...review[1].chapters[1].sections[0],checked:false}]};
  assert.deepEqual(notionsToAdd(review),[],'a notion needs its section');
  review[1].chapters[1]={...review[1].chapters[1],name:'  '};
  assert.match(nameProblem(review),/nom à chaque chapitre/);
  assert.match(nameProblem(review.map(module=>({...module,checked:false}))),/au moins un chapitre/);
});
test('E16-US04: a demo plan without sections keeps every section of a chapter',()=>{
  assert.deepEqual(selectionOf(reviewFromPlan(plan))[1],{moduleId:'m2',chapters:[{blockId:'c3'}]});
});
test('E16-US04: kept notions need a kept section in their chapter',()=>{
  const review=reviewFromPlan(plan,outline);
  review[0].chapters[0]={...review[0].chapters[0],sections:[{...review[0].chapters[0].sections[0],checked:false}]};
  assert.match(nameProblem(review),/Rayon|Lumière.*section/);
  review[0].chapters[0]={...review[0].chapters[0],notions:[{...review[0].chapters[0].notions[0],checked:false}]};
  assert.equal(nameProblem(review),null);
});
