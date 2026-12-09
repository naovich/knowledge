import assert from 'node:assert/strict';
import test from 'node:test';
import {describePlanTagSuggestions} from '../src/s3-plan-tag-preview.ts';
import type {Tag,TagScope} from '../src/tags.ts';

const suggested={notionId:'proposed-1',label:'Pression',context:'Mesure dans un fluide.'};
const tag=(id:string,scope:TagScope,description:string,label='PRESSION'):Tag=>({
  id,scope,description,label,color:null,revision:1,createdAt:'2026-12-09',updatedAt:'2026-12-09',
});
const here={kind:'course',domainId:'d',courseId:'c'} as const;

test('shows only visible text matches, prioritizing the exact context without deciding for the user',()=>{
  const rows=[
    tag('hidden-course',{...here,courseId:'different'},suggested.context),
    tag('hidden-domain',{kind:'domain',domainId:'other'},suggested.context),
    tag('homonym',{kind:'global'},'Pression exercée par un groupe.'),
    tag('same',here,'MESURE  DANS UN FLUIDE.'),
    tag('unrelated',here,suggested.context,'Hydrostatique'),
  ];
  const [preview]=describePlanTagSuggestions([suggested],rows,'d','c');
  assert.equal(preview?.match,'exact-context');
  assert.equal(preview.count,2);
  assert.deepEqual(preview.candidates.map(item=>[item.scope,item.exactContext]),[['course',true],['global',false]]);
  assert(preview.candidates.every(item=>!Object.hasOwn(item,'id')));
});
test('keeps homonyms distinct and caps suggested comparisons',()=>{
  const [preview]=describePlanTagSuggestions([suggested],Array.from({length:7},(_,i)=>
    tag(String(i),here,'Contexte différencié '+i)), 'd','c');
  assert.equal(preview?.match,'compare');
  assert.equal(preview.count,7);
  assert.equal(preview.candidates.length,5);
  const same=[tag('one',here,suggested.context),tag('two',{kind:'global'},suggested.context)];
  assert.equal(describePlanTagSuggestions([suggested],same,'d','c')[0]?.match,'compare');
  assert.equal(describePlanTagSuggestions([suggested],[],'d','c')[0]?.match,'none');
});
