import assert from 'node:assert/strict';
import test from 'node:test';
import { previewLibraryMove,type MovePreviewObservation } from '../src/library-move-preview.ts';
import type { LibraryTree,TreeNode } from '../src/library-tree.ts';

const id=(n:number)=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789012';
const ref=({id,kind}:Pick<TreeNode,'id'|'kind'>)=>({id,kind});
function domain(n:number):TreeNode{
  return {id:id(n),kind:'domain',name:'Domaine '+n,domainId:id(n),children:[]};
}
function node(n:number,kind:TreeNode['kind'],parent:TreeNode):TreeNode{
  const result={id:id(n),name:kind+' '+n,kind,domainId:parent.domainId,
    courseId:kind==='course'?id(n):parent.courseId!,
    ...(kind==='notion'?{sectionId:parent.id}:{}),children:[]};
  parent.children.push(result);
  return result;
}
const observation=(roots:TreeNode[]):MovePreviewObservation=>({before:12,after:12,tree:{parentScope:null,roots,truncated:false}});
function fixture(){
  const a=domain(1),b=domain(2),c=node(3,'course',a),a2=node(4,'course',a),b1=node(5,'course',b);
  const m=node(6,'module',c),ch=node(7,'chapter',m),s=node(8,'section',ch),n=node(1,'notion',s);
  return {a,b,c,a2,b1,m,ch,s,n,observed:observation([a,b])};
}
function accepted(input:MovePreviewObservation,choice:Parameters<typeof previewLibraryMove>[1]){
  const result=previewLibraryMove(input,choice);
  assert(result.status==='advisory');
  return result;
}

test('produces scoped before/after paths, exact stored order and type-safe same UUID references without mutation',()=>{
  const f=fixture(),before=structuredClone(f.observed);
  const result=accepted(f.observed,{source:ref(f.c),destination:ref(f.b),index:0});
  assert.equal(result.generation,12);
  assert.match(result.structuralFingerprint,/^[0-9a-f]{64}$/);
  assert(result.plan.status==='planned');
  assert.deepEqual(result.plan.moved.map(row=>row.identity),[f.c,f.m,f.ch,f.s,f.n].map(ref));
  assert.deepEqual(result.plan.moved.at(-1)?.after.path.map(ref),[f.b,f.c,f.m,f.ch,f.s,f.n].map(ref));
  assert.deepEqual(result.plan.orders,[
    {parent:ref(f.a),before:[f.c,f.a2].map(ref),after:[ref(f.a2)]},
    {parent:ref(f.b),before:[ref(f.b1)],after:[f.c,f.b1].map(ref)},
  ]);
  assert.deepEqual(f.observed,before);
});

test('rejects scoped, truncated, oversized, malformed and changing observations without pretending a target is missing',()=>{
  const f=fixture(),choice={source:ref(f.c),destination:ref(f.b)};
  const run=(tree:LibraryTree)=>previewLibraryMove({...f.observed,tree},choice);
  assert.deepEqual(run({...f.observed.tree,truncated:true}),{status:'rejected',code:'snapshot_truncated'});
  assert.deepEqual(run({...f.observed.tree,parentScope:{}}),{status:'rejected',code:'invalid_snapshot'});
  assert.deepEqual(run({...f.observed.tree,roots:[...Array(501)].map((_,i)=>domain(i+1))}),{status:'rejected',code:'snapshot_too_large'});
  assert.deepEqual(previewLibraryMove({...f.observed,before:11},choice),{status:'rejected',code:'snapshot_changed'});
  assert.deepEqual(previewLibraryMove({...f.observed,after:null},choice),{status:'rejected',code:'snapshot_changed'});
  assert.deepEqual(previewLibraryMove({...f.observed,before:null,after:null},choice),{status:'rejected',code:'snapshot_changed'});
  assert.deepEqual(previewLibraryMove({...f.observed,before:-1},choice),{status:'rejected',code:'invalid_snapshot'});
  f.n.sectionId=f.ch.id;
  assert.deepEqual(run(f.observed.tree),{status:'rejected',code:'invalid_snapshot'});
  f.n.sectionId=f.s.id;
  f.c.domainId=f.b.id;
  assert.deepEqual(run(f.observed.tree),{status:'rejected',code:'invalid_snapshot'});
  f.c.domainId=f.a.id;
  f.n.children.push(f.a);
  assert.deepEqual(run(f.observed.tree),{status:'rejected',code:'invalid_snapshot'});
});

test('accepts 500 actual nodes including nested children, but rejects even one additional node',()=>{
  const roots=Array.from({length:499},(_,i)=>domain(i+1));
  node(500,'course',roots[0]!);
  const choice={source:ref(roots[1]!),destination:null,index:0};
  assert(accepted(observation(roots),choice).plan.status==='planned');
  node(501,'course',roots[1]!);
  assert.deepEqual(previewLibraryMove(observation(roots),choice),{status:'rejected',code:'snapshot_too_large'});
});

test('authoritative structural hash is canonical across copy/writers, changes with the actual tree, and does not resolve duplicate identity',()=>{
  const f=fixture(),choice={source:ref(f.c),destination:ref(f.b)};
  const unchanged=accepted(f.observed,choice);
  const newer=structuredClone(f.observed);newer.before=newer.after=27;
  assert.equal(accepted(newer,choice).structuralFingerprint,unchanged.structuralFingerprint);
  f.a.children.reverse();
  assert.notEqual(accepted(f.observed,choice).structuralFingerprint,unchanged.structuralFingerprint);
  f.b1.name=f.c.name;
  assert(accepted(f.observed,choice).plan.status==='rename_required');
  assert.deepEqual(accepted(f.observed,{source:ref(f.n),destination:ref(f.s)}).plan.status,'no_op');
  f.b.children.push({...f.c,domainId:f.b.id,children:[]});
  assert.deepEqual(previewLibraryMove(f.observed,choice),{status:'rejected',code:'ambiguous_identity'});
});
