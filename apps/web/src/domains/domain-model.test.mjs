import assert from 'node:assert/strict';
import test from 'node:test';
import { changedFields, createDomain, domainNameError, normalizedName, rebaseFields, saveDomain } from './domain-model.ts';

test('normalise les doublons en NFC sans fusionner les espaces internes',()=>{
  assert.equal(normalizedName('  E\u0301conomie  '),normalizedName('économie'));
  assert.notEqual(normalizedName('Sciences  de la vie'),normalizedName('Sciences de la vie'));
  assert.match(domainNameError(' \t '),/nom/);
  assert.match(domainNameError('a'.repeat(161)),/160/);
  assert.equal(domainNameError(' Histoire '),'');
});

test('la reprise de conflit n’écrase que les champs modifiés localement',()=>{
  const base={name:'Mathématiques',description:'Premier périmètre',goal:'Réviser'};
  const mine={...base,description:'  '};
  const remote={...base,goal:'Se préparer au concours'};
  assert.deepEqual(changedFields(base,mine),{description:''});
  assert.deepEqual(rebaseFields(base,mine,remote),{name:base.name,description:'',goal:remote.goal});
});

test('la création ne valide un doublon qu’explicitement et l’autosave envoie la révision',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push({path,body:JSON.parse(options.body),method:options.method});
    return Response.json({domain:{}});
  });
  const signal=new AbortController().signal;
  await createDomain({name:'  Histoire  ',description:'  Périmètre  ',goal:' '},false,signal);
  await createDomain({name:'Histoire',description:'',goal:''},true,signal);
  await saveDomain('domain/1',{description:''},7,signal);
  assert.deepEqual(calls,[
    {path:'/api/domains',method:'POST',body:{name:'Histoire',description:'Périmètre'}},
    {path:'/api/domains',method:'POST',body:{name:'Histoire',confirmDuplicate:true}},
    {path:'/api/domains/domain%2F1',method:'PATCH',body:{description:'',expectedRevision:7}},
  ]);
});
