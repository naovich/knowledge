import assert from 'node:assert/strict';
import test from 'node:test';
import { changedElementFields,editableNameError,getEditableElement,preserveNewerNodeEdits,rebaseElementFields,saveEditableElement } from './element-edit-model.ts';

test('un nom invalide ne remplace jamais le nom valide, champs spécifiques au type',()=>{
  const base={name:'Nombres',description:'Détails',goal:'Objectif',level:'beginner'};
  assert.match(editableNameError(' \n '),/nom/);
  const draft={name:'   ',description:' ',goal:'Nouveau',level:'advanced'};
  assert.deepEqual(changedElementFields('course',base,draft),{description:'',goal:'Nouveau',level:'advanced'});
  assert.deepEqual(changedElementFields('section',base,draft),{description:''});
  assert.deepEqual(rebaseElementFields('chapter',base,{...base,name:'Corrigé'},
    {...base,description:'Externe'}),{...base,name:'Corrigé',description:'Externe'});
});

test('la révision du contenu le plus récent est conservée pendant une réorganisation',()=>{
  const n={id:'n',parentId:'p1',kind:'module',name:'Récent',description:'',goal:'',position:1,revision:2};
  assert.deepEqual(preserveNewerNodeEdits([n],[{...n,parentId:'p2',position:0,revision:1,name:'Ancien'}]),[{...n,parentId:'p2',position:0}]);
});

test('l’édition vise la bonne ressource et transmet une révision attendue',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push([path,options.method,options.body?JSON.parse(options.body):null]);
    return Response.json(path.includes('structure')?{node:{name:'Nœud'}}:{course:{name:'Cours'}});
  });
  const scope={domainId:'d',courseId:'c'},signal=new AbortController().signal;
  assert.equal((await getEditableElement(scope,signal)).name,'Cours');
  assert.equal((await saveEditableElement({...scope,nodeId:'n'},{description:'Mise à jour'},2,signal)).name,'Nœud');
  assert.deepEqual(calls,[
    ['/api/domains/d/courses/c','GET',null],
    ['/api/domains/d/courses/c/structure/n','PATCH',{description:'Mise à jour',expectedRevision:2}],
  ]);
});
