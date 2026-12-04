import assert from 'node:assert/strict';
import test from 'node:test';
import { makeS2RequestGuard,S2TemporarilyLimited } from '../src/s2-request-guard.ts';

test('limits model attempts on a rolling window while mock traffic leaves it untouched',()=>{
  let now=0;
  let clockReads=0;
  const guard=makeS2RequestGuard(()=>{clockReads++;return now;});
  for(let i=0;i<100;i++)guard('mock');
  assert.equal(clockReads,0);
  guard('llm');
  now=1_000;guard('llm');
  now=2_000;for(let i=0;i<4;i++)guard('llm');
  const limited=(delay:number)=>(error:unknown)=>{
    assert(error instanceof S2TemporarilyLimited);
    assert.equal(error.status,429);
    assert.equal(error.code,'S2_TEMPORARILY_LIMITED');
    assert.equal(error.retryAfterSeconds,delay);
    return true;
  };
  assert.throws(()=>guard('llm'),limited(28));
  now=29_999;assert.throws(()=>guard('llm'),limited(1));
  guard('mock');
  now=30_000;guard('llm'); // Exact boundary and rejected attempts do not extend the wait.
  assert.throws(()=>guard('llm'),limited(1));
  now=90_000;for(let i=0;i<6;i++)guard('llm');
  assert.throws(()=>guard('llm'),limited(30));
  makeS2RequestGuard(()=>now)('llm');
});
