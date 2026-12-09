import assert from 'node:assert/strict';
import test from 'node:test';
import { makeS3NotionPreviewReceipts } from '../src/s3-notion-preview-receipts.ts';

const scope = { domainId: '00000000-0000-0000-0000-000000000001', courseId: '00000000-0000-0000-0000-000000000002',
  courseRevision: 7, structureRevision: 5 };
const notion = () => ({ id: 'notion-1', label: 'Gradient fictif', definition: 'Une définition générée.',
  refs: [{ sourceId: '00000000-0000-0000-0000-000000000003', blockId: 'b0001', preparedVersion: 'a'.repeat(64) }] });
const unavailable = { ok: false, code: 'unavailable' };

test('only returns a frozen server snapshot for the exact course, revisions and notion', () => {
  const registry = makeS3NotionPreviewReceipts();
  const input = notion();
  const expected = structuredClone(input);
  const callerScope = { ...scope };
  const receipt = registry.register(callerScope, [input])!;
  assert.match(receipt.id, /^[A-Za-z0-9_-]{32}$/u);
  input.label = 'Changed by caller';
  input.refs[0]!.blockId = 'changed';
  callerScope.courseRevision++;
  assert.deepEqual(registry.resolve(receipt.id, expected.id, scope), { ok: true, notion: expected });
  const result = registry.resolve(receipt.id, expected.id, scope);
  assert(result.ok && Object.isFrozen(result.notion) && Object.isFrozen(result.notion.refs[0]));
  assert.deepEqual(registry.resolve(receipt.id, expected.id, { ...scope, courseId: scope.domainId }), unavailable);
  assert.deepEqual(registry.resolve(receipt.id, expected.id, { ...scope, domainId: scope.courseId }), unavailable);
  assert.deepEqual(registry.resolve(receipt.id, 'another-notion', scope), unavailable);
  assert.deepEqual(registry.resolve(receipt.id, expected.id, { ...scope, courseRevision: 8 }), { ok: false, code: 'stale' });
  assert.deepEqual(registry.resolve(receipt.id, expected.id, { ...scope, structureRevision: 6 }), { ok: false, code: 'stale' });
});

test('rejects bad or duplicate references and duplicate notions without retaining a receipt', () => {
  const registry = makeS3NotionPreviewReceipts();
  const input = notion();
  assert.equal(registry.register(scope, []), undefined);
  assert.equal(registry.register(scope, [input, notion()]), undefined);
  assert.equal(registry.register(scope, [{ ...input, refs: [] }]), undefined);
  assert.equal(registry.register(scope, [{ ...input, refs: [input.refs[0]!, input.refs[0]!] }]), undefined);
  assert.equal(registry.register(scope, [{ ...input, refs: [input.refs[0]!,
    { ...input.refs[0]!, blockId: 'b0002', preparedVersion: 'b'.repeat(64) }] }]), undefined);
  assert.equal(registry.register(scope, [{ ...input, refs: [{ ...input.refs[0]!, preparedVersion: 'latest' }] }]), undefined);
});

test('does not evict an active receipt for a competing one, and expiry is exact', () => {
  let now = 100;
  const registry = makeS3NotionPreviewReceipts({ now: () => now, ttlMs: 10, capacity: 1 });
  const input = notion();
  const receipt = registry.register(scope, [input])!;
  assert.equal(receipt.expiresAt, 110);
  assert.equal(registry.register(scope, [input]), undefined);
  now = 109;
  assert.equal(registry.resolve(receipt.id, input.id, scope).ok, true);
  now = 110;
  assert.deepEqual(registry.resolve(receipt.id, input.id, scope), unavailable);
  assert.notEqual(registry.register(scope, [input])!.id, receipt.id);
});

test('the exact applied outline can rotate only its own notion receipt by one structure revision',()=>{
  let now=100;
  const registry=makeS3NotionPreviewReceipts({now:()=>now,ttlMs:20,capacity:2});
  const suggestion=notion(),proposal='a'.repeat(32),otherProposal='b'.repeat(32);
  const original=registry.register(scope,[suggestion],proposal)!;
  const other=registry.register(scope,[suggestion],otherProposal)!;
  assert.equal(registry.advanceAfterStructureApplication(proposal,{...scope,courseId:scope.domainId},6),undefined);
  assert.equal(registry.advanceAfterStructureApplication(proposal,{...scope,courseRevision:8},6),undefined);
  assert.equal(registry.advanceAfterStructureApplication(proposal,scope,7),undefined);
  assert.equal(registry.resolve(original.id,suggestion.id,scope).ok,true);
  now=119;
  const next=registry.advanceAfterStructureApplication(proposal,scope,6)!;
  assert.notEqual(next.id,original.id);
  assert.equal(next.expiresAt,original.expiresAt);
  assert.deepEqual(registry.resolve(original.id,suggestion.id,scope),unavailable);
  assert.deepEqual(registry.resolve(next.id,suggestion.id,{...scope,structureRevision:6}),{ok:true,notion:suggestion});
  assert.equal(registry.resolve(next.id,suggestion.id,scope).ok,false);
  assert.equal(registry.resolve(other.id,suggestion.id,scope).ok,true);
  assert.equal(registry.advanceAfterStructureApplication(proposal,{...scope,structureRevision:6},7),undefined);
  now=120;
  assert.deepEqual(registry.resolve(next.id,suggestion.id,{...scope,structureRevision:6}),unavailable);
  assert.equal(registry.advanceAfterStructureApplication(otherProposal,scope,6),undefined);
});
