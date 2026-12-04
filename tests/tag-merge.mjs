/* E1-US13: test against disposable loopback Knowledge data only. */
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
async function body(path,want,method='GET',data){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const addDomain=async name=>(await body('/api/domains',201,'POST',{name:name+' '+suffix})).domain;
const addTag=async (label,description)=>(await body('/api/tags',201,'POST',{label:label+' '+suffix,scope:{kind:'global'},description})).tag;
const a=await addDomain('Notions préservées'),b=await addDomain('Cours préservé');
const target=await addTag('Étudier','Conservé'),source=await addTag('À lire','Ancien tag'),untouched=await addTag('À lire','Autre sens');
const bind=(domain,tag)=>body('/api/tag-associations/domain/'+domain.id+'/'+tag.id,200,'PUT');
await bind(a,target);await bind(a,source);await bind(b,source);
const finalLabel='Lecture à faire '+suffix;
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(local(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/domains');
  await page.getByText('Gérer les tags',{exact:true}).click();
  const filter=page.getByRole('region',{name:'Filtrer les contenus par tag'});
  await filter.getByLabel('Tag du filtre').selectOption(source.id);
  await expect(filter.getByRole('list',{name:'Contenus filtrés'}).getByRole('listitem')).toHaveCount(2);
  await page.getByText('Fusionner des tags',{exact:true}).click();
  const form=page.getByRole('form',{name:'Préparer la fusion des tags'});
  await form.getByLabel('Tag final (conservé)').selectOption(target.id);
  await form.getByRole('checkbox',{name:/Ancien tag/}).check();
  await expect(form.getByRole('checkbox',{name:/Autre sens/})).not.toBeChecked();
  await form.getByLabel('Nouveau libellé final (facultatif)').fill(finalLabel);
  const review=page.getByRole('region',{name:'Impact de la fusion'});
  const preview=()=>form.getByRole('button',{name:'Prévisualiser la fusion'}).click();
  const confirm=()=>review.getByRole('button',{name:'Confirmer la fusion'});
  await preview();
  await expect(review.getByText(/2 contenu\(s\) concerné\(s\).*1 association/)).toBeVisible();
  await expect(review.getByRole('list',{name:'Contenus concernés'}).getByRole('listitem')).toHaveCount(2);
  await expect(confirm()).toBeDisabled();
  await review.getByRole('button',{name:'Annuler l’aperçu'}).click();
  await expect(review).toHaveCount(0);
  assert((await body('/api/tags',200)).tags.some(t=>t.id===source.id));

  await preview();
  await expect(review).toBeVisible();
  await body('/api/tags/'+source.id,200,'PATCH',{expectedRevision:source.revision,description:'Modifié entre aperçu et confirmation'});
  await review.getByRole('checkbox',{name:'Je confirme cet impact'}).check();
  await confirm().click();
  await expect(page.getByRole('alert')).toContainText('La fusion a changé depuis l’aperçu.');
  assert((await body('/api/tags',200)).tags.some(t=>t.id===source.id));
  await preview();
  await expect(review).toBeVisible();
  await review.getByRole('checkbox',{name:'Je confirme cet impact'}).check();
  await confirm().click();
  await expect(page.getByText(/Aucun contenu n’a été supprimé ni déplacé/)).toBeVisible();
  await expect(filter.getByText(/a été fusionné vers/)).toBeVisible();
  await expect(filter.getByRole('list',{name:'Contenus filtrés'}).getByRole('listitem')).toHaveCount(2);
  const {tags}=await body('/api/tags',200);
  assert(!tags.some(t=>t.id===source.id));
  assert(tags.some(t=>t.id===untouched.id&&t.description==='Autre sens'));
  assert(tags.some(t=>t.id===target.id&&t.label===finalLabel));
  for(const domain of [a,b]){
    assert.equal((await body('/api/domains/'+domain.id,200)).domain.id,domain.id);
    assert.deepEqual((await body('/api/tag-associations/domain/'+domain.id,200)).tags.map(t=>t.id),[target.id]);
  }
  await page.getByText('Historique des fusions',{exact:true}).click();
  await expect(page.getByRole('list',{name:'Fusions enregistrées'})).toContainText(finalLabel);
  console.log('Chrome tags merge: explicit preview/confirmation, stale conflict, preserved IDs/content, active filter follows target, history.');
}finally{await session.close();await browser.close();}
