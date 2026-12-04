/* E9-US05/06 local manual critical annotations, with a disposable browser and API. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function local(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const request=async(path,payload,method='POST',code=201)=>{
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(payload===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
  const result=await response.json();
  assert.equal(response.status,code,method+' '+path+' '+JSON.stringify(result));return result;
};
const suffix=randomUUID().slice(0,8);
const {domain}=await request('/api/domains',{name:'Sources critiques '+suffix});
const base='/domains/'+domain.id+'/courses';
const {course}=await request('/api'+base,{name:'Évaluer une source fictive',level:'beginner'});
const context=base+'/'+course.id;
const node=async(kind,parentId,name)=>(await request('/api'+context+'/structure',{kind,parentId,name})).node;
const module=await node('module',course.id,'Exemples');
const chapter=await node('chapter',module.id,'Vérifications');
const section=await node('section',chapter.id,'Signaux critiques');
const notionRoot='/api'+context+'/sections/'+section.id+'/notions';
const {notion}=await request(notionRoot,{name:'Comparer les mesures'});
const {notion:neighbor}=await request(notionRoot,{name:'Vérifier la méthode'});
const reader=(id)=>web+context+'/read?'+new URLSearchParams({section:section.id,notion:id,focus:'true'});
const query=(id)=>new URLSearchParams({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:id});
const entry='/api/critical-annotations';
const read=async(id)=>(await request(entry+'?'+query(id),undefined,'GET',200)).annotations;
const justification='La mesure fictive n’indique pas de marge d’erreur ; vérifier avant de conclure.';
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(local(route.request().url())))return route.continue();}catch{/* only loopback */}
    return route.abort();
  });
  const clickPage=await session.newPage();clickPage.setDefaultTimeout(timeout);
  await clickPage.goto(reader(notion.id));
  const panel=clickPage.getByRole('region',{name:'Annotations critiques'});
  const add=panel.getByRole('button',{name:'Ajouter une annotation',exact:true});
  await expect(add).toBeVisible();
  assert.deepEqual(await read(notion.id),[]);
  await panel.getByLabel('Type d’annotation',{exact:true}).selectOption('nuance');
  await panel.getByLabel('Justification',{exact:true}).fill(justification);
  await add.click();
  const row=panel.getByRole('listitem').filter({hasText:justification});
  await expect(row).toBeVisible();
  await expect(row.getByRole('combobox',{name:'Statut',exact:true})).toHaveValue('proposed');
  const [created]=await read(notion.id);
  assert.equal(created.justification,justification);assert.equal(created.type,'nuance');
  assert.equal(created.status,'proposed');assert.equal(created.revision,1);
  await clickPage.reload();
  await expect(row).toBeVisible();
  await row.getByRole('combobox',{name:'Statut',exact:true}).selectOption('validated');
  await row.getByRole('button',{name:'Enregistrer le statut',exact:true}).click();
  await expect.poll(async()=>(await read(notion.id))[0]?.status).toBe('validated');
  await clickPage.reload();
  await expect(row.getByRole('combobox',{name:'Statut',exact:true})).toHaveValue('validated');
  // A concurrent authentic API edit must not be overwritten by the stale UI.
  const [validated]=await read(notion.id);
  await request(entry+'/'+created.id+'?'+query(notion.id),{status:'ignored',revision:validated.revision},'PATCH',200);
  await row.getByRole('combobox',{name:'Statut',exact:true}).selectOption('archived');
  await row.getByRole('button',{name:'Enregistrer le statut',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('Cette annotation a changé ailleurs.');
  await expect(row.getByRole('combobox',{name:'Statut',exact:true})).toHaveValue('ignored');
  assert.equal((await read(notion.id))[0].status,'ignored');
  await clickPage.goto(reader(neighbor.id));
  await expect(add).toBeVisible();
  await expect(panel.getByText(justification,{exact:true})).toHaveCount(0);
  assert.deepEqual(await read(neighbor.id),[]);
  await clickPage.goBack();
  await expect(row).toBeVisible();
  assert.equal(await clickPage.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('E9 : ajout et statut manuels, persistance, conflit sans écrasement, portée à la notion exacte, historique de navigation et Chrome 390 px.');
}finally{await session.close();await browser.close();}
