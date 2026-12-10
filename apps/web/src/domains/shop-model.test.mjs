import assert from 'node:assert/strict';
import test from 'node:test';
import {itemName,purchaseBlock,shopItems,toggleEquipped} from './shop-model.ts';

test('un objet s’achète une fois, avec assez de pièces, et la raison du refus est dite',()=>{
  assert.equal(purchaseBlock({balance:30},{price:20,owned:false}),null);
  assert.equal(purchaseBlock({balance:19},{price:20,owned:false}),'Il te manque 1 pièce');
  assert.equal(purchaseBlock({balance:-5},{price:20,owned:false}),'Il te manque 25 pièces');
  assert.equal(purchaseBlock({balance:99},{price:20,owned:true}),'Déjà acheté');
});

test('les décorations placées respectent la limite et se retirent',()=>{
  assert.deepEqual(toggleEquipped([],'plant',3),['plant']);
  assert.deepEqual(toggleEquipped(['plant','lamp'],'plant',3),['lamp']);
  assert.equal(toggleEquipped(['plant','lamp','frame'],'banner',3),null);
  assert.equal(Object.keys(shopItems).length,6);
  assert.equal(itemName('inconnu'),'Objet inconnu');
});
