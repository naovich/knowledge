import assert from 'node:assert/strict';
import test from 'node:test';
import { previewLibraryArchive,type ArchiveSnapshot } from '../src/library-archive-preview.ts';
import type { MoveNode } from '../src/library-move-plan.ts';

let serial=0;
const uuid=()=>String(++serial).padStart(8,'0')+'-1234-4234-8234-123456789012';
const ref=<T extends MoveNode['kind']>({id,kind}:{id:string;kind:T})=>({id,kind});
const make=<T extends MoveNode['kind']>(kind:T,parent:MoveNode|null,position=0):MoveNode & {kind:T}=>({
  id:uuid(),kind,name:kind,parent:parent?ref(parent):null,position,
});

function fixture(){
  const domain=make('domain',null),course=make('course',domain),module=make('module',course),
    chapter=make('chapter',module),section=make('section',chapter),notion=make('notion',section),
    sibling=make('notion',section,1),outside=make('section',chapter,1),
    outsideA=make('notion',outside),outsideB=make('notion',outside,1);
  // A cross-kind UUID homonym must never cause an unrelated tag to be affected.
  outside.id=notion.id;
  outsideA.parent=ref(outside);outsideB.parent=ref(outside);
  const hierarchy=[domain,course,module,chapter,section,notion];
  const leftLink={id:uuid(),from:ref(outsideA),to:ref(notion)};
  const internalLink={id:uuid(),from:ref(notion),to:ref(sibling)};
  const outsideLink={id:uuid(),from:ref(outsideA),to:ref(outsideB)};
  const tagId=uuid(),externalTag=uuid(),sourceId=uuid();
  const attachment={id:uuid(),sourceId,target:ref(notion)};
  const unrelatedAttachment={id:uuid(),sourceId,target:ref(outside)};
  const snapshot:ArchiveSnapshot={complete:true,referencesComplete:true,nodes:[
    outsideA,sibling,section,outsideB,outside,notion,chapter,module,course,domain,
  ],references:{simpleLinks:[outsideLink,internalLink,leftLink],tagAssignments:[
    {tagId,target:ref(notion)},{tagId,target:ref(sibling)},{tagId:externalTag,target:ref(outside)},
  ],sourceAttachments:[unrelatedAttachment,attachment]}};
  return {snapshot,hierarchy,domain,course,module,chapter,section,notion,sibling,outside,outsideA,tagId,attachment,leftLink,internalLink};
}
function preview(snapshot:ArchiveSnapshot,target:MoveNode){
  const result=previewLibraryArchive(snapshot,ref(target));
  assert(result.status==='confirmation_required');
  return result;
}

test('each of the six kinds previews exactly its true descendants in hierarchy and sibling order',()=>{
  const f=fixture();
  const before=structuredClone(f.snapshot);
  Object.freeze(f.snapshot);
  Object.freeze(f.snapshot.nodes);
  for(const node of f.snapshot.nodes)Object.freeze(node);
  for(const [index,target] of f.hierarchy.entries()){
    const result=preview(f.snapshot,target);
    assert.deepEqual(result.target.path.map(ref),f.hierarchy.slice(0,index+1).map(ref));
    assert.deepEqual(result.descendants.map(ref),[
      ...f.hierarchy.slice(index+1),...(index<5?[f.sibling]:[]),...(index<4?[f.outside,...f.snapshot.nodes.filter(n=>n.parent?.id===f.outside.id&&n.parent.kind==='section').sort((a,b)=>a.position-b.position)]:[]),
    ].map(ref));
    assert.equal(Object.values(result.counts).reduce((a,b)=>a+b),result.descendants.length+1);
    assert.equal(result.counts[target.kind]>=1,true);
    assert.equal(result.preserveAccount,true);
  }
  assert.deepEqual(f.snapshot,before);
});

test('references hide only when incident, preserve destinations, source originals and tag identities',()=>{
  const f=fixture(),result=preview(f.snapshot,f.notion);
  assert.deepEqual(result.references.hideSimpleLinks.map(e=>e.id),[f.leftLink.id,f.internalLink.id]);
  assert.deepEqual(result.references.hideTagAssignments,[{tagId:f.tagId,target:ref(f.notion)}]);
  assert.deepEqual(result.references.hideSourceAttachments,[f.attachment]);
  assert.deepEqual(result.references.preserveTags,[f.tagId]);
  assert.deepEqual(result.references.preserveSources,[f.attachment.sourceId]);
  assert.equal(result.descendants.length,0);
  assert.deepEqual(preview(f.snapshot,f.section).references.preserveTags,[f.tagId]);
});

test('fingerprint is stable after data permutations, changes for real projected state changes',()=>{
  const f=fixture(),value=preview(f.snapshot,f.notion).fingerprint;
  assert.match(value,/^[0-9a-f]{64}$/);
  const reorder={...f.snapshot,nodes:[...f.snapshot.nodes].reverse(),references:{
    simpleLinks:[...f.snapshot.references.simpleLinks].reverse().map(({id,from,to})=>({id,from:to,to:from})),
    tagAssignments:[...f.snapshot.references.tagAssignments].reverse(),
    sourceAttachments:[...f.snapshot.references.sourceAttachments].reverse(),
  }};
  assert.equal(preview(reorder,f.notion).fingerprint,value);
  assert.notEqual(preview(f.snapshot,f.sibling).fingerprint,value);
  assert.notEqual(preview({...f.snapshot,nodes:f.snapshot.nodes.map(n=>n===f.outside?{...n,name:'Actualisé'}:n)},f.notion).fingerprint,value);
  assert.notEqual(preview({...f.snapshot,references:{...f.snapshot.references,simpleLinks:[]}},f.notion).fingerprint,value);
});

test('rejects invalid snapshots, missing targets and forged or incomplete reference projections',()=>{
  const f=fixture(),target=ref(f.notion);
  assert.deepEqual(previewLibraryArchive(f.snapshot,{...target,id:uuid()}),{status:'rejected',code:'target_missing'});
  assert.deepEqual(previewLibraryArchive(f.snapshot,{...target,kind:'course'}),{status:'rejected',code:'target_missing'});
  assert.deepEqual(previewLibraryArchive(f.snapshot,f.notion),{status:'rejected',code:'invalid_request'});
  assert.deepEqual(previewLibraryArchive({...f.snapshot,nodes:[...f.snapshot.nodes,f.notion]},target),{status:'rejected',code:'ambiguous_identity'});
  assert.deepEqual(previewLibraryArchive({...f.snapshot,nodes:f.snapshot.nodes.filter(n=>n!==f.course)},target),{status:'rejected',code:'invalid_snapshot'});
  for(const snapshot of [
    {...f.snapshot,referencesComplete:false} as unknown as ArchiveSnapshot,
    {...f.snapshot,references:{...f.snapshot.references,sourceAttachments:[{...f.attachment,target:ref(f.domain)}]}} as unknown as ArchiveSnapshot,
    {...f.snapshot,references:{...f.snapshot.references,simpleLinks:[{...f.leftLink,to:{...target,id:uuid()}}]}},
    {...f.snapshot,references:{...f.snapshot.references,simpleLinks:[f.leftLink,{...f.leftLink,id:uuid(),from:f.leftLink.to,to:f.leftLink.from}]}},
    {...f.snapshot,references:{...f.snapshot.references,tagAssignments:[{tagId:f.tagId,target},{tagId:f.tagId,target}]}},
  ])assert.deepEqual(previewLibraryArchive(snapshot,target),{status:'rejected',code:'invalid_references'});
});
