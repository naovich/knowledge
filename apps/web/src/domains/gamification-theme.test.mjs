import assert from 'node:assert/strict';
import test from 'node:test';
import {badgeName,gradeFor,themeIds,themeOf,themes} from './gamification-theme.ts';

test('un thème inconnu ou absent retombe sur le thème classique',()=>{
  assert.equal(themeOf(undefined),'classic');
  assert.equal(themeOf('pirates'),'classic');
  assert.equal(themeOf('space'),'space');
  assert.deepEqual(themeIds,['classic','adventure','space','garden']);
});

test('les grades suivent le niveau dans le vocabulaire du thème actif',()=>{
  assert.deepEqual(gradeFor('classic',1),{name:'Débutant',index:0,next:{name:'Apprenti',level:4}});
  assert.equal(gradeFor('classic',3).name,'Débutant');
  assert.deepEqual(gradeFor('space',4),{name:'Pilote',index:1,next:{name:'Navigateur',level:7}});
  assert.equal(gradeFor('space',6).name,'Pilote');
  assert.equal(gradeFor('garden',16).name,'Forêt');
  assert.equal(gradeFor('garden',16).next,null);
  assert.equal(gradeFor('garden',15).name,'Arbre');
  assert.equal(gradeFor('adventure',99).name,'Légende');
  assert.equal(gradeFor('adventure',0).name,'Écuyer');
});

test('chaque thème renomme tous les badges et garde les mêmes règles',()=>{
  const ids=['first-step','diligent','sharp','reader','master','boss-slayer','boss-hunter','regular'];
  for(const theme of themeIds){
    assert.equal(themes[theme].grades.length,6);
    if(theme==='classic'){assert.equal(badgeName(theme,'sharp','Tir précis'),'Tir précis');continue;}
    assert.deepEqual(Object.keys(themes[theme].badgeNames).toSorted(),ids.toSorted(),theme);
  }
  assert.equal(badgeName('space','boss-slayer','Tueur de boss'),'Briseur d’astéroïde');
});
