import test from 'node:test';
import assert from 'node:assert/strict';
import {paletteFor,seedOf,skyLayout,starPath} from './sky-model.ts';

test('E16-US00: a course keeps the same sky on every visit',()=>{
  assert.equal(seedOf('cours-a'),seedOf('cours-a'));
  assert.deepEqual(skyLayout('cours-a',5),skyLayout('cours-a',5));
  assert.deepEqual(paletteFor('cours-a'),paletteFor('cours-a'));
  assert.notDeepEqual(skyLayout('cours-a',5).points,skyLayout('cours-b',5).points);
});
test('E16-US00: one star per notion, bounded, inside the picture',()=>{
  const sky=skyLayout('x',7,800,400);
  assert.equal(sky.points.length,7);
  for(const p of sky.points){assert.ok(p.x>=0&&p.x<=800);assert.ok(p.y>=0&&p.y<=400);}
  assert.equal(skyLayout('x',500).points.length,40);
  assert.equal(skyLayout('x',0).points.length,0);
  assert.equal(skyLayout('x',1).points.length,1);
  assert.match(starPath(10,10,5),/^M.*z$/);
});
