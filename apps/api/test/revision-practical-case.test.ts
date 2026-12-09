import { test } from 'node:test';
import assert from 'node:assert/strict';
import { practicalCasePrompt, readPracticalCaseMaterial } from '../src/revision-practical-case.ts';

const exercise = {
  context: 'Le stock affiché par une boutique ne correspond plus au stock disponible.',
  instruction: 'Propose une démarche de diagnostic et justifie ton premier contrôle.',
  criteria: ['Identifier une cause plausible', 'Décrire une vérification concrète'],
  referenceAnswer: 'Vérifier si la clé de cache correspond à l’article et la comparer à la source de vérité.',
};

test('shows an explicit practical context, instruction and criteria before the answer, not the correction', () => {
  const validated = readPracticalCaseMaterial(exercise);
  assert.ok(validated);
  assert.deepEqual(practicalCasePrompt(validated), {
    context: exercise.context, instruction: exercise.instruction, criteria: exercise.criteria,
  });
  assert.equal(validated.referenceAnswer, exercise.referenceAnswer);
});

test('rejects missing support, duplicated criteria, oversized and leaked reference material', () => {
  for (const input of [
    {...exercise,criteria:[]},
    {...exercise,criteria:['Justifier le choix',' justifier  le choix ']},
    {...exercise,context:'x'.repeat(3_001)},
    {...exercise,referenceAnswer:' '},
    {...exercise,criteria:[exercise.referenceAnswer]},
    {...exercise,instruction:'Voici la correction : '+exercise.referenceAnswer},
    {...exercise,score:10},
  ]) assert.equal(readPracticalCaseMaterial(input),null);
});
