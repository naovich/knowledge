/*
 * E2-US07: run against a disposable loopback Knowledge instance connected to
 * local S1 (native or the existing synthetic S1 test fixture).
 * KNOWLEDGE_ACCEPTANCE_API_ONLY=1 skips the browser; CHROMIUM_PATH is optional.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {makePdf} from './fixtures/pdf.mjs';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const suffix=randomUUID().slice(0,8);
const request=(path,init={})=>fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',...init});
async function json(path,want,method='GET',body){
  const response=await request(path,{method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const payload=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(payload));
  return payload;
}
async function errorCode(path,want,method,body,code){
  assert.equal((await json(path,want,method,body)).error.code,code);
}
async function createFixture(){
  const {domain}=await json('/api/domains',201,'POST',{name:'Rattachements '+suffix});
  const courses='/api/domains/'+domain.id+'/courses';
  const {course}=await json(courses,201,'POST',{name:'Cours '+suffix,level:'beginner'});
  const structure=courses+'/'+course.id+'/structure';
  const node=async (kind,parentId,name)=>(await json(structure,201,'POST',{kind,parentId,name})).node;
  const module=await node('module',course.id,'Module exemple');
  const chapter=await node('chapter',module.id,'Chapitre exemple');
  const section=await node('section',chapter.id,'Section exemple');
  const {notion}=await json(courses+'/'+course.id+'/sections/'+section.id+'/notions',201,'POST',{name:'Notion '+suffix});
  const common={domainId:domain.id,courseId:course.id};
  const targets=[
    {kind:'course',...common,id:course.id},
    {kind:'module',...common,id:module.id},
    {kind:'chapter',...common,id:chapter.id},
    {kind:'section',...common,id:section.id},
    {kind:'notion',...common,id:notion.id,sectionId:section.id},
  ];
  const bytes=makePdf(),filename='rattachement-'+suffix+'.pdf',form=new FormData();
  form.set('file',new Blob([bytes],{type:'application/pdf'}),filename);
  const uploaded=await request('/api/sources',{method:'POST',body:form});
  assert.equal(uploaded.status,201);
  const {source}=await uploaded.json();
  assert.equal(source.status,'ready');
  const block=source.prepared?.blocks.find(candidate=>candidate.sourceRef?.page===2);
  assert(block?.blockId,'S1 must provide a citable reference to the second PDF page');
  return {domain,course,module,chapter,section,notion,targets,source,filename,block,bytes,path:'/api/sources/'+source.id+'/attachments'};
}

function targetPath(target){return '/api/source-attachments?'+new URLSearchParams(target);}
async function initialChecks(fixture){
  const {targets,source,block,path}=fixture;
  const available=(await json('/api/sources/'+source.id+'/attachment-candidates',200)).targets;
  for(const target of targets)assert(available.some(candidate=>candidate.kind===target.kind&&candidate.id===target.id));
  assert.deepEqual((await json(path,200)).attachments,[]);
  await errorCode(path,400,'POST',{target:targets[0]},'INVALID_SOURCE_ATTACHMENT');
  await errorCode(path,404,'POST',{target:{...targets[4],sectionId:randomUUID()},role:'primary'},'ATTACHMENT_TARGET_NOT_FOUND');
  await errorCode(path,400,'POST',{target:targets[0],role:'primary',reference:{blockId:block.blockId,page:1}},'INVALID_SOURCE_REFERENCE');
  assert.deepEqual((await json(path,200)).attachments,[]);
}

async function persistedChecks(fixture){
  const {source,block,path,targets,bytes}=fixture;
  const {attachments}=await json(path,200);
  assert.equal(attachments.length,5,'Each supported target receives its own record');
  for(const target of targets){
    const attachment=attachments.find(a=>a.target.id===target.id);
    assert.equal(attachment?.target.kind,target.kind);
    assert.equal(attachment.role,target.kind==='notion'?'justification':'primary');
    assert.equal(attachment.source.id,source.id);
    assert.deepEqual((await json(targetPath(target),200)).attachments.map(a=>a.id),[attachment.id]);
  }
  assert.deepEqual(attachments.find(a=>a.target.kind==='notion').reference,{blockId:block.blockId,page:2});
  await errorCode(path,409,'POST',{target:targets[0],role:'primary'},'DUPLICATE_SOURCE_ATTACHMENT');
  const original=await request('/api/sources/'+source.id+'/original');
  assert.equal(original.status,200);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),bytes);
  console.log('Rattachements API : cinq cibles distinctes, rôles vérifiés, doublon refusé, passage et original PDF intacts.');
}

async function browserChecks(fixture){
  const {chromium,expect}=await import('@playwright/test');
  const browser=await chromium.launch({headless:true,
    ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const context=await browser.newContext();
  try{
    await context.route('**/*',route=>{
      const origin=new URL(route.request().url()).origin;
      return origin===web||origin===api?route.continue():route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(timeout);
    const {domain,course,targets,source,block,filename}=fixture;
    await page.goto(web+'/sources/'+source.id);
    const panel=page.getByRole('region',{name:'Rattachements de la source'});
    const form=panel.getByRole('form',{name:'Rattacher la source'});
    const open=()=>panel.getByRole('button',{name:'Rattacher à un élément de connaissance'}).click();
    const choose=async target=>{
      await form.getByLabel('Domaine',{exact:true}).selectOption(domain.id);
      await form.getByLabel('Cours',{exact:true}).selectOption(course.id);
      await form.getByLabel('Élément cible').selectOption([target.kind,target.domainId,target.courseId,target.sectionId??'',target.id].map(encodeURIComponent).join('/'));
    };
    for(const target of targets){
      await open();await choose(target);
      await form.getByLabel('Rôle du rattachement').selectOption(target.kind==='notion'?'justification':'primary');
      if(target.kind==='notion')await form.getByLabel('Passage de la source').selectOption('block:'+block.blockId);
      await form.getByRole('button',{name:'Créer le rattachement'}).click();
      await expect(panel.getByRole('status').filter({ hasText: 'Rattachement ajouté.' })).toBeVisible();
    }
    await expect(panel.getByRole('list',{name:'Rattachements'}).getByRole('listitem')).toHaveCount(5);
    const notionLink=panel.getByRole('link',{name:'Ouvrir la notion'});
    const selectedOriginal='/api/sources/'+source.id+'/original#page=2';
    const attachedNotion=panel.getByRole('listitem').filter({has:page.getByRole('link',{name:'Ouvrir la notion'})});
    await expect(attachedNotion.getByRole('link',{name:'Consulter l’original'})).toHaveAttribute('href',selectedOriginal);
    await open();await choose(targets[0]);
    await form.getByLabel('Rôle du rattachement').selectOption('primary');
    await expect(form.getByRole('button',{name:'Créer le rattachement'})).toBeDisabled();
    await expect(form.getByText('Cette source est déjà rattachée à cet élément avec ce rôle.')).toBeVisible();

    await notionLink.click();
    await expect(page.getByRole('heading',{name:fixture.notion.name,exact:true})).toBeVisible();
    await page.getByText('Sources rattachées',{exact:true}).click();
    const attached=page.getByRole('list',{name:'Rattachements'}).getByRole('listitem').filter({hasText:source.title||filename});
    await expect(attached.getByRole('link',{name:'Consulter l’original'})).toHaveAttribute('href',selectedOriginal);
    await expect(attached.getByText('Justification',{exact:true})).toBeVisible();
    await expect(attached.getByText('Page 2 · Bloc '+block.blockId,{exact:true})).toBeVisible();
    await attached.getByRole('link',{name:'Ouvrir la fiche source'}).click();
    await expect(panel.getByRole('listitem')).toHaveCount(5);
    console.log('Rattachements Chrome : création dans les cinq niveaux, doublon visible, passage consultable et navigation source ⇄ notion.');
  }finally{await context.close();await browser.close();}
}

const fixture=await createFixture();
await initialChecks(fixture);
if(process.env.KNOWLEDGE_ACCEPTANCE_API_ONLY==='1'){
  for(const target of fixture.targets)await json(fixture.path,201,'POST',{target,role:target.kind==='notion'?'justification':'primary',
    ...(target.kind==='notion'?{reference:{blockId:fixture.block.blockId}}:{})});
}else await browserChecks(fixture);
await persistedChecks(fixture);
