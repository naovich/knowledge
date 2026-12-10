import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {badgeName,gradeFor,gradeStart,themeIds,themeOf,themes} from './gamification-theme.ts';
import {badges} from './gamification-model.ts';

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

test('E14-US09 : chaque fiche d’épique thème reprend exactement les mots du code, à leur place',()=>{
  const files={classic:'classique',adventure:'aventure',space:'espace',garden:'jardin'};
  const list=badges({exercise:0,success:0,read:0,mastered:0,boss:0},{current:0,best:0,activeToday:false,keepBy:null,lastActive:null});
  for(const theme of themeIds){
    assert.ok(files[theme],'ajoute la fiche du thème « '+theme+' » dans PO/epics/e14-gamification-personnalisation/themes et dans ce test');
    const doc=readFileSync(new URL('../../../../PO/epics/e14-gamification-personnalisation/themes/'+files[theme]+'.md',import.meta.url),'utf8');
    const words=themes[theme];
    const lines=[
      '# Épique thème — '+words.name,'- Phrase affichée sous les points : « '+words.story+' »',
      ...words.grades.map((grade,index)=>'| '+(index+1)+' | '+grade+' | '+gradeStart(index,words.gradeEvery)+' |'),
      ...list.map(badge=>'| '+badge.rule+' | '+badgeName(theme,badge.id,badge.name)+' |'),
      '- Titre des quêtes : « '+words.quests+' »','- Titre des badges : « '+words.badges+' »',
      '- Titre de la carte de progression : « '+words.map+' »','- Lien depuis Mon espace : « '+words.openMap+' »',
      '- Chapitre validé (80 % des notions maîtrisées et moyenne de 80) : « '+words.validated+' »',
      '- Nom du boss de chapitre : « '+words.boss+' »','- Victoire : « '+words.bossWon+' »','- Échec : « '+words.bossResists+' »',
      '- Drapeau sur la carte : « '+words.bossFlag+' »','- Liste dans Mon espace : « '+words.bossesBeaten+' »',
    ];
    const docLines=new Set(doc.split('\n'));
    for(const line of lines)assert.ok(docLines.has(line),theme+' : ligne attendue absente de la fiche : '+line);
  }
});
