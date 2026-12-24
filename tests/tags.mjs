/* E1-US09/E1-US10: disposable localhost Knowledge data only. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function local(input){
  const u=new URL(input);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const domainName='Programme tags '+suffix,courseName='Ornithologie';
async function json(path,want,method='GET',body){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const {domain}=await json('/api/domains',201,'POST',{name:domainName});
const courseRoot='/api/domains/'+domain.id+'/courses';
const {course}=await json(courseRoot,201,'POST',{name:courseName,level:'beginner'});
const structure=courseRoot+'/'+course.id+'/structure';
const node=async (kind,parentId,name)=>(await json(structure,201,'POST',{kind,parentId,name})).node;
const module=await node('module',course.id,'Familles');
const chapter=await node('chapter',module.id,'Espèces');
const section=await node('section',chapter.id,'Oiseaux');
const {notion}=await json(courseRoot+'/'+course.id+'/sections/'+section.id+'/notions',201,'POST',{name:'Plumes'});
const label='À revoir '+suffix;
const {tag:global}=await json('/api/tags',201,'POST',{label,scope:{kind:'global'},description:'Marqueur général'});
const {tag:scoped}=await json('/api/tags',201,'POST',{label,scope:{kind:'course',domainId:domain.id,courseId:course.id},description:'Marqueur de cours'});
const {tag:mergeSource}=await json('/api/tags',201,'POST',{label,scope:{kind:'global'},description:'Marqueur à regrouper'});

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
await session.addInitScript(()=>localStorage.setItem('knowledge.demo-tools','1'));
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(local(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/domains');
  await page.getByText('Gérer les tags',{exact:true}).click();
  const catalog=page.getByRole('list',{name:'Tags existants'});
  await expect(catalog.getByText(/Marqueur général/)).toBeVisible();
  await expect(catalog.getByText(/Marqueur de cours/)).toBeVisible();
  const catalogContainer=catalog.locator('..');
  await catalogContainer.getByRole('button',{name:'Nouveau tag'}).click();
  const creation=page.getByRole('form',{name:'Créer le tag'});
  await creation.getByRole('button',{name:'Créer le tag'}).click();
  await expect(creation.getByRole('alert')).toContainText('Renseigne un libellé');
  await creation.getByLabel('Libellé du tag').fill(label);
  const hints=creation.getByRole('complementary',{name:'Tags au libellé proche'});
  await expect(hints.getByText(/Marqueur général/)).toBeVisible();
  await expect(hints.getByText(/Marqueur de cours/)).toBeVisible();
  const existing=await (await json('/api/tags',200)).tags;
  await hints.getByRole('button',{name:/Voir ce tag.*Marqueur général/}).click();
  await expect(catalog.locator('#library-tag-'+global.id)).toBeFocused();
  assert.deepEqual((await json('/api/tags',200)).tags,existing,'Viewing a suggestion has no write effect');
  await expect(creation.getByRole('button',{name:'Créer le tag',exact:true})).toBeEnabled();

  await creation.getByLabel('Description du tag').fill('Marqueur de domaine');
  await creation.getByLabel('Couleur du tag (facultative)').fill('#4E9D76');
  await creation.getByLabel('Portée du tag').selectOption('domain');
  await creation.getByLabel('Domaine du tag').selectOption(domain.id);
  await creation.getByRole('button',{name:'Créer le tag'}).click();
  const createdItem=catalog.getByRole('listitem').filter({hasText:'Marqueur de domaine'});
  await expect(createdItem).toBeVisible();
  const domainTag=(await json('/api/tags',200)).tags.find(t=>t.label===label&&t.scope.kind==='domain');
  assert.equal(domainTag.color,'#4e9d76');
  assert.equal(domainTag.scope.domainId,domain.id);

  const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:domainName,exact:true})});
  const scopes=new URLSearchParams({domainId:domain.id,courseId:course.id});
  const binding=(kind,id,tagId)=>'/api/tag-associations/'+kind+'/'+id+(tagId?'/'+tagId:'')
    +(kind==='domain'?'':kind==='course'?'?domainId='+domain.id:'?'+scopes+(kind==='notion'?'&sectionId='+section.id:''));
  async function part(target){
    const summary=page.getByText('Tags : '+target,{exact:true});
    await summary.click();
    return summary.locator('..');
  }
  async function attach(content,tag){
    await content.getByLabel('Tag à associer').selectOption(tag.id);
    await content.getByRole('button',{name:'Associer le tag'}).click();
    await expect(content.getByRole('list',{name:'Tags associés'}).getByText(new RegExp(tag.description))).toBeVisible();
  }
  const inDomain=await part(domainName);
  await attach(inDomain,global);
  await attach(inDomain,domainTag);
  await expect(inDomain.getByRole('list',{name:'Tags associés'}).getByRole('listitem')).toHaveCount(2);
  assert.deepEqual((await json(binding('domain',domain.id),200)).tags.map(t=>t.id).sort(),[global.id,domainTag.id].sort());
  assert(!(await json(binding('domain',domain.id),200)).availableTags.some(t=>t.id===scoped.id));

  // E16-US13: a course and its outline are tagged in the course workshop.
  await card.getByRole('link',{name:'Ouvrir l’atelier du cours '+courseName,exact:true}).click();
  const workshop=page.getByRole('region',{name:courseName,exact:true});
  await workshop.getByRole('tab',{name:'Infos et tags'}).click();
  const inCourse=await part(courseName);
  await attach(inCourse,scoped);
  await workshop.getByRole('tab',{name:'Plan'}).click();
  for(const [kind,id,display] of [['module',module.id,'Module 1 : Familles'],['chapter',chapter.id,'Chapitre 1 : Espèces'],['section',section.id,'Section 1 : Oiseaux']]){
    await workshop.getByRole('button',{name:'Actions : '+display,exact:true}).click();
    const target=await part(display);
    await attach(target,global);
    assert.deepEqual((await json(binding(kind,id),200)).tags.map(t=>t.id),[global.id]);
  }
  await workshop.getByRole('button',{name:/^Section \d+ :/}).click();
  const inNotion=await part(notion.name);
  await attach(inNotion,scoped);
  await inNotion.getByRole('button',{name:'Créer et associer un tag'}).click();
  const inline=inNotion.getByRole('form',{name:'Créer puis associer'});
  await inline.getByLabel('Libellé du tag').fill('Étiquette rapide '+suffix);
  await inline.getByLabel('Description du tag').fill('Créé depuis la notion');
  await inline.getByRole('button',{name:'Créer puis associer'}).click();
  await expect(inNotion.getByRole('list',{name:'Tags associés'}).getByRole('listitem')).toHaveCount(2);
  await inNotion.getByRole('button',{name:/Retirer.*Marqueur de cours/}).click();
  await expect(inNotion.getByRole('list',{name:'Tags associés'}).getByRole('listitem')).toHaveCount(1);
  assert((await json(binding('course',course.id),200)).tags.some(t=>t.id===scoped.id),'Removing notion association must not alter course');

  await page.getByRole('navigation',{name:'Fil d’Ariane'}).getByRole('link',{name:domainName,exact:true}).click();
  await page.getByText('Gérer les tags',{exact:true}).click();
  await part(domainName);
  const filter=page.getByRole('region',{name:'Contenus par tag'});
  const selector=filter.getByLabel('Filtrer les contenus par tag');
  const results=filter.getByRole('list',{name:'Contenus du tag'});
  await selector.selectOption(global.id);
  await expect(results.getByRole('link',{name:'Familles',exact:true})).toBeVisible();
  await expect(results.getByRole('link',{name:courseName,exact:true})).toHaveCount(0);
  await selector.selectOption(scoped.id);
  await expect(results.getByRole('link',{name:courseName,exact:true})).toBeVisible();
  await expect(results.getByRole('link',{name:'Familles',exact:true})).toHaveCount(0);
  await filter.getByRole('button',{name:'Retirer le filtre'}).click();
  await expect(results).toHaveCount(0);

  await createdItem.getByRole('button',{name:/Modifier/}).click();
  const edit=page.getByRole('form',{name:'Enregistrer le tag'});
  await edit.getByLabel('Libellé du tag').fill('Renommé '+suffix);
  await edit.getByLabel('Description du tag').fill('Description mise à jour');
  await edit.getByRole('button',{name:'Enregistrer le tag'}).click();
  const updated=catalog.getByRole('listitem').filter({hasText:'Description mise à jour'});
  await expect(updated).toBeVisible();
  await expect(inDomain.getByRole('list',{name:'Tags associés'}).getByText(/Description mise à jour/)).toBeVisible();
  assert((await json(binding('domain',domain.id),200)).tags.some(t=>t.id===domainTag.id&&t.label==='Renommé '+suffix));
  await updated.getByRole('button',{name:/Supprimer/}).click();
  const confirm=page.getByRole('group',{name:'Confirmer la suppression du tag'});
  await expect(confirm.getByText(/Aucun contenu ne sera supprimé/)).toBeVisible();
  await confirm.getByRole('button',{name:'Confirmer la suppression'}).click();
  await expect(updated).toHaveCount(0);
  await expect(inDomain.getByRole('list',{name:'Tags associés'}).getByRole('listitem')).toHaveCount(1);
  assert.equal((await json('/api/domains/'+domain.id,200)).domain.id,domain.id);
  await json(binding('module',module.id,mergeSource.id),200,'PUT');
  await json(binding('notion',notion.id,mergeSource.id),200,'PUT');
  await page.getByText('Fusionner des tags',{exact:true}).click();
  const mergePanel=page.locator('.tag-merge-panel');
  await mergePanel.getByLabel('Tag final à conserver').selectOption(global.id);
  await expect(mergePanel.getByRole('checkbox',{name:/Marqueur de cours/})).toHaveCount(0);
  await mergePanel.getByRole('checkbox',{name:/Marqueur à regrouper/}).check();
  await mergePanel.getByRole('button',{name:'Voir l’impact de la fusion',exact:true}).click();
  const mergePreview=mergePanel.getByRole('region',{name:'Aperçu avant fusion'});
  await expect(mergePreview.getByText(/Plumes/)).toBeVisible();
  await mergePreview.getByRole('button',{name:'Annuler l’aperçu'}).click();
  assert((await json('/api/tags',200)).tags.some(tag=>tag.id===mergeSource.id));
  await mergePanel.getByRole('button',{name:'Voir l’impact de la fusion',exact:true}).click();
  await mergePreview.getByRole('button',{name:'Confirmer la fusion'}).click();
  await expect(mergePanel.getByText(/Fusion effectuée/)).toBeVisible();
  assert(!(await json('/api/tags',200)).tags.some(tag=>tag.id===mergeSource.id));
  const moduleTags=(await json(binding('module',module.id),200)).tags;
  assert.equal(moduleTags.filter(tag=>tag.id===global.id).length,1);
  assert((await json(binding('notion',notion.id),200)).tags.some(tag=>tag.id===global.id));
  await expect(mergePanel.getByRole('region',{name:'Historique des fusions'}).getByText(/Marqueur à regrouper/)).toBeVisible();
  console.log('Chrome E1-US13 : aperçu et annulation sans effet, fusion confirmée, dédoublonnage et historique.');
  await selector.selectOption(global.id);
  await results.getByRole('link',{name:'Familles',exact:true}).click();
  await expect(page.locator('#course-node-'+module.id)).toBeFocused();
  console.log('Tags Chrome: global/domain/course scopes, homonyms, CRUD, exact associations on six content types, remove without content loss, create-and-attach.');
}finally{await session.close();await browser.close();}
