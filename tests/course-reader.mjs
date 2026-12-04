/* E4-US01 / E4-US03: disposable loopback browser/API acceptance, no media or external providers. */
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
  const payload=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(payload));
  return payload;
}

const {domain}=await json('/api/domains',201,'POST',{name:'Lecture '+suffix});
const coursePath='/api/domains/'+domain.id+'/courses';
const {course}=await json(coursePath,201,'POST',{name:'Découvrir les probabilités '+suffix,level:'beginner',goal:'Raisonner sous incertitude.'});
const emptyCourse=(await json(coursePath,201,'POST',{name:'Cours vide '+suffix,level:'beginner'})).course;
const base=coursePath+'/'+course.id;
const node=async (kind,parentId,name)=>(await json(base+'/structure',201,'POST',{kind,parentId,name})).node;
const later=await node('module',course.id,'Pour aller plus loin');
const early=await node('module',course.id,'Les bases');
await json(base+'/structure/order',200,'PATCH',{parentId:course.id,order:[early.id,later.id],expectedOrder:[later.id,early.id]});
const chapter=await node('chapter',early.id,'Probabilités conditionnelles');
const section=await node('section',chapter.id,'Cas simples');
const emptySection=await node('section',chapter.id,'Section vide');
const notionsPath=base+'/sections/'+section.id+'/notions';
const {notion}=await json(notionsPath,201,'POST',{name:'Théorème de Bayes'});
await json(notionsPath+'/'+notion.id,200,'PATCH',{
  expectedRevision:notion.revision,definition:'Mettre à jour une probabilité.',
  blocks:[{kind:'heading',text:'Formule'},{kind:'subheading',text:'Lecture des termes'},{kind:'list',items:['Avant observation','Après observation']},
    {kind:'example',text:'Une expérience imaginaire.'},{kind:'quote',text:'Un extrait de lecture.'}],
  sources:[{kind:'web',label:'Source de référence',url:'https://example.test/lecture',locator:'paragraphe 2'}],
});
const activity=async()=>{
  const {events}=await json('/api/learning-activity?limit=50',200);
  return events.filter(event=>event.target.domainId===domain.id&&event.target.courseId===course.id);
};
assert.deepEqual(await activity(),[],'Creation is not reading');
const {chromium,expect}=await import('@playwright/test');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext();
try{
  await context.route('**/*',route=>{
    const incoming=new URL(route.request().url()).origin;
    return incoming===web||incoming===api?route.continue():route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/domains');
  const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:domain.name,exact:true})});
  await card.getByRole('button',{name:'Modifier le domaine'}).click();
  const courseRow=card.getByRole('listitem').filter({has:page.getByRole('heading',{name:course.name,exact:true})});
  await courseRow.getByRole('link',{name:'Lire le cours'}).click();
  await expect(page.getByRole('heading',{name:course.name,exact:true})).toBeVisible();
  const outline=page.getByRole('navigation',{name:'Sommaire du cours'});
  const links=await outline.getByRole('link').allTextContents();
  assert.equal(links[0],'Module 1 : Les bases');
  assert.equal(links.at(-1),'Module 2 : Pour aller plus loin');
  assert.deepEqual(await activity(),[],'Opening a reader performs no implicit write');
  await page.getByRole('button',{name:'Marquer comme lu'}).click();
  await expect(page.getByText('Lecture notée. Cela ne mesure pas ta maîtrise.')).toBeVisible();
  assert.deepEqual((await activity()).map(e=>[e.kind,e.target.kind]),[['reading','course']]);

  await outline.getByRole('link',{name:'Section 1 : Cas simples'}).click();
  await page.getByRole('navigation',{name:'Notions de la section'}).getByRole('link',{name:notion.name}).click();
  const content=page.getByRole('article',{name:notion.name});
  await expect(content.getByRole('heading',{name:'Formule'})).toBeVisible();
  await expect(content.getByRole('heading',{name:'Lecture des termes'})).toBeVisible();
  await expect(content.getByRole('listitem').filter({hasText:'Après observation'})).toBeVisible();
  await expect(content.getByRole('link',{name:'Source de référence'})).toHaveAttribute('href','https://example.test/lecture');
  await expect(content.getByRole('link',{name:'Ouvrir l’éditeur de cette notion'})).toHaveAttribute('href',
    '/domains/'+domain.id+'/courses/'+course.id+'/sections/'+section.id+'/notions/'+notion.id);
  await content.getByRole('link',{name:'Se concentrer sur cette notion'}).click();
  await expect(page.getByRole('heading',{name:notion.name,exact:true,level:1})).toBeFocused();
  await expect(page.getByRole('navigation',{name:'Sommaire du cours'})).toHaveCount(0);
  await expect(page.getByRole('navigation',{name:'Notions de la section'})).toHaveCount(0);
  await expect(page.getByRole('navigation',{name:'Contexte de lecture'}).getByRole('link',{name:section.name,exact:true})).toBeVisible();
  assert.deepEqual((await activity()).map(e=>e.target.kind),['course'],'Selecting a notion or entering focus does not record mastery or reading');
  await page.getByRole('button',{name:'Marquer comme lu'}).click();
  await expect(page.getByText('Lecture notée. Cela ne mesure pas ta maîtrise.')).toBeVisible();
  const saved=await activity();
  assert.equal(saved[0].target.notionId,notion.id);
  assert(saved.every(event=>event.kind==='reading'));
  await page.reload();
  await expect(page.getByRole('heading',{name:notion.name,level:1})).toBeVisible();
  await page.getByRole('button',{name:'Marquer comme lu'}).click();
  await expect(page.getByText('Lecture notée. Cela ne mesure pas ta maîtrise.')).toBeVisible();
  assert.deepEqual(await activity(),saved,'Re-marking preserves the original read event');
  await page.getByRole('link',{name:'Quitter le mode focus'}).click();
  await expect(outline).toBeVisible();
  await outline.getByRole('link',{name:'Section 2 : Section vide'}).click();
  await expect(page.getByText('Cette section ne contient encore aucune notion.')).toBeVisible();
  assert(page.url().includes(emptySection.id));
  await page.goto(web+'/domains/'+domain.id+'/courses/'+emptyCourse.id+'/read');
  await expect(page.getByText('Ce cours ne contient encore aucun module.')).toBeVisible();
  console.log('Lecture Chrome : ordre du cours, contenu et sources, focus au clavier, reprise par URL, états vides et activité uniquement explicite.');
}finally{await context.close();await browser.close();}
