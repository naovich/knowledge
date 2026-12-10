import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeLearningPreferences} from '../src/learning-preferences.ts';

test('local preference starts unset, supports all levels, and guards concurrent edits',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-preference-test-'));
  try{
    const prefs=await makeLearningPreferences(root);
    assert.deepEqual(await prefs.get(),{startingLevel:null,goals:[],updatedAt:null,revision:0});
    assert.deepEqual(await readdir(join(root,'learning-preferences')),[]);
    await assert.rejects(prefs.patch({startingLevel:'not-a-level',expectedRevision:0}),{code:'INVALID_PREFERENCES'});
    const saved=await prefs.patch({startingLevel:'expert',expectedRevision:0});
    assert.equal(saved.startingLevel,'expert');
    assert.equal(saved.revision,1);
    assert.equal((await stat(join(root,'learning-preferences','preferences.json'))).mode&0o777,0o600);
    const reopened=await makeLearningPreferences(root);
    assert.deepEqual(await reopened.get(),saved);
    const competing=await Promise.allSettled([prefs.patch({startingLevel:'advanced',expectedRevision:1}),
      reopened.patch({startingLevel:'intermediate',expectedRevision:1})]);
    assert.deepEqual(competing.map(item=>item.status).toSorted(),['fulfilled','rejected']);
    const latest=await reopened.get();
    assert.equal(latest.revision,2);
    assert.equal((await prefs.patch({startingLevel:null,expectedRevision:2})).startingLevel,null);
    assert.equal((await prefs.get()).revision,3);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('goals migrate from level-only preferences and preserve the other field',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-goals-test-'));
  try{
    const prefs=await makeLearningPreferences(root);
    const path=join(root,'learning-preferences','preferences.json');
    await writeFile(path,JSON.stringify({startingLevel:'advanced',revision:4,updatedAt:'2026-03-01T12:00:00.000Z'}),{mode:0o600});
    assert.deepEqual((await prefs.get()).goals,[]);
    await assert.rejects(prefs.patch({goals:['exam','exam'],expectedRevision:4}),{code:'INVALID_PREFERENCES'});
    await assert.rejects(prefs.patch({goals:['unknown'],expectedRevision:4}),{code:'INVALID_PREFERENCES'});
    const chosen=await prefs.patch({goals:['maintenance','exam'],expectedRevision:4});
    assert.deepEqual(chosen.goals,['exam','maintenance']);
    assert.equal(chosen.startingLevel,'advanced');
    assert.equal(chosen.revision,5);
    assert.deepEqual(await prefs.patch({goals:['maintenance','exam'],expectedRevision:5}),chosen);
    const changedLevel=await prefs.patch({startingLevel:'intermediate',expectedRevision:5});
    assert.deepEqual(changedLevel.goals,['exam','maintenance']);
    const reopened=await makeLearningPreferences(root);
    assert.deepEqual(await reopened.get(),changedLevel);
    assert.deepEqual((await prefs.patch({goals:[],expectedRevision:6})).goals,[]);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('study settings are optional, merged, clearable and protected from stale writes',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-study-preferences-test-'));
  try{
    const prefs=await makeLearningPreferences(root);
    const old=await prefs.patch({startingLevel:'advanced',goals:['exam'],expectedRevision:0});
    assert.equal(old.study,undefined);
    for(const study of [{},{pace:45},{language:'uk'},{format:'anything'},{detail:['detailed']},{other:'value'},null])
      await assert.rejects(prefs.patch({study,expectedRevision:1}),{code:'INVALID_PREFERENCES'});
    const saved=await prefs.patch({study:{format:'flashcard',pace:'short',language:'en',detail:'detailed',feedback:'end'},expectedRevision:1});
    assert.deepEqual(saved.study,{format:'flashcard',pace:'short',language:'en',detail:'detailed',feedback:'end'});
    assert.equal(saved.startingLevel,'advanced');assert.deepEqual(saved.goals,['exam']);
    const reopened=await makeLearningPreferences(root);
    assert.deepEqual(await reopened.get(),saved);
    assert.deepEqual(await prefs.patch({study:{pace:'short'},expectedRevision:2}),saved);
    const onlyPace=await prefs.patch({study:{pace:'extended'},expectedRevision:2});
    assert.equal(onlyPace.study?.format,'flashcard');assert.equal(onlyPace.study?.pace,'extended');
    await assert.rejects(reopened.patch({study:{language:null},expectedRevision:2}),{code:'PREFERENCES_CHANGED'});
    const cleared=await reopened.patch({study:{format:null,pace:null,language:null,detail:null,feedback:null},expectedRevision:3});
    assert.equal(cleared.study,undefined);assert.deepEqual(cleared.goals,['exam']);
    assert.deepEqual(await prefs.get(),cleared);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('E14-US07: the gamification theme is optional, validated, kept with the other choices and clearable',async()=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-theme-preferences-test-'));
  try{
    const prefs=await makeLearningPreferences(root);
    assert.equal((await prefs.get()).theme,undefined);
    for(const theme of ['pirates',3,['space'],{}])
      await assert.rejects(prefs.patch({theme,expectedRevision:0}),{code:'INVALID_PREFERENCES'});
    const chosen=await prefs.patch({theme:'space',goals:['exam'],expectedRevision:0});
    assert.equal(chosen.theme,'space');
    assert.deepEqual(chosen.goals,['exam']);
    assert.deepEqual(await prefs.patch({theme:'space',expectedRevision:1}),chosen);
    const level=await prefs.patch({startingLevel:'advanced',expectedRevision:1});
    assert.equal(level.theme,'space');
    assert.deepEqual(await (await makeLearningPreferences(root)).get(),level);
    await assert.rejects(prefs.patch({theme:'garden',expectedRevision:1}),{code:'PREFERENCES_CHANGED'});
    const classic=await prefs.patch({theme:'classic',expectedRevision:2});
    assert.equal(classic.theme,undefined);
    assert.equal(classic.revision,3);
    assert.equal((await prefs.patch({theme:'garden',expectedRevision:3})).theme,'garden');
    assert.equal((await prefs.patch({theme:null,expectedRevision:4})).theme,undefined);
  }finally{await rm(root,{recursive:true,force:true});}
});
