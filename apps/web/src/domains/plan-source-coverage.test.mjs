import assert from 'node:assert/strict';
import test from 'node:test';
import {describePlanSourceCoverage} from './plan-source-coverage.ts';

test('model plan coverage counts distinct displayed parts with real citations, not suggested notions',()=>{
  const plan={
    sourceIds:['a','b','c'],unusableSources:[{sourceId:'c'}],
    modules:[
      {items:[{id:'one',provenance:'source',refs:[{sourceId:'a'},{sourceId:'a'}],suggestedNotions:[{refs:[{sourceId:'b'}]}]},
        {id:'two',provenance:'generated',refs:[]}]},
      {items:[{id:'three',provenance:'source',refs:[{sourceId:'a'}]}]},
    ],
  };
  assert.deepEqual(describePlanSourceCoverage([
    {id:'b',name:'B'},{id:'a',name:'A'},{id:'c',name:'C'},{id:'d',name:'D'},
  ],plan),[
    {id:'b',name:'B',status:'not_cited'},
    {id:'a',name:'A',status:'cited',citation:{first:'0-0',count:2}},
    {id:'c',name:'C',status:'unusable'},
    {id:'d',name:'D',status:'unusable'},
  ]);
});
