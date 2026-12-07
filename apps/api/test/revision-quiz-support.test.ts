import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildRevisionQuizRequestV1,
  RevisionQuizSupportError,
  type RevisionQuizCitation,
} from '../src/revision-quiz-support.ts';
import type { SourceStore } from '../src/storage.ts';

const versionA = 'a'.repeat(64);
const versionB = 'b'.repeat(64);
const notion = { id: 'notion-alpha', name: 'Alpha', title: 'Règle alpha' };

function snapshot(
  sourceId: string,
  preparedVersion: string,
  blocks: Array<{ blockId: string; text: string }>,
  status: 'ready' | 'partial' = 'ready',
) {
  return {
    source: {
      id: sourceId, filename: `${sourceId}.txt`, context: '', status,
      createdAt: '2026-01-01T00:00:00.000Z', kind: 'text' as const,
    },
    prepared: { blocks },
    preparedVersion,
  };
}

function reader(values: Map<string, ReturnType<typeof snapshot>>) {
  const reads: string[] = [];
  const store = {
    async preparedSnapshot(sourceId: string) {
      reads.push(sourceId);
      const value = values.get(sourceId);
      if (!value) throw new Error('synthetic missing source');
      return structuredClone(value);
    },
  } as Pick<SourceStore, 'preparedSnapshot'>;
  return { store, reads };
}

async function rejects(
  operation: Promise<unknown>,
  code: RevisionQuizSupportError['code'],
  identifiers: { sourceId?: string; blockId?: string } = {},
) {
  await assert.rejects(operation, (error: unknown) => {
    assert(error instanceof RevisionQuizSupportError);
    assert.equal(error.code, code);
    assert.equal(error.sourceId, identifiers.sourceId);
    assert.equal(error.blockId, identifiers.blockId);
    return true;
  });
}

test('rebuilds support from cited server blocks and scopes identical block IDs by source', async () => {
  const alpha = snapshot('source-alpha', versionA, [
    { blockId: 'shared', text: 'Synthetic alpha premise.' },
    { blockId: 'uncited', text: 'This server block must not be forwarded.' },
  ]);
  const beta = snapshot('source-beta', versionB, [{ blockId: 'shared', text: 'Synthetic beta contrast.' }]);
  const { store, reads } = reader(new Map([['source-alpha', alpha], ['source-beta', beta]]));
  const citations: RevisionQuizCitation[] = [
    { sourceId: 'source-alpha', blockId: 'shared', preparedVersion: versionA },
    { sourceId: 'source-beta', blockId: 'shared', preparedVersion: versionB },
  ];

  assert.deepEqual(await buildRevisionQuizRequestV1(notion, citations, store), {
    contractVersion: '1.0',
    task: 'revision_quiz_single_choice',
    target: { notionId: 'notion-alpha', label: 'Règle alpha' },
    support: [
      { sourceId: 'source-alpha', blocks: [{ blockId: 'shared', text: 'Synthetic alpha premise.' }] },
      { sourceId: 'source-beta', blocks: [{ blockId: 'shared', text: 'Synthetic beta contrast.' }] },
    ],
  });
  assert.deepEqual(reads, ['source-alpha', 'source-beta', 'source-alpha', 'source-beta']);
});

test('refuses empty, duplicate, missing and cross-source citations with stable errors', async () => {
  const alpha = snapshot('source-alpha', versionA, [{ blockId: 'alpha-only', text: 'Synthetic alpha.' }]);
  const beta = snapshot('source-beta', versionB, [{ blockId: 'beta-only', text: 'Synthetic beta.' }]);
  const { store } = reader(new Map([['source-alpha', alpha], ['source-beta', beta]]));

  await rejects(buildRevisionQuizRequestV1(notion, [], store), 'EMPTY_SUPPORT');
  const duplicate = { sourceId: 'source-alpha', blockId: 'alpha-only', preparedVersion: versionA };
  await rejects(buildRevisionQuizRequestV1(notion, [duplicate, duplicate], store), 'AMBIGUOUS_CITATION', {
    sourceId: 'source-alpha', blockId: 'alpha-only',
  });
  await rejects(buildRevisionQuizRequestV1(notion, [
    { sourceId: 'source-alpha', blockId: 'missing', preparedVersion: versionA },
  ], store), 'CITATION_NOT_FOUND', { sourceId: 'source-alpha', blockId: 'missing' });
  await rejects(buildRevisionQuizRequestV1(notion, [
    { sourceId: 'source-beta', blockId: 'alpha-only', preparedVersion: versionB },
  ], store), 'CITATION_NOT_FOUND', { sourceId: 'source-beta', blockId: 'alpha-only' });
});

test('requires ready, non-empty and contract-bounded authoritative support', async () => {
  const citation = [{ sourceId: 'source-alpha', blockId: 'block-1', preparedVersion: versionA }];

  await rejects(buildRevisionQuizRequestV1(notion, citation,
    reader(new Map([['source-alpha', snapshot('source-alpha', versionA, [{ blockId: 'block-1', text: 'Synthetic.' }], 'partial')]])).store),
  'SOURCE_NOT_READY', { sourceId: 'source-alpha' });
  await rejects(buildRevisionQuizRequestV1(notion, citation,
    reader(new Map([['source-alpha', snapshot('source-alpha', versionA, [{ blockId: 'block-1', text: '   ' }])]])).store),
  'EMPTY_SUPPORT', { sourceId: 'source-alpha', blockId: 'block-1' });
  await rejects(buildRevisionQuizRequestV1(notion, citation,
    reader(new Map([['source-alpha', snapshot('source-alpha', versionA, [{ blockId: 'block-1', text: 'x'.repeat(8_001) }])]])).store),
  'SUPPORT_BOUNDS', { sourceId: 'source-alpha', blockId: 'block-1' });
});

test('detects stale attachments, unavailable sources and a preparation changing during assembly', async () => {
  const citation = [{ sourceId: 'source-alpha', blockId: 'block-1', preparedVersion: versionA }];
  const stable = snapshot('source-alpha', versionA, [{ blockId: 'block-1', text: 'Synthetic.' }]);

  await rejects(buildRevisionQuizRequestV1(notion, citation, reader(new Map()).store),
    'SOURCE_UNAVAILABLE', { sourceId: 'source-alpha' });
  await rejects(buildRevisionQuizRequestV1(notion, citation,
    reader(new Map([['source-alpha', snapshot('source-alpha', versionB, stable.prepared.blocks!)]])).store),
  'SOURCE_CHANGED', { sourceId: 'source-alpha' });

  let count = 0;
  const changing = {
    async preparedSnapshot() {
      count += 1;
      return structuredClone(count === 1 ? stable : { ...stable, preparedVersion: versionB });
    },
  } as Pick<SourceStore, 'preparedSnapshot'>;
  await rejects(buildRevisionQuizRequestV1(notion, citation, changing),
    'SOURCE_CHANGED', { sourceId: 'source-alpha' });
});

test('rejects ambiguous stored block IDs instead of choosing one', async () => {
  const { store } = reader(new Map([['source-alpha', snapshot('source-alpha', versionA, [
    { blockId: 'same', text: 'First synthetic value.' },
    { blockId: 'same', text: 'Second synthetic value.' },
  ])]]));
  await rejects(buildRevisionQuizRequestV1(notion, [
    { sourceId: 'source-alpha', blockId: 'same', preparedVersion: versionA },
  ], store), 'INVALID_SOURCE_SNAPSHOT', { sourceId: 'source-alpha', blockId: 'same' });
});
