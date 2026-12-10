import assert from 'node:assert/strict';
import test from 'node:test';

import type { LearningPlanRequestV1, LearningPlanResultV1 } from '@knowledge/s3-learning-plan-contract';

import {
  makeAuthorizedLoopbackS3ModelTransport,
  makeLoopbackS3LearningPlanTransport,
  makeS3ModelLearningPlanBridge,
  makeS3LearningPlanBridge,
  S3LearningPlanBridgeError,
  type PersistedPreparedSourceSnapshot,
  type S3LearningPlanBridgeDependencies,
  type ValidatedS2MockArtifacts,
} from '../src/s3-learning-plan-bridge.ts';

const versionA = 'a'.repeat(64);
const versionB = 'b'.repeat(64);

function source(sourceId: string, preparedVersion: string, entries: Array<[string, string]>): PersistedPreparedSourceSnapshot {
  let fullText = '';
  const blocks: PersistedPreparedSourceSnapshot['blocks'] = [];
  for (const [blockId, text] of entries) {
    if (fullText) fullText += '\n\n';
    const start = fullText.length;
    fullText += text;
    blocks.push({ blockId, text, fullTextRange: { start, end: fullText.length, unit: 'character', format: 'plain' } });
  }
  return { sourceId, preparedVersion, fullText, blocks };
}

const alpha = source('source-alpha', versionA, [['alpha-1', 'Persisted alpha foundations.'], ['alpha-2', 'Persisted alpha practice.']]);
const beta = source('source-beta', versionB, [['beta-1', 'Persisted beta comparison.']]);

function successfulResult(request: LearningPlanRequestV1): LearningPlanResultV1 {
  return {
    contractVersion: '1',
    kind: 'learning_plan',
    targetLevel: request.targetLevel,
    title: 'Synthetic multisource plan',
    modules: [{
      moduleId: 'module-1',
      title: 'Synthetic module',
      blocks: [{
        blockId: 'plan-1',
        title: 'Compare the sources',
        learningObjective: 'Connect the persisted synthetic ideas.',
        provenance: {
          kind: 'source',
          references: request.sources.map(item => ({ sourceId: item.sourceId, blockIds: [item.blocks[0]!.blockId] })),
        },
      }],
    }],
    warnings: [],
    unusableSources: [],
  };
}

function dependencies(overrides: Partial<S3LearningPlanBridgeDependencies> = {}): S3LearningPlanBridgeDependencies {
  const snapshots = new Map([[alpha.sourceId, alpha], [beta.sourceId, beta]]);
  return {
    async loadSource(sourceId) { return structuredClone(snapshots.get(sourceId) ?? null); },
    async loadMockSemantic(sourceId, preparedVersion) {
      if (sourceId !== alpha.sourceId) return null;
      return {
        validated: true,
        executionMode: 'mock',
        sourceId,
        preparedVersion,
        summary: { text: 'Validated mock summary.', sourceBlockIds: ['alpha-1'] },
        conceptCandidates: [{ label: 'Mock concept', definition: 'Synthetic definition.', sourceBlockIds: ['alpha-2'] }],
      };
    },
    transport: { async contextualize(request) { return successfulResult(request); } },
    timeoutMs: 100,
    ...overrides,
  };
}

async function bridgeFailure(action: Promise<unknown>, code: S3LearningPlanBridgeError['code']) {
  await assert.rejects(action, error => error instanceof S3LearningPlanBridgeError && error.code === code);
}

test('builds a bounded happy multisource request only from persisted text and validated mock S2 artifacts', async () => {
  let submitted: LearningPlanRequestV1 | undefined;
  const bridge = makeS3LearningPlanBridge(dependencies({
    transport: {
      async contextualize(request) {
        submitted = structuredClone(request);
        return successfulResult(request);
      },
    },
  }));

  const proposal = await bridge.generate({ sourceIds: ['source-alpha', 'source-beta'], targetLevel: 'advanced' });

  assert.equal(submitted?.sources[0]?.blocks[0]?.text, 'Persisted alpha foundations.');
  assert.deepEqual(submitted?.sources[0]?.semanticAnalysis, {
    summary: { text: 'Validated mock summary.', sourceBlockIds: ['alpha-1'] },
    conceptCandidates: [{ label: 'Mock concept', definition: 'Synthetic definition.', sourceBlockIds: ['alpha-2'] }],
  });
  assert.equal(submitted?.sources[1]?.semanticAnalysis, undefined);
  assert.equal(proposal.executionMode, 'mock');
  assert.equal(proposal.disclosure, 'S3 mock — not AI');
  assert.equal(proposal.result.targetLevel, 'advanced');
  assert.deepEqual(proposal.sourceVersions, [
    { sourceId: 'source-alpha', preparedVersion: versionA },
    { sourceId: 'source-beta', preparedVersion: versionB },
  ]);
});

test('rejects client content, duplicate selection and contract bounds before transport', async () => {
  let calls = 0;
  const bridge = makeS3LearningPlanBridge(dependencies({
    transport: { async contextualize(request) { calls += 1; return successfulResult(request); } },
  }));
  await bridgeFailure(bridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner', content: 'client supplied' }), 'INVALID_SELECTION');
  await bridgeFailure(bridge.generate({ sourceIds: ['source-alpha', 'source-alpha'], targetLevel: 'beginner' }), 'INVALID_SELECTION');
  await bridgeFailure(bridge.generate({ sourceIds: Array.from({ length: 17 }, (_, index) => `source-${index}`), targetLevel: 'beginner' }), 'INVALID_SELECTION');

  const oversized = source('source-alpha', versionA, [['alpha-1', 'x'.repeat(20_001)]]);
  const oversizedBridge = makeS3LearningPlanBridge(dependencies({
    async loadSource() { return oversized; },
    transport: { async contextualize(request) { calls += 1; return successfulResult(request); } },
  }));
  await bridgeFailure(oversizedBridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'INVALID_PERSISTED_SOURCE');
  assert.equal(calls, 0);
});

test('maps timeout and unavailable transport failures without retrying', async () => {
  let timeoutCalls = 0;
  const timeoutBridge = makeS3LearningPlanBridge(dependencies({
    timeoutMs: 5,
    transport: {
      contextualize(_request, signal) {
        timeoutCalls += 1;
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      },
    },
  }));
  await bridgeFailure(timeoutBridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'S3_TIMEOUT');
  assert.equal(timeoutCalls, 1);

  let unavailableCalls = 0;
  const unavailableBridge = makeS3LearningPlanBridge(dependencies({
    transport: {
      async contextualize() { unavailableCalls += 1; throw new Error('synthetic unavailable'); },
    },
  }));
  await bridgeFailure(unavailableBridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'S3_UNAVAILABLE');
  assert.equal(unavailableCalls, 1);
});

test('rejects unknown, cross-source and target-level response claims against the exact submitted context', async t => {
  await t.test('unknown citation', async () => {
    const bridge = makeS3LearningPlanBridge(dependencies({
      transport: { async contextualize(request) {
        const result = successfulResult(request);
        const provenance = result.modules[0]!.blocks[0]!.provenance;
        assert.equal(provenance.kind, 'source');
        provenance.references[0]!.blockIds = ['invented-block'];
        return result;
      } },
    }));
    await bridgeFailure(bridge.generate({ sourceIds: ['source-alpha', 'source-beta'], targetLevel: 'intermediate' }), 'S3_INVALID_RESPONSE');
  });

  await t.test('cross-source citation', async () => {
    const bridge = makeS3LearningPlanBridge(dependencies({
      transport: { async contextualize(request) {
        const result = successfulResult(request);
        const provenance = result.modules[0]!.blocks[0]!.provenance;
        assert.equal(provenance.kind, 'source');
        provenance.references = [{ sourceId: 'source-beta', blockIds: ['alpha-1'] }];
        result.warnings = [{ code: 'SOURCE_UNUSED', sourceId: 'source-alpha', message: 'Synthetic accounting.' }];
        return result;
      } },
    }));
    await bridgeFailure(bridge.generate({ sourceIds: ['source-alpha', 'source-beta'], targetLevel: 'intermediate' }), 'S3_INVALID_RESPONSE');
  });

  await t.test('target mismatch', async () => {
    const bridge = makeS3LearningPlanBridge(dependencies({
      transport: { async contextualize(request) {
        const result = successfulResult(request);
        result.targetLevel = 'expert';
        return result;
      } },
    }));
    await bridgeFailure(bridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'S3_INVALID_RESPONSE');
  });
});

test('rejects stale mock references and a source version changed while S3 runs', async () => {
  const unavailableBridge = makeS3LearningPlanBridge(dependencies({
    async loadSource() { return null; },
  }));
  await bridgeFailure(unavailableBridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'SOURCE_UNAVAILABLE');

  const staleArtifactBridge = makeS3LearningPlanBridge(dependencies({
    async loadMockSemantic(sourceId, preparedVersion) {
      return {
        validated: true,
        executionMode: 'mock',
        sourceId,
        preparedVersion,
        summary: { text: 'Stale synthetic summary.', sourceBlockIds: ['other-source-block'] },
      };
    },
  }));
  await bridgeFailure(staleArtifactBridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'INVALID_MOCK_ARTIFACT');

  let reads = 0;
  const changedBridge = makeS3LearningPlanBridge(dependencies({
    async loadSource() {
      reads += 1;
      return reads === 1 ? structuredClone(alpha) : { ...structuredClone(alpha), preparedVersion: 'c'.repeat(64) };
    },
  }));
  await bridgeFailure(changedBridge.generate({ sourceIds: ['source-alpha'], targetLevel: 'beginner' }), 'SOURCE_CHANGED');
});

test('loopback transport has no default port and posts mock v1 JSON with redirects disabled', async () => {
  assert.throws(() => makeLoopbackS3LearningPlanTransport({ port: 0 }), /configured loopback/);
  let observedUrl = '';
  let observedInit: RequestInit | undefined;
  const transport = makeLoopbackS3LearningPlanTransport({
    port: 4399,
    fetch: async (input, init) => {
      observedUrl = String(input);
      observedInit = init;
      return new Response(JSON.stringify(successfulResult(JSON.parse(String(init?.body)) as LearningPlanRequestV1)), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-knowledge-s3-mode': 'mock' },
      });
    },
  });
  const request: LearningPlanRequestV1 = {
    contractVersion: '1', task: 'learning_plan', targetLevel: 'beginner',
    sources: [{ sourceId: 'source-alpha', blocks: [{ blockId: 'alpha-1', text: 'Synthetic text.' }] }],
  };
  await transport.contextualize(request, new AbortController().signal);
  for (const wrongMode of [undefined, 'llm']) {
    const headers = new Headers({'content-type':'application/json'});
    if (wrongMode) headers.set('x-knowledge-s3-mode', wrongMode);
    const wrong = makeLoopbackS3LearningPlanTransport({
      port:4399, fetch:async()=>new Response(JSON.stringify(successfulResult(request)),{status:200,headers}),
    });
    await assert.rejects(wrong.contextualize(request,new AbortController().signal), /identify its result as S3 mock/);
  }
  assert.equal(observedUrl, 'http://127.0.0.1:4399/learning/contextualize');
  assert.equal(observedInit?.method, 'POST');
  assert.equal(observedInit?.redirect, 'error');
  assert.equal((observedInit?.headers as Record<string, string>)['x-execution-mode'], 'mock');
});


test('an authorized model transport rejects a successful mock response without fallback', async () => {
  let calls=0;
  const transport=makeAuthorizedLoopbackS3ModelTransport({port:4333,fetch:async(url,init)=>{
    calls++;
    assert.equal(url,'http://127.0.0.1:4333/learning/contextualize');
    assert.equal(init?.redirect,'error');
    const headers=new Headers(init?.headers);
    assert.equal(headers.get('x-knowledge-s3-mode'),'model');
    assert.equal(headers.get('x-knowledge-s3-authorize-source-text'),'true');
    const request=JSON.parse(String(init?.body)) as LearningPlanRequestV1;
    assert.equal(request.sources[0]?.semanticAnalysis,undefined);
    return new Response(JSON.stringify(successfulResult(request)),{headers:{'x-knowledge-s3-mode':'mock'}});
  }});
  const bridge=makeS3ModelLearningPlanBridge({...dependencies(),transport});
  await bridgeFailure(bridge.generate({sourceIds:['source-alpha'],targetLevel:'beginner'}),'S3_INVALID_RESPONSE');
  assert.equal(calls,1);
});


test('an authorized model transport still validates a 200 response against the submitted provenance', async () => {
  const transport=makeAuthorizedLoopbackS3ModelTransport({port:4333,fetch:async(_url,init)=>{
    const request=JSON.parse(String(init?.body)) as LearningPlanRequestV1;
    const result=successfulResult(request);
    const provenance=result.modules[0]!.blocks[0]!.provenance;
    assert.equal(provenance.kind,'source');
    if(provenance.kind==='source')provenance.references[0]!.blockIds=['not-submitted'];
    return new Response(JSON.stringify(result),{headers:{'x-knowledge-s3-mode':'model'}});
  }});
  const bridge=makeS3ModelLearningPlanBridge({...dependencies(),transport});
  await bridgeFailure(bridge.generate({sourceIds:['source-alpha'],targetLevel:'beginner'}),'S3_INVALID_RESPONSE');
});

test('model mode reports an S3 model deadline as a timeout and a rejected model result as invalid, not as unavailable', async () => {
  for (const [status, s3Code, code] of [[504, 'MODEL_GENERATION_TIMEOUT', 'S3_TIMEOUT'], [500, 'INVALID_GENERATOR_RESULT', 'S3_INVALID_RESPONSE'],
    [500, 'GENERATION_FAILED', 'S3_UNAVAILABLE'], [500, 'INTERNAL_ERROR', 'S3_UNAVAILABLE'], [503, 'MODEL_GENERATION_CANCELLED', 'S3_UNAVAILABLE']] as const) {
    const transport=makeAuthorizedLoopbackS3ModelTransport({port:4333,fetch:async()=>
      new Response(JSON.stringify({error:{code:s3Code,message:'x'}}),{status,headers:{'x-knowledge-s3-mode':'model'}})});
    const bridge=makeS3ModelLearningPlanBridge({...dependencies(),transport});
    await bridgeFailure(bridge.generate({sourceIds:['source-alpha'],targetLevel:'beginner'}),code);
  }
});

test('a model plan request is aborted when the client stops waiting', async () => {
  let aborted=false,started!:()=>void;
  const fetching=new Promise<void>(resolve=>{started=resolve;});
  const transport=makeAuthorizedLoopbackS3ModelTransport({port:4333,fetch:(_url,init)=>new Promise((_resolve,reject)=>{
    init?.signal?.addEventListener('abort',()=>{aborted=true;reject(init.signal!.reason);},{once:true});
    started();
  })});
  const bridge=makeS3ModelLearningPlanBridge({...dependencies(),transport});
  const client=new AbortController();
  const pending=bridge.generate({sourceIds:['source-alpha'],targetLevel:'beginner'},client.signal);
  await fetching;
  client.abort();
  await bridgeFailure(pending,'S3_UNAVAILABLE');
  assert.equal(aborted,true);
});
