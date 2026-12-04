/* E1-US18/19: run against disposable Knowledge data with loopback API and frontend. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const request=async (path,method='GET',body,status=200)=>{
  const response=await fetch(api+'/api'+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(data));return data;
};
const suffix=randomUUID().slice(0,8);
const addDomain=async name=>(await request('/domains','POST',{name},201)).domain;
const domain=await addDomain('Arbre de test '+suffix),emptyDomain=await addDomain('Domaine vide '+suffix);
const domainPath='/domains/'+domain.id+'/courses';
const addCourse=async name=>(await request(domainPath,'POST',{name,level:'beginner'},201)).course;
const course=await addCourse('Cours des niveaux '+suffix), emptyCourse=await addCourse('Cours vide '+suffix);
const coursePath=domainPath+'/'+course.id;
const addNode=async (kind,parentId,name)=>(await request(coursePath+'/structure','POST',{kind,parentId,name},201)).node;
const module=await addNode('module',course.id,'Module actif '+suffix);
const later=await addNode('module',course.id,'Module vide '+suffix);
await request(coursePath+'/structure/order','PATCH',{parentId:course.id,expectedOrder:[module.id,later.id],order:[later.id,module.id]});
const chapter=await addNode('chapter',module.id,'Chapitre actif '+suffix);
const section=await addNode('section',chapter.id,'Section active '+suffix);
const notionPath=coursePath+'/sections/'+section.id+'/notions';
const {notion}=await request(notionPath,'POST',{name:'Notion feuille '+suffix},201);
const scopes=[
  [{domainId:domain.id},{},'domain'],
  [{domainId:domain.id,courseId:course.id},{domainId:domain.id},'course'],
  [{domainId:domain.id,courseId:course.id,nodeId:module.id},{domainId:domain.id,courseId:course.id},'module'],
  [{domainId:domain.id,courseId:course.id,nodeId:chapter.id},{domainId:domain.id,courseId:course.id,nodeId:module.id},'chapter'],
  [{domainId:domain.id,courseId:course.id,nodeId:section.id},{domainId:domain.id,courseId:course.id,nodeId:chapter.id},'section'],
];
const global=await request('/library-tree');
assert.equal(global.parentScope,null);
const d=global.roots.find(n=>n.id===domain.id);
assert(d);assert(global.roots.some(n=>n.id===emptyDomain.id&&n.children.length===0));
assert(d.children.some(n=>n.id===emptyCourse.id&&n.children.length===0));
const c=d.children.find(n=>n.id===course.id);
assert.deepEqual(c.children.map(n=>n.id),[later.id,module.id]);
const leaf=c.children[1].children[0].children[0].children[0];
assert.equal(leaf.id,notion.id);assert.equal(leaf.kind,'notion');assert.equal(leaf.sectionId,section.id);
assert.deepEqual(leaf.children,[]);assert(!('mastery' in leaf));
for(const [scope,parent,kind] of scopes){
  const result=await request('/library-tree?'+new URLSearchParams(scope));
  assert.deepEqual(result.parentScope,parent);
  assert.deepEqual(result.roots.map(n=>n.kind),[kind]);
}
await request('/library-tree?courseId='+course.id,'GET',undefined,400);
await request('/library-tree?domainId='+randomUUID(),'GET',undefined,404);
console.log('API arbre : hiérarchie active, ordre enregistré, contextes et parents, branches vides, notion feuille et périmètre invalide.');

if(process.env.KNOWLEDGE_ACCEPTANCE_API_ONLY!=='1'){
  const {chromium,expect}=await import('@playwright/test');
  const browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const session=await browser.newContext({viewport:{width:390,height:844}});
  try{
    await session.route('**/*',route=>{
      try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
      return route.abort();
    });
    const page=await session.newPage();page.setDefaultTimeout(timeout);
    const open=(name)=>page.getByRole('link',{name:'Ouvrir '+name,exact:true});
    const toggle=(name)=>page.getByRole('button',{name:'Déplier '+name,exact:true});
    const heading=(name)=>page.getByRole('heading',{name,exact:true});
    await page.goto(web+'/sources');
    await page.getByRole('link',{name:'Arbre',exact:true}).click();
    await expect(heading('Arbre de la bibliothèque')).toBeVisible();
    await open(emptyDomain.name).click();
    await expect(page.getByText('Aucun cours dans ce domaine.',{exact:true})).toBeVisible();
    await page.getByRole('link',{name:'Revenir au niveau parent'}).click();

    await toggle(domain.name).press('Enter');
    await expect(open(course.name)).toBeVisible();
    await toggle(course.name).press('Space');
    const courseItems=page.getByRole('list',{name:'Éléments de '+course.name,exact:true});
    await expect(courseItems.getByRole('link')).toHaveText([later.name,module.name]);
    await toggle(module.name).press('Enter');
    await toggle(chapter.name).press('Enter');
    await toggle(section.name).press('Enter');
    await expect(open(notion.name)).toBeVisible();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

    for(const entity of [domain,course,module,chapter,section]){
      await open(entity.name).click();
      await expect(heading(entity.name)).toBeFocused();
      await expect(page.getByRole('link',{name:'Revenir au niveau parent'})).toBeVisible();
      await expect(open(emptyDomain.name)).toHaveCount(0);
    }
    await page.getByRole('link',{name:'Revenir au niveau parent'}).click();
    await expect(heading(chapter.name)).toBeVisible();
    await open(section.name).click();await open(notion.name).click();
    await expect(heading(notion.name)).toBeVisible();
    await page.goto(web+'/library-tree?domainId='+randomUUID());
    await expect(page.getByRole('alert')).toContainText('n’est plus disponible');
    await page.getByRole('link',{name:'Voir l’arbre global'}).click();
    await expect(heading('Arbre de la bibliothèque')).toBeVisible();
    console.log('Chrome 390px : dépliage au clavier, ordre, toutes les vues contextuelles, navigation parent et notion, branche indisponible.');
  }finally{await session.close();await browser.close();}
}
