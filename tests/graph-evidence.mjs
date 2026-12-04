/* E12-US07: explicit relation evidence versus notion references. Local synthetic records only. */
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
async function request(path,status=200,body){
  const response=await fetch(api+path,{signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:body instanceof FormData?{method:'POST',body}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  return data;
}
const {domain}=await request('/api/domains',201,{name:'Sources de graphe '+suffix});
const base='/api/domains/'+domain.id+'/courses';
const {course}=await request(base,201,{name:'Provenance',level:'beginner'});
const courseRoot=base+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(courseRoot+'/structure',201,{kind,parentId,name})).node;
const module=await node('module',course.id,'Module');
const chapter=await node('chapter',module.id,'Chapitre');
const section=await node('section',chapter.id,'Section contrôlée');
const notionRoot=courseRoot+'/sections/'+section.id+'/notions';
const {notion:a}=await request(notionRoot,201,{name:'Première notion',sources:[
  {kind:'book',label:'Livre indiqué',url:api+'/api/health#edition',locator:'Chapitre de référence'},
  {kind:'ai',label:'Origine IA explicitement enregistrée'}
]});
const {notion:b}=await request(notionRoot,201,{name:'Seconde notion'});
const identity=id=>({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:id});
const {relation}=await request(notionRoot+'/'+a.id+'/typed-relations',201,{target:identity(b.id),type:'source',rationale:'Raison saisie manuellement.'});
const form=new FormData();
const filename='preuve-synthetique-'+suffix+'.pdf';
form.set('file',new Blob([makePdf()],{type:'application/pdf'}),filename);
const {source}=await request('/api/sources',201,form);
const block=source.prepared?.blocks.find(row=>row.sourceRef?.page===2);
assert(block?.blockId,'S1 must prepare a real or deterministic synthetic PDF in this test');
await request('/api/sources/'+source.id+'/attachments',201,{
  target:{kind:'notion',domainId:domain.id,courseId:course.id,sectionId:section.id,id:a.id},
  role:'justification',reference:{blockId:block.blockId},
});
const direct='/api/typed-relations/'+relation.id+'/evidence';
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
const writes=[];
let attachmentFailure=false;
await session.route('**/*',route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==web&&u.origin!==api)return route.abort();
  if(req.method()!=='GET'&&req.method()!=='HEAD')writes.push({path:u.pathname,body:req.postDataJSON()});
  if(attachmentFailure&&u.pathname==='/api/source-attachments')return route.fulfill({status:503,json:{error:{code:'TEST'}}});
  return route.continue();
});
const page=await session.newPage();
page.setDefaultTimeout(timeout);
const panel=()=>page.getByRole('region',{name:'Sources de la notion sélectionnée'});
const edges=()=>page.getByRole('region',{name:'Relations et justifications'});
const list=()=>page.getByRole('list',{name:'Notions représentées'});
try{
  await page.goto(web+'/knowledge-graph?'+new URLSearchParams(identity(a.id)));
  await expect(panel()).toContainText('ne constituent pas une preuve de chacune de ses relations',{timeout});
  await expect(panel()).toContainText('Justification',{timeout});
  await expect(panel()).toContainText('Bloc '+block.blockId,{timeout});
  await expect(panel().getByRole('link',{name:'Page 2 de l’original'})).toHaveAttribute('href','/api/sources/'+source.id+'/original#page=2',{timeout});
  await expect(panel().getByRole('link',{name:'Consulter la référence'})).toHaveAttribute('href',api+'/api/health#edition',{timeout});
  await expect(panel()).toContainText('Origine IA explicitement enregistrée',{timeout});
  assert.equal(await panel().getByRole('link',{name:'Consulter la référence'}).count(),1);
  await list().getByRole('button',{name:/Seconde notion/}).click();
  await expect(panel()).toContainText('Aucune source ni référence n’est enregistrée',{timeout});
  assert.equal(await panel().getByText(filename).count(),0);
  attachmentFailure=true;
  await list().getByRole('button',{name:/Première notion/}).click();
  await expect(panel().getByRole('alert')).toContainText('sources de la bibliothèque',{timeout});
  await expect(panel()).toContainText('Livre indiqué',{timeout});
  assert.equal(await panel().getByText('Aucune source ni référence',{exact:false}).count(),0);
  attachmentFailure=false;
  await panel().getByRole('button',{name:'Recharger les références'}).click();
  await expect(panel()).toContainText(filename,{timeout});
  assert.deepEqual(writes,[]);
  await edges().getByText('Sources justificatives de cette relation').click();
  await expect(edges()).toContainText('Aucune source ne justifie directement cette relation',{timeout});
  assert.equal(await edges().getByText(filename).count(),0);
  await edges().getByRole('button',{name:'Ajouter une source justificative'}).click();
  const attach=()=>edges().getByRole('form',{name:'Lier une source à cette relation'});
  await attach().getByLabel('Source de la bibliothèque').selectOption(source.id);
  await attach().getByLabel('Page ou bloc (facultatif)').selectOption('block:'+block.blockId);
  await attach().getByRole('button',{name:'Lier à la relation'}).click();
  await expect(edges().getByRole('list',{name:'Sources liées à cette relation'})).toContainText(filename,{timeout});
  await expect(edges()).toContainText('Raison saisie manuellement.',{timeout});
  await expect(edges().getByRole('link',{name:'Page 2 de l’original'})).toHaveAttribute('href','/api/sources/'+source.id+'/original#page=2',{timeout});
  assert.deepEqual(writes,[{path:direct,body:{sourceId:source.id,reference:{page:2,blockId:block.blockId}}}]);
  await page.reload();
  await edges().getByText('Sources justificatives de cette relation').click();
  await expect(edges().getByRole('list',{name:'Sources liées à cette relation'})).toContainText(filename,{timeout});
  assert.equal((await request(direct)).evidence.length,1);
  console.log('E12-US07: références de notion distinctes des preuves de relation, état indisponible, lien PDF exact, ajout explicite et persistance.');
}finally{await browser.close();}
