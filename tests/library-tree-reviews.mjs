/* E1-US21 local E7 projection; use disposable loopback Knowledge data only. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const u=new URL(value);assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const suffix=randomUUID().slice(0,8),now=new Date(Date.now()+60*86_400_000);
now.setUTCHours(1,0,0,0); // Los Angeles civil date remains the previous day.
const day=delta=>new Date(now.valueOf()+delta*86_400_000).toISOString().slice(0,10);
async function request(path,data,status=data===undefined?200:201){
  const response=await fetch(api+path,{method:data===undefined?'GET':'POST',signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)})});
  const body=await response.json();assert.equal(response.status,status,JSON.stringify(body));return body;
}
async function create(tag){
  const {domain}=await request('/api/domains',{name:tag+' '+suffix});
  const courses='/api/domains/'+domain.id+'/courses';
  const {course}=await request(courses,{name:'Cours homonyme',level:'beginner'});
  const root=courses+'/'+course.id;
  const node=async(kind,parentId,name)=>(await request(root+'/structure',{kind,parentId,name})).node;
  const module=await node('module',course.id,'Module '+tag);
  const chapter=await node('chapter',module.id,'Chapitre '+tag);
  const section=await node('section',chapter.id,'Section '+tag);
  const newNotion=async name=>(await request(root+'/sections/'+section.id+'/notions',{name})).notion;
  const notion=await newNotion('Notion homonyme');
  const identity=notionId=>({domainId:domain.id,courseId:course.id,sectionId:section.id,notionId});
  return {domain,course,module,chapter,section,notion,newNotion,identity,reader:root.slice(4)+'/read'};
}
const a=await create('Nord'),b=await create('Sud');
const plans='/api/study-reviews', add=(target,dueDate)=>request(plans,{target,dueDate,reason:'echeance'});
await add(a.identity(a.notion.id),day(-2));
await add(b.identity(b.notion.id),day(-1));
const future=await a.newNotion('Prévue demain');await add(a.identity(future.id),day(0));
const unavailable=await a.newNotion('Plan indisponible');
const {plan:inactive}=await add(a.identity(unavailable.id),day(-3));
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'});
try{
  const writes=[];let fail=false;
  await session.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(![web,api].includes(u.origin))return route.abort();
    if(!['GET','HEAD'].includes(req.method()))writes.push(u.pathname);
    if(u.pathname===plans){
      if(fail)return route.fulfill({status:503,json:{error:{code:'TEST_UNAVAILABLE'}}});
      const response=await route.fetch();
      const body=await response.json();
      // The pilot has no mutation to remove this entity; apply the server stale-target
      // flag to a real plan and ensure this browser layer does not render it.
      return route.fulfill({response,json:{...body,plans:body.plans.map(value=>value.id===inactive.id?{...value,available:false}:value)}});
    }
    return route.continue();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);await page.clock.setFixedTime(now);
  await page.goto(web+'/library-tree');
  await page.getByRole('link',{name:'Notions à revoir',exact:true}).click();
  assert.equal(new URL(page.url()).hash,'#notions-a-revoir');
  const panel=page.getByRole('region',{name:'Notions à revoir',exact:true});
  await expect(panel.getByText(/fragilité n’est pas évaluée/)).toBeVisible();
  const list=panel.getByRole('list',{name:'Révisions dues dans cet arbre'});
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const north=list.getByRole('listitem').filter({hasText:'Section Nord'});
  const south=list.getByRole('listitem').filter({hasText:'Section Sud'});
  await expect(north.getByText('En retard',{exact:true})).toBeVisible();
  await expect(south.getByText('Aujourd’hui',{exact:true})).toBeVisible();
  await expect(north.getByText(/Module Nord › Chapitre Nord › Section Nord/)).toBeVisible();
  for(const name of ['Prévue demain','Plan indisponible'])await expect(panel.getByRole('heading',{name})).toHaveCount(0);

  const course=new URLSearchParams({domainId:a.domain.id,courseId:a.course.id});
  for(const query of [new URLSearchParams({domainId:a.domain.id}),course,new URLSearchParams({...Object.fromEntries(course),nodeId:a.section.id})]){
    await page.goto(web+'/library-tree?'+query);
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(south).toHaveCount(0);
    await expect(north.getByText(new RegExp(a.domain.name+' › Cours homonyme › Module Nord › Chapitre Nord › Section Nord'))).toBeVisible();
  }
  const link=north.getByRole('link',{name:/Ouvrir Notion homonyme dans Nord/});
  await expect(link).toHaveAttribute('href',a.reader+'?'+new URLSearchParams({section:a.section.id,notion:a.notion.id}));
  await link.click();
  await expect(page.getByRole('heading',{name:a.notion.name,exact:true}).first()).toBeVisible();
  await page.goBack();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);

  const {domain:empty}=await request('/api/domains',{name:'Vide '+suffix});
  await page.goto(web+'/library-tree?'+new URLSearchParams({domainId:empty.id}));
  await expect(panel.getByText(/Aucune révision due/)).toBeVisible();
  fail=true;await page.reload();
  await expect(panel.getByRole('alert')).toContainText('Impossible de vérifier les échéances');
  fail=false;await panel.getByRole('button',{name:'Réessayer les échéances'}).click();
  await expect(panel.getByText(/Aucune révision due/)).toBeVisible();
  assert.deepEqual(writes,[],'The library projection makes no browser mutation');
  console.log('E1-US21 : Chrome 390 px, vrai planning E7, tri et jour local, contexte hiérarchique, cibles exactes, fragilité inconnue, lecture seule.');
}finally{await session.close();await browser.close();}
