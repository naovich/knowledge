/* E1-US11/E1-US12: disposable localhost Knowledge data only. */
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
const {domain}=await body('/api/domains',201,'POST',{name:'Programme filtre '+suffix});
const courseRoot='/api/domains/'+domain.id+'/courses';
const {course}=await body(courseRoot,201,'POST',{name:'Noms et usages',level:'beginner'});
const structure=courseRoot+'/'+course.id+'/structure';
const node=async (kind,parentId,name)=>(await body(structure,201,'POST',{kind,parentId,name})).node;
const module=await node('module',course.id,'Familles');
const chapter=await node('chapter',module.id,'Espèces');
const section=await node('section',chapter.id,'Oiseaux');
const {notion}=await body(courseRoot+'/'+course.id+'/sections/'+section.id+'/notions',201,'POST',{name:'Plumes et migrations'});
const same='Vol '+suffix;
const create=async description=>(await body('/api/tags',201,'POST',{label:same,scope:{kind:'global'},description})).tag;
const fly=await create('Déplacement animal');
const crime=await create('Qualification juridique');
const empty=await create('Sans contenu');
const bind=(kind,id,tagId,query={})=>body('/api/tag-associations/'+kind+'/'+id+'/'+tagId+'?'+new URLSearchParams(query),200,'PUT');
await bind('notion',notion.id,fly.id,{domainId:domain.id,courseId:course.id,sectionId:section.id});
await bind('course',course.id,crime.id,{domainId:domain.id});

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
  const panel=page.getByRole('region',{name:'Filtrer les contenus par tag'});
  const catalog=page.getByRole('list',{name:'Tags existants'});
  const select=panel.getByLabel('Tag du filtre');
  const results=panel.getByRole('list',{name:'Contenus filtrés'});
  await expect(catalog.getByRole('listitem').filter({hasText:'Déplacement animal'})).toContainText('1 contenu associé');
  await expect(catalog.getByRole('listitem').filter({hasText:'Déplacement animal'})).toContainText(notion.name);
  await expect(catalog.getByRole('listitem').filter({hasText:'Qualification juridique'})).toContainText(course.name);
  await select.selectOption(fly.id);
  await expect(panel.getByText(/Tag actif.*Déplacement animal/)).toBeVisible();
  await expect(results.getByText(notion.name,{exact:true})).toBeVisible();
  await expect(results.getByRole('listitem')).toContainText(/Notion/);
  await expect(results.getByText([domain.name,course.name,module.name,chapter.name,section.name].join(' → '),{exact:true})).toBeVisible();
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await results.getByRole('button',{name:'Ouvrir '+notion.name+' (Notion)'}).click();
  const opened=page.getByRole('region',{name:'Notions de la section « '+section.name+' »'});
  await expect(opened.getByRole('button',{name:'Masquer l’éditeur'})).toBeVisible();
  await expect(opened.locator('strong[tabindex="-1"]').filter({hasText:notion.name})).toBeFocused();

  await select.selectOption(crime.id);
  await expect(panel.getByText(/Tag actif.*Qualification juridique/)).toBeVisible();
  await expect(results.getByText(course.name,{exact:true})).toBeVisible();
  await expect(results.getByText(notion.name,{exact:true})).toHaveCount(0);
  await select.selectOption(empty.id);
  await expect(panel.getByText('Ce tag n’a aucun contenu associé.')).toBeVisible();
  // Deletion during an active filter must invalidate it instead of showing an old result.
  await catalog.getByRole('listitem').filter({hasText:'Sans contenu'}).getByRole('button',{name:/Supprimer/}).click();
  await page.getByRole('group',{name:'Confirmer la suppression du tag'}).getByRole('button',{name:'Confirmer la suppression'}).click();
  await expect(panel.getByRole('alert')).toContainText('Le tag sélectionné n’existe plus');
  await panel.getByRole('button',{name:'Retirer le filtre'}).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(select).toHaveValue('');
  console.log('Chrome tag filter: separate same-label tags, current usage, typed breadcrumbs, exact notion focus, empty/deleted filter states.');
}finally{await session.close();await browser.close();}
