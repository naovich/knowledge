/* E12-US03: synthetic graph through the live Knowledge API and Chrome. */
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
async function request(path,status=200,body){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
async function makeContext(name){
  const {domain}=await request('/api/domains',201,{name:name+' '+suffix});
  const base='/api/domains/'+domain.id+'/courses';
  const {course}=await request(base,201,{name:name,level:'beginner'});
  const scope=base+'/'+course.id;
  const add=async(kind,parentId,name)=>(await request(scope+'/structure',201,{kind,parentId,name})).node;
  const module=await add('module',course.id,'Module');
  const chapter=await add('chapter',module.id,'Chapitre');
  const section=await add('section',chapter.id,'Section contrôlée');
  return async name=>{
    const {notion}=await request(scope+'/sections/'+section.id+'/notions',201,{name});
    return {domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
  };
}
const makePrimary=await makeContext('Cours du graphe');
const makeExternal=await makeContext('Cours connexe');
const a=await makePrimary('Algèbre'),b=await makePrimary('Calcul'),isolated=await makePrimary('Notion isolée');
const c=await makeExternal('Logique'),unrelated=await makeExternal('Périmètre étranger');
const url=(row)=>'/domains/'+row.domainId+'/courses/'+row.courseId+'/sections/'+row.sectionId+'/notions/'+row.notionId;
await request('/api'+url(a)+'/typed-relations',201,{target:b,type:'prerequisite',rationale:'Démonstration enregistrée, et rien de déduit.'});
await request('/api'+url(a)+'/typed-relations',201,{target:c,type:'contradiction',rationale:'Convention différente.'});
const graph='/api/typed-notion-map';
const query=(row)=>new URLSearchParams(row).toString();
const course={domainId:a.domainId,courseId:a.courseId};
const scoped=await request(graph+'?'+query(course));
assert.deepEqual(new Set(scoped.nodes.map(x=>x.notionId)),new Set([a.notionId,b.notionId,isolated.notionId]));
assert(scoped.edges.some(x=>x.from===a.notionId&&x.to===b.notionId&&x.directed));
assert(scoped.edges.every(x=>x.type!=='contradiction'));
const focused=await request(graph+'?'+query(a));
assert(focused.nodes.some(x=>x.notionId===c.notionId));
assert(focused.nodes.every(x=>x.notionId!==unrelated.notionId));

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:375,height:780}});
const writes=[];
await session.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==web&&u.origin!==api)return route.abort();
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push(req.url());
  return route.continue();
});
const page=await session.newPage();
page.setDefaultTimeout(timeout);
const list=()=>page.getByRole('list',{name:'Notions représentées'});
const relationDetails=()=>page.getByRole('region',{name:'Relations et justifications'});
try{
  await page.goto(web+'/notion-map?'+query(course));
  await page.getByRole('link',{name:'Graphe des relations typées'}).click();
  await expect(page.getByRole('heading',{name:'Graphe des relations typées'})).toBeVisible({timeout});
  await expect(list().getByRole('button',{name:/Algèbre/})).toBeVisible({timeout});
  await expect(list().getByRole('button',{name:/Notion isolée/})).toBeVisible({timeout});
  assert.equal(await list().getByRole('button',{name:/Logique/}).count(),0);
  await expect(relationDetails()).toContainText('« Algèbre » est un prérequis de « Calcul ».',{timeout});
  await expect(relationDetails()).toContainText('Démonstration enregistrée',{timeout});
  await expect(page.locator('.typed-edge[data-directed="true"] > path')).toHaveAttribute('marker-end',/url/, {timeout});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no page horizontal overflow on mobile');
  const notionButton=list().getByRole('button',{name:/Algèbre/});
  await notionButton.focus();
  await page.keyboard.press('Enter');
  await expect(notionButton).toHaveAttribute('aria-pressed','true',{timeout});
  await expect(page.getByRole('link',{name:'Ouvrir cette notion'})).toHaveAttribute('href',url(a),{timeout});
  await page.getByRole('link',{name:'Centrer sur cette notion'}).click();
  await expect(list().getByRole('button',{name:/Logique/})).toBeVisible({timeout});
  await page.getByLabel('Type de relation').selectOption('contradiction');
  await expect(relationDetails()).toContainText('Relation symétrique sans direction',{timeout});
  await expect(relationDetails()).toContainText('Convention différente.',{timeout});
  assert.equal(await relationDetails().getByText(/Démonstration enregistrée/).count(),0);
  await expect(relationDetails().getByRole('link',{name:'Ouvrir « Logique »'})).toHaveAttribute('href',url(c),{timeout});
  assert.equal(await page.locator('.typed-edge[data-directed="false"] > path[marker-end]').count(),0);
  await page.reload();
  await expect(page.getByLabel('Type de relation')).toHaveValue('contradiction',{timeout});
  await expect(relationDetails()).toContainText('Convention différente.',{timeout});
  await page.getByLabel('Type de relation').selectOption('deepening');
  await expect(page.getByText('Aucune relation de ce type',{exact:false})).toBeVisible({timeout});
  await expect(list().getByRole('button',{name:/Algèbre/})).toBeVisible({timeout});
  assert.equal(await list().getByRole('button',{name:/Logique/}).count(),0);
  await page.getByRole('link',{name:'Ouvrir cette notion'}).click();
  await expect(page.getByRole('heading',{name:'Algèbre',exact:true}).first()).toBeVisible({timeout});
  assert.equal(new URL(page.url()).pathname,url(a));
  await page.getByRole('link',{name:'Afficher le graphe de cette notion'}).click();
  await expect(page.getByText('Centré sur « Algèbre »',{exact:false})).toBeVisible({timeout});
  assert.equal(new URL(page.url()).searchParams.get('notionId'),a.notionId);
  assert.deepEqual(writes,[],'the viewer, filters and navigation are read-only');
  console.log('E12-US03: Chrome mobile, graphe typé, périmètres, filtres persistants, directions et justifications réelles.');
}finally{await browser.close();}
