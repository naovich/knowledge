import assert from 'node:assert/strict';
import test from 'node:test';

import { checkWrittenChapter, readChapterWritingInput, type ChapterWritingInput } from '../src/chapter-writing.ts';
import { makeModelChapterWriting } from '../src/revision-quiz-model.ts';

const input: ChapterWritingInput = { course: 'Solfège', chapter: 'Lire les notes', objective: '', level: 'beginner', otherChapters: [], sections: [] };
const notion = (name: string) => ({ name, definition: 'Une définition.', explanation: 'Une explication.', example: 'Un exemple.', caution: '' });

test('the written chapter follows the given sections and notions', () => {
  assert(readChapterWritingInput(input));
  assert.equal(readChapterWritingInput({ ...input, level: 'guru' }), null);
  assert.equal(checkWrittenChapter([{ name: 'A', notions: [notion('x')] }], input), null, 'one notion is not enough for a new section');
  assert.equal(checkWrittenChapter([{ name: 'A', notions: [notion('x'), notion('X')] }], input), null, 'duplicate names');
  assert(checkWrittenChapter([{ name: 'A', notions: [notion('x'), notion('y')] }], input));
  const known = { ...input, sections: [{ name: 'Clés', excerpt: '', notions: [{ name: 'Clé de sol', definition: '' }] }] };
  assert.equal(checkWrittenChapter([{ name: 'Clés', notions: [notion('a'), notion('b')] }], known), null);
  const written = checkWrittenChapter([{ name: 'Autre', notions: [notion('La clé')] }], known);
  assert.equal(written![0]!.name, 'Clés');
  assert.equal(written![0]!.notions[0]!.name, 'Clé de sol');
});

test('the model reply is cleaned of Markdown and a broken rule gets one more attempt', async () => {
  const replies = [{ sections: [] }, { sections: [{ name: ' Les  bases ', notions: [{ ...notion('x'), explanation: '**Une** idée.\n\n\n\nSuite.',
    example: '```python\n# Somme\ndef f(x):\n    return x\n```' }, notion('y')] }] }];
  const model = makeModelChapterWriting({} as never, (async () => ({ text: JSON.stringify(replies.shift()), finishReason: 'stop' })) as never, () => {});
  const sections = await model(input, new AbortController().signal);
  assert.equal(sections[0]!.name, 'Les bases');
  assert.equal(sections[0]!.notions[0]!.explanation, 'Une idée.\n\nSuite.');
  assert.equal(sections[0]!.notions[0]!.example, '# Somme\ndef f(x):\n    return x');
});
