import assert from 'node:assert/strict';
import test from 'node:test';

import { planLibraryMove,type MoveNode,type MoveSnapshot } from '../src/library-move-plan.ts';

let counter=0;
const uuid=()=>String(++counter).padStart(8,'0')+'-1234-4234-8234-123456789012';
const ref=({id,kind}:MoveNode)=>({id,kind});
const node=(kind:MoveNode['kind'],name:string,parent:MoveNode|null,position=0):MoveNode=>({
  id:uuid(),kind,name,parent:parent?ref(parent):null,position,
});
function fixture(){
  const domainA=node('domain','Sciences',null,0),domainB=node('domain','Technique',null,1);
  const courseA=node('course','Physique',domainA,0),courseB=node('course','Technologies',domainB,0);
  const moduleA=node('module','Mécanique',courseA,0),moduleB=node('module','Robotique',courseB,0);
  const chapterA=node('chapter','Forces',moduleA,0),chapterB=node('chapter','Actionneurs',moduleB,0);
  const sectionA=node('section','Modèles',chapterA,0),sectionB=node('section','Énergie',chapterB,0);
  const notionA=node('notion','Travail',sectionA,0),notionB=node('notion','Rendement',sectionB,0);
  const otherCourse=node('course','Chimie',domainA,1);
  const otherNotion=node('notion','Puissance',sectionA,1);
  const snapshot:MoveSnapshot={complete:true,nodes:[
    notionA,sectionB,domainA,otherCourse,moduleB,chapterA,sectionA,courseB,notionB,
    domainB,moduleA,courseA,chapterB,otherNotion,
  ]}; // Input array order is deliberately unrelated to sibling order.
  return {domainA,domainB,courseA,courseB,moduleA,moduleB,chapterA,chapterB,sectionA,sectionB,notionA,notionB,otherCourse,otherNotion,snapshot};
}

test('plans all five compatible parent transfers and previews real descendant paths without changing any input',()=>{
  const f=fixture();
  const before=structuredClone(f.snapshot);
  Object.freeze(f.snapshot.nodes);
  for(const n of f.snapshot.nodes){Object.freeze(n);if(n.parent)Object.freeze(n.parent);}
  for(const [source,destination,pathLength,subtree] of [
    [f.courseA,f.domainB,2,[f.courseA,f.moduleA,f.chapterA,f.sectionA,f.notionA,f.otherNotion]],
    [f.moduleA,f.courseB,3,[f.moduleA,f.chapterA,f.sectionA,f.notionA,f.otherNotion]],
    [f.chapterA,f.moduleB,4,[f.chapterA,f.sectionA,f.notionA,f.otherNotion]],
    [f.sectionA,f.chapterB,5,[f.sectionA,f.notionA,f.otherNotion]],
    [f.notionA,f.sectionB,6,[f.notionA]],
  ] as const){
    const plan=planLibraryMove(f.snapshot,{source:ref(source),destination:ref(destination)});
    assert.equal(plan.status,'planned');
    assert(plan.status==='planned');
    assert.deepEqual(plan.moved.map(entry=>entry.identity),subtree.map(ref));
    const [root]=plan.moved;
    assert.equal(root?.before.path[0]?.id,f.domainA.id);
    assert.equal(root?.after.path[0]?.id,f.domainB.id);
    assert.equal(root?.after.path.length,pathLength);
    assert.equal(root?.after.path.at(-2)?.id,destination.id);
    assert.equal(root?.after.path.at(-1)?.name,source.name);
    assert.equal(root?.after.position,1);
    assert.equal(plan.orders.length,2);
    assert.deepEqual(plan.orders[1]?.parent,ref(destination));
    assert.deepEqual(plan.orders[1]?.after.at(-1),ref(source));
    for(const entry of plan.moved.slice(1)){
      assert.deepEqual(entry.before.parent,entry.after.parent);
      assert.equal(entry.before.position,entry.after.position);
      assert.equal(entry.after.path.at(-1)?.id,entry.identity.id);
      assert.equal(entry.after.path[0]?.id,f.domainB.id);
    }
  }
  assert.deepEqual(f.snapshot,before);
});

test('same-parent default and same position are no-ops; explicit compatible same-level ordering is preserved',()=>{
  const f=fixture();
  for(const index of [undefined,0]){
    const choice={source:ref(f.notionA),destination:ref(f.sectionA),...(index!==undefined?{index}:{})};
    const result=planLibraryMove(f.snapshot,choice);
    assert(result.status==='no_op');
    assert.equal(result.location.position,0);
    assert.equal(result.location.path.at(-1)?.name,'Travail');
  }
  const order=planLibraryMove(f.snapshot,{source:ref(f.notionA),destination:ref(f.sectionA),index:1});
  assert(order.status==='planned');
  assert.equal(order.moved.length,1);
  assert.deepEqual(order.moved[0]?.before.path,order.moved[0]?.after.path);
  assert.deepEqual(order.orders,[{
    parent:ref(f.sectionA),before:[ref(f.notionA),ref(f.otherNotion)],after:[ref(f.otherNotion),ref(f.notionA)],
  }]);
  const rootOrder=planLibraryMove(f.snapshot,{source:ref(f.domainA),destination:null,index:1});
  assert(rootOrder.status==='planned');
  assert.deepEqual(rootOrder.orders,[{parent:null,before:[ref(f.domainA),ref(f.domainB)],after:[ref(f.domainB),ref(f.domainA)]}]);
});

test('normalized homonyms in addressed parent require a distinct name while preserving all descendant names',()=>{
  const f=fixture();
  const collision=node('course','  PHYSIQUE  ',f.domainB,1);
  const second=node('course','Énergie appliquée',f.domainB,2);
  const snapshot={...f.snapshot,nodes:[...f.snapshot.nodes,collision,second]};
  const choice={source:ref(f.courseA),destination:ref(f.domainB)};
  const conflict=planLibraryMove(snapshot,choice);
  assert.deepEqual(conflict,{status:'rename_required',identity:ref(f.courseA),requestedName:'Physique',
    destinationPath:[{...ref(f.domainB),name:f.domainB.name}],conflicts:[{...ref(collision),name:collision.name}]});
  const another=planLibraryMove(snapshot,{...choice,rename:'E\u0301NERGIE   appliquée'});
  assert(another.status==='rename_required');
  assert.equal(another.conflicts[0]?.id,second.id);
  const ready=planLibraryMove(snapshot,{...choice,rename:'  Physique appliquée  ',index:1});
  assert(ready.status==='planned');
  assert.equal(ready.moved[0]?.after.path.at(-1)?.name,'Physique appliquée');
  assert.equal(ready.moved[1]?.after.path.at(-1)?.name,f.moduleA.name);
  assert.equal(ready.moved[1]?.after.path.at(-2)?.name,'Physique appliquée');
  assert.deepEqual(ready.orders[1]?.after,[ref(f.courseB),ref(f.courseA),ref(collision),ref(second)]);
  assert.deepEqual(planLibraryMove(f.snapshot,{...choice,rename:'Autre nom'}),{status:'rejected',code:'unexpected_rename'});
});

test('rejects incompatible, cyclic, missing and malformed requests without mistaking incomplete data for absence',()=>{
  const f=fixture();
  for(const [source,destination,code] of [
    [f.courseA,f.courseA,'cycle'],[f.courseA,f.notionA,'cycle'],[f.moduleA,f.sectionA,'cycle'],
    [f.notionA,f.courseB,'incompatible_parent'],[f.domainA,f.domainB,'incompatible_parent'],
    [f.notionA,null,'incompatible_parent'],
  ] as const){
    assert.deepEqual(planLibraryMove(f.snapshot,{source:ref(source),destination:destination?ref(destination):null}),{status:'rejected',code});
  }
  const choice={source:ref(f.notionA),destination:ref(f.sectionB)};
  const missing=node('notion','Introuvable',f.sectionA);
  assert.deepEqual(planLibraryMove(f.snapshot,{...choice,source:ref(missing)}),{status:'rejected',code:'source_missing'});
  assert.deepEqual(planLibraryMove(f.snapshot,{...choice,destination:ref(node('section','Absente',f.chapterB))}),
    {status:'rejected',code:'destination_missing'});
  assert.deepEqual(planLibraryMove(f.snapshot,{...choice,index:2}),{status:'rejected',code:'invalid_position'});
  assert.deepEqual(planLibraryMove(f.snapshot,{...choice,index:-1}),{status:'rejected',code:'invalid_request'});
  assert.deepEqual(planLibraryMove(f.snapshot,{...choice,rename:'\n\t '}),{status:'rejected',code:'invalid_request'});
  assert.deepEqual(planLibraryMove({...f.snapshot,nodes:[...f.snapshot.nodes,{...f.notionA,name:'Autre occurrence'}]},choice),
    {status:'rejected',code:'ambiguous_identity'});
  const invalid=[
    {...f.snapshot,nodes:f.snapshot.nodes.filter(n=>n.id!==f.domainB.id)},
    {...f.snapshot,nodes:f.snapshot.nodes.map(n=>n.id===f.courseA.id?{...n,parent:ref(f.notionA)}:n)},
    {...f.snapshot,nodes:f.snapshot.nodes.map(n=>n.id===f.otherCourse.id?{...n,position:0}:n)},
    {complete:false,nodes:f.snapshot.nodes} as unknown as MoveSnapshot,
  ];
  for(const snapshot of invalid)assert.deepEqual(planLibraryMove(snapshot,choice),{status:'rejected',code:'invalid_snapshot'});
});

test('identity keys retain kind even where an identifier occurs in two compatible hierarchy levels',()=>{
  const f=fixture();
  const sameId={...f.notionA,id:f.sectionB.id};
  const snapshot={...f.snapshot,nodes:f.snapshot.nodes.map(n=>n.id===f.notionA.id?sameId:n)};
  const result=planLibraryMove(snapshot,{source:ref(sameId),destination:ref(f.sectionB)});
  assert(result.status==='planned');
  assert.deepEqual(result.moved[0]?.identity,{kind:'notion',id:f.sectionB.id});
  assert.deepEqual(result.moved[0]?.after.parent,{kind:'section',id:f.sectionB.id});
});
