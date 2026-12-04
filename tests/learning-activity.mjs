/* E13-US07 baseline: run against disposable Knowledge loopback data only. */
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
const eventsPath='/api/learning-activity';
async function body(path,want,method='GET',data){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const {domain}=await body('/api/domains',201,'POST',{name:'Historique isolé '+suffix});
const courseRoot='/api/domains/'+domain.id+'/courses';
const {course}=await body(courseRoot,201,'POST',{name:'Cours à relire '+suffix,level:'beginner'});
const structure=courseRoot+'/'+course.id+'/structure';
const node=async (kind,parentId,name)=>(await body(structure,201,'POST',{kind,parentId,name})).node;
const module=await node('module',course.id,'Familles');
const chapter=await node('chapter',module.id,'Espèces');
const section=await node('section',chapter.id,'Oiseaux');
const {notion}=await body(courseRoot+'/'+course.id+'/sections/'+section.id+'/notions',201,'POST',{name:'Notion à retrouver '+suffix});
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(local(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const initial=(await body(eventsPath,200)).events;
  const getPattern=url=>url.pathname==='/api/activity-history'&&url.searchParams.get('limit')==='50'&&url.searchParams.get('kind')==='reading';
  if(initial.length){
    // Full suite may already have recorded readings in the disposable workspace.
    // The following branch isolates only the empty-state UI; lifecycle below stays real.
    await page.route(getPattern,route=>route.fulfill({json:{events:[],truncated:false,partialKinds:[],unavailableKinds:['assessment','revision']}}),{times:1});
  }
  await page.goto(web+'/learning-activity?kind=reading');
  await expect(page.getByRole('heading',{name:'Historique d’activité'})).toBeVisible();
  await expect(page.getByText('Aucune lecture enregistrée pour le moment.')).toBeVisible();
  await expect(page.getByRole('link',{name:'Choisir un cours à lire'})).toHaveAttribute('href','/domains');
  await expect(page.getByText(/évaluations et les révisions ne sont pas encore suivies/)).toBeVisible();
  assert.deepEqual((await body(eventsPath,200)).events,initial,'Opening history must not record a reading');

  const target={domainId:domain.id,courseId:course.id};
  await body(eventsPath,201,'POST',{target:{kind:'course',...target}});
  await body(eventsPath,201,'POST',{target:{kind:'notion',...target,sectionId:section.id,notionId:notion.id}});
  // One local simulated HTTP error exercises recovery without external traffic.
  await page.route(getPattern,route=>route.fulfill({status:503,json:{error:{code:'TEST',message:'Erreur temporaire'}}}),{times:1});
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Impossible de charger');
  await page.getByRole('button',{name:'Réessayer'}).click();

  const rows=page.getByRole('list',{name:'Lectures consignées'});
  const courseLink=rows.getByRole('link',{name:'Reprendre la lecture de '+course.name});
  const notionLink=rows.getByRole('link',{name:'Reprendre la lecture de '+notion.name});
  const reader=courseRoot.replace(/^\/api/,'')+'/'+course.id+'/read';
  await expect(courseLink).toHaveAttribute('href',reader);
  await expect(notionLink).toHaveAttribute('href',reader+'?'+new URLSearchParams({section:section.id,notion:notion.id}));
  const current=(await body(eventsPath,200)).events;
  const mine=current.filter(event=>event.target.courseId===course.id);
  assert.deepEqual(mine.map(event=>event.title).sort(),[notion.name,course.name].sort());
  assert(Date.parse(mine[0].occurredAt)>=Date.parse(mine[1].occurredAt),'Newest reading must come first');
  const displayed=await rows.getByRole('heading').allTextContents();
  assert.deepEqual(displayed.filter(title=>title===notion.name||title===course.name),mine.map(event=>event.title));
  const times=await rows.locator('time').evaluateAll(elements=>elements.map(element=>element.getAttribute('datetime')));
  for(const event of mine)assert(times.includes(event.occurredAt));
  await page.reload();
  await expect(notionLink).toBeVisible();
  assert.deepEqual((await body(eventsPath,200)).events,current,'Reload must not record any reading');
  if(process.env.KNOWLEDGE_TEST_READER_LINK==='1'){
    // Enable in integration only once the independently developed reader is registered.
    await notionLink.click();
    await expect(page).toHaveURL(web+reader+'?'+new URLSearchParams({section:section.id,notion:notion.id}));
    await expect(page.getByText(notion.name,{exact:true}).first()).toBeVisible();
    assert.deepEqual((await body(eventsPath,200)).events,current,'Opening the reading link is not explicit marking');
  }
  console.log('Chrome learning activity: empty CTA, real explicit events, exact resume URLs/dates, failure recovery, no passive tracking.');
}finally{await session.close();await browser.close();}
