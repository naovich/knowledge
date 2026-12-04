/* Extended E13-US07 history; run with disposable loopback Knowledge data only. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

function loopback(value){
  const u=new URL(value);
  assert(u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)&&!u.username&&!u.password);
  return u.origin;
}
const web=loopback(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
const api=loopback(process.env.KNOWLEDGE_API_ORIGIN??'http://127.0.0.1:4320');
const timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const suffix=randomUUID().slice(0,8);
const history='/api/activity-history';
async function request(path,data,method='POST',status=201){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)})});
  const body=await response.json();assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(body));return body;
}

const {domain}=await request('/api/domains',{name:'Histoire de test '+suffix});
const courses='/api/domains/'+domain.id+'/courses';
const {course}=await request(courses,{name:'Mémoire de test '+suffix,level:'beginner'});
const base=courses+'/'+course.id;
const node=async(kind,parentId,name)=>(await request(base+'/structure',{kind,parentId,name})).node;
const module=await node('module',course.id,'Initiation');
const chapter=await node('chapter',module.id,'Propositions');
const section=await node('section',chapter.id,'Raisonnement');
const {notion}=await request(base+'/sections/'+section.id+'/notions',{name:'Notion de test '+suffix});
const context='Atelier sources '+suffix, sourceTitle='Fiche fictive '+suffix;
const noteText='NOTE SYNTHÉTIQUE CONFIDENTIELLE '+suffix, sourceText='SOURCE SYNTHÉTIQUE '+suffix;
await request('/api/learning-activity',{target:{kind:'course',domainId:domain.id,courseId:course.id}});
const reader=base.replace(/^\/api/u,'')+'/read';
const notionSearch=new URLSearchParams({section:section.id,notion:notion.id});

const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(loopback(route.request().url())))return route.continue();}catch{/* no external navigation */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+reader+'?'+notionSearch);
  const notes=page.getByRole('region',{name:'Notes personnelles'});
  await notes.getByText('Prendre des notes',{exact:true}).click();
  await notes.getByRole('button',{name:'Nouvelle note'}).click();
  await notes.getByLabel('Texte de la nouvelle note').fill(noteText);
  await notes.getByRole('button',{name:'Créer la note',exact:true}).click();
  await expect(notes.getByText('Note créée.',{exact:true})).toBeVisible();

  await page.goto(web+'/sources?'+new URLSearchParams({context}));
  await page.getByRole('button',{name:'Texte brut',exact:true}).click();
  await page.getByLabel('Titre du texte').fill(sourceTitle);
  await page.getByLabel('Texte à importer').fill(sourceText);
  await page.getByRole('button',{name:'Importer le texte'}).click();
  await expect(page.getByRole('heading',{name:sourceTitle,exact:true})).toBeVisible({timeout});

  const after=(await request(history,undefined,'GET',200)).events;
  const mine=after.filter(event=>[course.name,notion.name,sourceTitle].includes(event.title));
  assert.deepEqual(mine.map(event=>event.kind),['source_import','study_note','reading']);
  assert(!JSON.stringify(mine).includes(noteText)&&!JSON.stringify(mine).includes(sourceText));
  assert.deepEqual((await request(history,undefined,'GET',200)).unavailableKinds,['assessment']);
  const note=mine[1],source=mine[0];
  const target={domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id};
  const {plan}=await request('/api/study-reviews',{target,dueDate:'2027-01-02',reason:'objectif'});
  const revisionHistory=history+'?kind=revision';
  const revisionsBefore=(await request(revisionHistory,undefined,'GET',200)).events;
  assert(!revisionsBefore.some(event=>event.planId===plan.id),'Planning never creates a revision event');
  await request('/api/study-reviews/'+plan.id+'/session',{expectedRevision:plan.revision,assessment:'again',nextDueDate:'2027-01-03'},'POST',200);
  const revisions=(await request(revisionHistory,undefined,'GET',200)).events;
  const revision=revisions.find(event=>event.planId===plan.id);
  assert(revision?.available&&revision.assessment==='again');
  const complete=(await request(history,undefined,'GET',200)).events;
  assert(complete.some(event=>event.id===revision.id),'Global history includes actual revision');
  await page.goto(web+'/workspace');
  await page.getByRole('link',{name:'Historique d’activité'}).click();
  await expect(page.getByRole('heading',{name:'Historique d’activité'})).toBeVisible();
  const timeline=page.getByRole('list',{name:'Activités consignées'});
  for(const event of [...mine,revision]){
    const row=timeline.getByRole('listitem').filter({has:page.getByRole('heading',{name:event.title,exact:true})});
    await expect(row.locator('time[datetime='+JSON.stringify(event.occurredAt)+']')).toBeVisible();
  }
  await expect(page.getByText(noteText,{exact:true})).toHaveCount(0);
  await expect(page.getByText(sourceText,{exact:true})).toHaveCount(0);
  await expect(page.getByText(/évaluations ne sont pas encore suivies/)).toBeVisible();
  const filter=page.getByRole('combobox',{name:'Type d’activité'});
  await filter.selectOption('revision');
  assert.equal(new URL(page.url()).searchParams.get('kind'),'revision');
  await expect(page.getByRole('heading',{name:'Révisions manuelles'})).toBeVisible();
  await expect(timeline.getByRole('heading',{name:sourceTitle})).toHaveCount(0);
  const revisionRow=timeline.getByRole('listitem').filter({has:page.getByRole('heading',{name:notion.name,exact:true})});
  await expect(revisionRow.getByText('Auto-déclaration : À revoir. Ce n’est pas une évaluation.')).toBeVisible();
  await expect(revisionRow.locator('time').last()).toHaveAttribute('datetime','2027-01-03');
  await expect(revisionRow.locator('time').last()).toHaveText('03/01/2027');
  const revisionLink=revisionRow.getByRole('link',{name:'Ouvrir la notion '+notion.name});
  await expect(revisionLink).toHaveAttribute('href',reader+'?'+notionSearch);
  await revisionLink.click();
  await expect(page.getByRole('heading',{name:notion.name,exact:true}).first()).toBeVisible();
  await page.goBack();

  await filter.selectOption('study_note');
  assert.equal(new URL(page.url()).searchParams.get('kind'),'study_note');
  await expect(timeline.getByRole('heading',{name:sourceTitle})).toHaveCount(0);
  const noteLink=timeline.getByRole('link',{name:'Ouvrir la note sur '+notion.name});
  const noteURL=reader+'?'+new URLSearchParams({section:section.id,notion:notion.id,note:note.noteId});
  await expect(noteLink).toHaveAttribute('href',noteURL);await noteLink.click();
  const noteCard=page.locator('#study-note-'+note.noteId);
  await expect(noteCard).toBeFocused();
  await expect(noteCard.getByRole('textbox')).toHaveValue(noteText);
  await page.goBack();

  await filter.selectOption('source_import');
  const sourceLink=timeline.getByRole('link',{name:'Ouvrir la source '+sourceTitle});
  const sourceURL='/sources/'+source.target.sourceId+'?'+new URLSearchParams({context});
  await expect(sourceLink).toHaveAttribute('href',sourceURL);await sourceLink.click();
  await expect(page.getByRole('heading',{name:sourceTitle})).toBeVisible();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.deepEqual((await request(history,undefined,'GET',200)).events,complete,'Browsing active links and filters is passive');
  console.log('Chrome 390px : lecture explicite, note, import et séance manuelle réels, dates, filtres, note exacte, navigation et aucune nouvelle trace passive.');
}finally{await session.close();await browser.close();}
