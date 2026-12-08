import assert from 'node:assert/strict';
import test from 'node:test';
import {buildPrerequisitePath,pathNodeKey,prerequisitePathLimits} from './prerequisite-path.ts';

const node=(id,name=id,sectionId='section')=>({domainId:'d',courseId:'c',sectionId,notionId:id,name});
const edge=(target,relation='prerequisite')=>({id:'edge:'+pathNodeKey(target),target,relation});
const run=(root,graph)=>buildPrerequisitePath(root,async n=>{
  const out=graph.get(pathNodeKey(n));
  if(out instanceof Error)throw out;
  return out??[];
},new AbortController().signal);

test('orders the shared ancestor once, ignores non-prerequisites and distinguishes full identities',async()=>{
  const root=node('root','Projet'),left=node('one','A'),right=node('one','B','other-section');
  const shared=node('shared','Fondations'),unrelated=node('unrelated','Autre');
  const graph=new Map([[pathNodeKey(root),[edge(right),edge(unrelated,'related'),edge(left)]],
    [pathNodeKey(left),[edge(shared)]],[pathNodeKey(right),[edge(shared)]]]);
  const result=await run(root,graph);
  assert.deepEqual(result.order,[shared,left,right,root]);
  assert.equal(result.reasons.length,4);
  assert.equal(result.cycle,null);assert.equal(result.limited,false);
});

test('flags cycles instead of recommending any order',async()=>{
  const a=node('a'),b=node('b'),c=node('c');
  const result=await run(a,new Map([[pathNodeKey(a),[edge(b)]],[pathNodeKey(b),[edge(c)]],[pathNodeKey(c),[edge(a)]]]));
  assert.deepEqual(result.order,[]);
  assert.deepEqual(result.cycle,[a,b,c,a]);
});

test('returns partial evidence for missing branches and hard bounds reads',async()=>{
  const root=node('root'),missing=node('missing');
  const incomplete=await run(root,new Map([[pathNodeKey(root),[edge(missing)]],[pathNodeKey(missing),Error('not available')]]));
  assert.deepEqual(incomplete.unreadable,[missing]);
  const ids=Array.from({length:80},(_,i)=>node('n'+i));
  let reads=0;
  const limited=await buildPrerequisitePath(root,async n=>{reads++;return n.notionId==='root'?ids.map(n=>edge(n)):[];},new AbortController().signal);
  assert.equal(limited.limited,true);assert.equal(reads,prerequisitePathLimits.nodes);assert.equal(limited.reasons.length,prerequisitePathLimits.edges);
  let depthReads=0;
  const deep=await buildPrerequisitePath(node('0'),async n=>{depthReads++;return [edge(node(String(Number(n.notionId)+1)))];},new AbortController().signal);
  assert.equal(deep.limited,true);assert.equal(depthReads,prerequisitePathLimits.depth+1);
});

test('honors cancellation and does not continue reading other nodes',async()=>{
  const c=new AbortController();
  let reads=0;
  await assert.rejects(buildPrerequisitePath(node('a'),async()=>{reads++;c.abort();return [edge(node('b'))];},c.signal),{name:'AbortError'});
  assert.equal(reads,1);
});
