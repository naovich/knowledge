import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { buildS3Service, listenOnLoopback } from '../../s3/src/server.ts';
import { makeLoopbackS3FlashcardTransport } from '../src/s3-revision-flashcard-transport.ts';

const cards = [{ notionId: randomUUID(), notionName: 'Réfraction', support: 'La lumière change de direction en passant d’un milieu à un autre.' }];

test('the flashcard transport accepts checked model cards and refuses a revealing question', async t => {
  let question = 'Que fait la lumière quand elle change de milieu ?';
  const app = buildS3Service({ flashcardModel: async input => input.map(card => ({ notionId: card.notionId, question, answer: 'Elle change de direction.' })) });
  t.after(() => app.close());
  const port = Number(new URL(await listenOnLoopback(app, 0)).port);
  const transport = makeLoopbackS3FlashcardTransport({ port, deadlineMs: 5_000 });
  assert.equal((await transport(cards))[0]!.question, question);
  question = 'Est-ce que la lumière change de direction en passant d’un milieu à un autre ?';
  await assert.rejects(transport(cards), { code: 'INVALID_RESPONSE' });
});
