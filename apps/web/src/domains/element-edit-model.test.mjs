import assert from 'node:assert/strict';
import test from 'node:test';
import { changedElementFields,editableNameError,getEditableElement,readElementDraft,preserveNewerNodeEdits,rebaseElementFields,saveEditableElement,storeElementDraft } from './element-edit-model.ts';

function storage(){
  const values=new Map();
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key),values};
}
function useSessionStorage(t,value){
  const previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value});
  t.after(()=>previous?Object.defineProperty(globalThis,'sessionStorage',previous):Reflect.deleteProperty(globalThis,'sessionStorage'));
}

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

test('un brouillon reste isolé par cours et sa récupération ne déclenche aucun réseau',t=>{
  const session=storage();
  useSessionStorage(t,session);
  const scope={domainId:'domaine',courseId:'cours-a',nodeId:'module'},other={domainId:'domaine',courseId:'cours-b',nodeId:'module'};
  const element={id:'module',parentId:'cours-a',kind:'module',name:'Base',description:'',goal:'',position:0,revision:2};
  const draft={name:'Base',description:'Saisie locale',goal:''};
  assert.equal(storeElementDraft(scope,{baseline:element,draft,lastName:'Base'}),true);
  assert.equal(readElementDraft(other,element),null);
  assert.deepEqual(readElementDraft(scope,element),{baseline:element,draft,lastName:'Base'});
  assert.equal(session.values.size,1);
  storeElementDraft(scope,{baseline:element,draft:{name:'Base',description:'',goal:''},lastName:'Base'});
  assert.equal(session.values.size,0);
});

test('un brouillon ancien est rendu en conflit sur la révision courante et les données corrompues sont ignorées',t=>{
  const session=storage();
  useSessionStorage(t,session);
  const scope={domainId:'d',courseId:'c'};
  const base={id:'c',domainId:'d',name:'Cours',description:'Avant',goal:'',level:'beginner',revision:2,createdAt:'date',updatedAt:'date'};
  storeElementDraft(scope,{baseline:base,draft:{...elementFieldsForTest(base),description:'Locale'},lastName:'Cours'});
  const current={...base,description:'Serveur',revision:3};
  assert.deepEqual(readElementDraft(scope,current),{baseline:{...current,description:'Avant',revision:2},draft:{...elementFieldsForTest(base),description:'Locale'},lastName:'Cours'});
  session.values.set([...session.values.keys()][0],'{cassé');
  assert.equal(readElementDraft(scope,current),null);
});

function elementFieldsForTest(value){
  return {name:value.name,description:value.description,goal:value.goal,...('level' in value?{level:value.level}:{})};
}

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
