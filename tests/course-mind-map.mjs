/* E4-US06, use a disposable loopback Knowledge instance with real API and UI. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const suffix=randomUUID().slice(0,8);
async function json(path,want,method='GET',body){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const {domain}=await json('/api/domains',201,'POST',{name:'Carte '+suffix});
const base='/api/domains/'+domain.id+'/courses';
const {course}=await json(base,201,'POST',{name:'Écologie '+suffix,level:'beginner'});
const empty=(await json(base,201,'POST',{name:'Cours vide '+suffix,level:'beginner'})).course;
const structure=base+'/'+course.id+'/structure';
const node=async(kind,parentId,name)=>(await json(structure,201,'POST',{kind,parentId,name})).node;
const first=await node('module',course.id,'Un paysage');
const second=await node('module',course.id,'Un milieu');
await json(structure+'/order',200,'PATCH',{parentId:course.id,order:[second.id,first.id],expectedOrder:[first.id,second.id]});
const chapter=await node('chapter',first.id,'Climat');
const section=await node('section',chapter.id,'Saisons');
const notions=base+'/'+course.id+'/sections/'+section.id+'/notions';
const {notion}=await json(notions,201,'POST',{name:'Cycle annuel'});
const bare=(await json(notions,201,'POST',{name:'Notion sans titres'})).notion;
await json(notions+'/'+notion.id,200,'PATCH',{expectedRevision:notion.revision,blocks:[
  {kind:'subheading',text:'Avant le premier titre'},
  {kind:'heading',text:'Causes'},
  {kind:'paragraph',text:'Ce paragraphe ne devient pas un nouveau nœud.'},
  {kind:'subheading',text:'Inclinaison'},
  {kind:'heading',text:'Effets'},
]});

const {chromium,expect}=await import('@playwright/test');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext();
try{
  await context.route('**/*',route=>{
    const incoming=new URL(route.request().url()).origin;
    return incoming===web||incoming===api?route.continue():route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(timeout);
  const route=web+'/domains/'+domain.id+'/courses/'+course.id+'/read';
  await page.goto(route);
  await page.getByRole('link',{name:'Consulter la carte mentale du cours'}).click();
  await expect(page.getByRole('heading',{name:course.name,level:1})).toBeFocused();
  const contextNav=page.getByRole('navigation',{name:'Contexte de lecture'});
  await expect(contextNav.getByText(domain.name,{exact:true})).toBeVisible();
  const branches=page.getByRole('group',{name:'Idées et sous-idées'});
  assert.deepEqual(await branches.getByRole('link').allTextContents(),['Un milieu','Un paysage','Climat','Saisons']);
  await page.getByRole('button',{name:'Vue en liste'}).click();
  await expect(page.getByRole('button',{name:'Vue en liste'})).toHaveAttribute('aria-pressed','true');
  await branches.getByRole('link',{name:'Saisons',exact:true}).click();
  await expect(contextNav.getByRole('link',{name:'Climat',exact:true})).toBeVisible();
  await branches.getByRole('link',{name:notion.name,exact:true}).click();
  await expect(page.getByRole('heading',{name:notion.name,level:1})).toBeVisible();
  await expect(branches.getByText('Ce paragraphe ne devient pas un nouveau nœud.')).toHaveCount(0);
  assert.deepEqual(await branches.getByRole('link').allTextContents(),['Avant le premier titre','Causes','Inclinaison','Effets']);
  await expect(branches.getByText('2.1 · Sous-titre',{exact:true})).toBeVisible();
  const returnToNotion=route+'?section='+section.id+'&notion='+notion.id;
  await expect(page.getByRole('link',{name:'Retour à la lecture'})).toHaveAttribute('href',new URL(returnToNotion).pathname+new URL(returnToNotion).search);
  await page.reload();
  await expect(branches.getByRole('link',{name:'Inclinaison',exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:820});
  await expect(page.getByRole('button',{name:'Vue en liste'})).toBeHidden();
  await expect(branches.getByRole('list').first()).toHaveCSS('display','block');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'No horizontal overflow in mobile list');
  await branches.getByRole('link',{name:'Inclinaison',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Inclinaison',exact:true})).toBeVisible();
  await expect(page.locator('#notion-reading-block-3')).toBeFocused();
  assert(page.url().endsWith('#notion-reading-block-3'));

  await page.goto(route+'?section='+section.id+'&notion='+bare.id+'&map=true');
  await expect(page.getByText('Cette notion ne contient encore aucun titre ni sous-titre à représenter.')).toBeVisible();
  await page.goto(web+'/domains/'+domain.id+'/courses/'+empty.id+'/read?map=true');
  await expect(page.getByText('Cet élément ne contient encore aucune branche à représenter.')).toBeVisible();
  const {events}=await json('/api/learning-activity?limit=50',200);
  assert(!events.some(event=>event.target.domainId===domain.id),'A map visit does not record progress');
  console.log('Carte mentale Chrome : ordre et titres réels, lien précis à la lecture, liste mobile sans débordement, états vides et aucune progression implicite.');
}finally{await context.close();await browser.close();}
