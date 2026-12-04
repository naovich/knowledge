/* E1-US07 advisory-only; run against disposable Knowledge API and browser. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const u=new URL(value);assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const request=async(path,payload,status=payload===undefined?200:201)=>{
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(payload===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
  const body=await response.json();assert.equal(response.status,status,JSON.stringify(body));return body;
};
const sourceLabel='Nord '+suffix,destinationLabel='Sud '+suffix,courseLabel='Cours homonyme',newName='Cours transféré '+suffix;
const {domain:source}=await request('/api/domains',{name:sourceLabel});
const {domain:destination}=await request('/api/domains',{name:destinationLabel});
const courses=domain=>'/api/domains/'+domain.id+'/courses';
const {course}=await request(courses(source),{name:courseLabel,level:'beginner'});
const {course:conflict}=await request(courses(destination),{name:courseLabel,level:'beginner'});
await request(courses(source)+'/'+course.id+'/structure',{kind:'module',parentId:course.id,name:'Descendant conservé'});
const tree='/api/library-tree',preview='/api/library-move-preview',before=await request(tree);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},locale:'fr-FR'});
try{
  const writes=[],reads=[];let stale=false,limited=false;
  await session.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(req.method()))writes.push({path:u.pathname,body:req.postDataJSON()});
    if(req.method()==='GET'&&[tree,preview].includes(u.pathname))reads.push(u.pathname+u.search);
    if(u.pathname===preview&&req.method()==='POST'&&stale){stale=false;return route.fulfill({status:409,json:{error:{code:'MOVE_PREVIEW_CHANGED'}}});}
    if(u.pathname===preview&&req.method()==='GET'&&limited)
      return route.fulfill({status:413,json:{error:{code:'MOVE_PREVIEW_TREE_LIMIT'}}});
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const scopeQuery='?'+new URLSearchParams({domainId:source.id});
  await page.goto(web+'/library-tree'+scopeQuery);
  await expect(page.getByRole('list',{name:'Éléments de ce niveau'})).toBeVisible();
  assert.deepEqual(reads,[tree+scopeQuery],'Preview catalog is not read before disclosure opens');
  await page.getByText('Prévisualiser un déplacement',{exact:true}).click();
  const panel=page.getByRole('region',{name:'Prévisualisation du déplacement'});
  await expect(panel.getByText(/ne déplace, ne réordonne et n’enregistre rien/)).toBeVisible();
  const from=panel.getByLabel('Élément à déplacer'),to=panel.getByRole('combobox',{name:'Destination',exact:true});
  await expect(from.getByRole('option',{name:new RegExp(sourceLabel+'.*'+courseLabel+'.*'+course.id.slice(0,8))})).toHaveCount(1);
  await expect(from.getByRole('option',{name:new RegExp(destinationLabel+'.*'+courseLabel+'.*'+conflict.id.slice(0,8))})).toHaveCount(1);
  const submit=panel.getByRole('button',{name:'Prévisualiser le déplacement',exact:true});
  await expect(submit).toBeDisabled();
  await from.selectOption('course:'+course.id);
  await expect(to).toHaveValue('');
  await to.selectOption('domain:'+source.id);assert.equal(writes.length,0);
  await submit.click();
  await expect(panel.getByRole('status')).toContainText('Aucun déplacement envisagé');
  await to.selectOption('domain:'+destination.id);
  stale=true;await submit.click();
  await expect(panel.getByRole('alert')).toContainText('La bibliothèque a changé');
  await panel.getByRole('button',{name:'Recharger les choix'}).click();
  await expect(from).toHaveValue('course:'+course.id);
  await expect(to).toHaveValue('domain:'+destination.id);
  assert.equal(writes.length,2,'Refreshing choices does not replay a preview');
  await submit.click();
  await expect(panel.getByText(/Choisis un autre nom/)).toBeVisible();
  await panel.getByLabel('Nom distinct dans la destination').fill(newName);
  await panel.getByRole('button',{name:'Prévisualiser avec ce nom'}).click();
  const result=panel.getByRole('region',{name:'Résultat indicatif'});
  await expect(result.getByText(sourceLabel+' › '+courseLabel,{exact:true})).toBeVisible();
  await expect(result.getByText(destinationLabel+' › '+newName,{exact:true})).toBeVisible();
  await expect(result.getByText(/descendants concernés : 1/)).toBeVisible();
  await result.getByText('Voir les chemins des descendants',{exact:true}).click();
  await expect(result.getByText(destinationLabel+' › '+newName+' › Descendant conservé',{exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:/Appliquer|Déplacer maintenant|Enregistrer/})).toHaveCount(0);
  assert.deepEqual(writes.map(record=>record.path),Array(4).fill(preview));
  assert.deepEqual(writes.at(-1).body,{
    source:{kind:'course',id:course.id},destination:{kind:'domain',id:destination.id},rename:newName,
  });
  assert.deepEqual(await request(tree),before,'Advisory choices must not change the stored tree');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

  limited=true;await panel.getByRole('button',{name:'Recharger les choix'}).click();
  await expect(panel.getByText(/L’arbre global est incomplet/)).toBeVisible();
  await expect(from).toHaveCount(0);
  assert.equal(writes.length,4);
  assert.deepEqual(reads,[tree+scopeQuery,preview,preview,preview],'Preview never falls back to the ordinary tree');
  console.log('E1-US07 : Chrome 390 px, choix globaux exacts et homonymes, avis sans écriture, conflit et nom distinct, arbre incomplet bloqué.');
}finally{await session.close();await browser.close();}
