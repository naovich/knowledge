/* E11-US07 browser acceptance with isolated loopback API and synthetic PDF. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {makePdf} from './fixtures/pdf.mjs';

function local(input){
  const u=new URL(input);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=local(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=local(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const suffix=randomUUID().slice(0,8),timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const context='Livres synthétiques '+suffix;
async function request(path,index=200,options={}){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',...options});
  const data=await response.json();
  assert.equal(response.status,index,JSON.stringify(data));
  return data;
}
async function pdf(name,bytes=makePdf()){
  const form=new FormData();
  form.set('context',context);
  form.set('file',new Blob([bytes],{type:'application/pdf'}),name+'-'+suffix+'.pdf');
  return (await request('/api/sources',201,{method:'POST',body:form})).source;
}
assert.equal(process.env.KNOWLEDGE_TEST_BOOK_NOTION,'1','Run only against the synthetic book notion fixture');
const sample=await pdf('livre');
const root='/api/sources/'+sample.id+'/book';
const {book}=await request(root);
const selected=book.segments[1];assert.equal(selected.page,2);
const endpoint=root+'/segments/'+selected.id+'/notions';
const create=(path,body)=>request(path,201,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const {domain}=await create('/api/domains',{name:'Domaine test '+suffix});
const {domain:otherDomain}=await create('/api/domains',{name:domain.name,confirmDuplicate:true});
const domainApi='/api/domains/'+domain.id;
const {course}=await create(domainApi+'/courses',{name:'Cours test',level:'beginner'});
const courseApi=domainApi+'/courses/'+course.id;
const node=(kind,parentId,name)=>create(courseApi+'/structure',{kind,parentId,name}).then(result=>result.node);
const module=await node('module',course.id,'Module existant');
const chapter=await node('chapter',module.id,'Chapitre existant');
const section=await node('section',chapter.id,'Section existante');
const otherSection=await node('section',chapter.id,section.name);
const uniqueSection=await node('section',chapter.id,'Section unique');
const scope={domainId:domain.id,courseId:course.id,sectionId:section.id};

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const writes=[];
let staleOnce=true;
try{
  await session.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(![web,api].includes(url.origin))return route.abort();
    if(req.method()==='POST'){
      writes.push({path:url.pathname,body:req.postDataJSON()});
      if(staleOnce&&url.pathname===endpoint){
        staleOnce=false;
        return route.fulfill({status:409,json:{error:{code:'STALE_BOOK_VERSION',message:'Version périmée (fixture).'}}});
      }
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+sample.id+'/book?'+new URLSearchParams({context,segment:selected.id}));
  const disclosure=page.getByText('Ajouter une notion depuis ce passage',{exact:true});
  await disclosure.press('Enter');
  const form=page.getByRole('form',{name:'Nouvelle notion depuis le passage'});
  const domains=form.getByLabel('Domaine de destination');
  const courses=form.getByLabel('Cours de destination');
  const sections=form.getByLabel('Section de destination');
  const option=(select,id)=>select.locator('option[value="'+id+'"]');
  await expect(option(domains,domain.id)).toHaveText(domain.name+' · réf. '+domain.id.slice(0,8));
  await expect(option(domains,otherDomain.id)).toHaveText(domain.name+' · réf. '+otherDomain.id.slice(0,8));
  await domains.selectOption(domain.id);
  await expect(option(courses,course.id)).toHaveText(course.name);
  await courses.selectOption(course.id);
  const trail=module.name+' → '+chapter.name+' → ';
  await expect(option(sections,section.id)).toHaveText(trail+section.name+' · réf. '+section.id.slice(0,8));
  await expect(option(sections,otherSection.id)).toHaveText(trail+section.name+' · réf. '+otherSection.id.slice(0,8));
  await expect(option(sections,uniqueSection.id)).toHaveText(trail+uniqueSection.name);
  await sections.selectOption(section.id);
  const name='Notion documentée '+suffix,definition='Explication manuelle, sans copie du PDF.';
  await form.getByLabel('Nom de la notion').fill(name);
  await form.getByLabel('Définition (facultative)').fill(definition);
  const confirm=form.getByLabel('Confirmer la création dans cette section');
  const submit=form.getByRole('button',{name:'Créer la notion',exact:true});
  await expect(submit).toBeDisabled();
  assert.equal(writes.length,0);
  await confirm.check();
  await submit.click();
  await expect(form.getByRole('alert')).toContainText('Ta saisie est conservée.');
  await form.getByRole('button',{name:'Recharger le livre'}).click();
  await expect(form.getByLabel('Nom de la notion')).toHaveValue(name);
  await expect(form.getByLabel('Définition (facultative)')).toHaveValue(definition);
  await expect(form.getByLabel('Section de destination')).toHaveValue(section.id);
  await expect(confirm).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await confirm.check();
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');
  await submit.click();
  const created=await response;
  assert.equal(created.status(),201);
  const {notion}=await created.json();
  assert.deepEqual(writes,Array.from({length:2},()=>({path:endpoint,body:{version:book.version,...scope,name,definition}})));
  assert.equal(notion.bookOrigin.sourceId,sample.id);
  assert.equal(notion.bookOrigin.version,book.version);
  assert.equal(notion.bookOrigin.segmentId,selected.id);
  assert.equal(notion.bookOrigin.page,2);
  assert.equal((await request(root)).book.progress.completed,0);
  await page.getByRole('link',{name:'Ouvrir la notion créée'}).click();
  const origin=page.getByRole('region',{name:'Provenance du livre'});
  const bookLink=origin.getByRole('link',{name:'Page 2 du PDF original'});
  await expect(origin.getByText(notion.bookOrigin.label,{exact:true})).toBeVisible();
  await expect(bookLink).toHaveAttribute('href','/api/sources/'+sample.id+'/original#page=2');
  await expect(page.getByText(definition,{exact:true})).toBeVisible();
  await page.reload();
  await expect(bookLink).toBeVisible();
  await page.getByRole('link',{name:'Retour à la lecture de cette notion'}).click();
  await expect(bookLink).toBeVisible();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : confirmation explicite, brouillon préservé après conflit, section canonique, provenance durable en lecture et fiche, aucune progression écrite.');
}finally{await session.close();await browser.close();}
