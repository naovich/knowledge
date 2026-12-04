/* E4-US08: desktop web acceptance against disposable loopback Knowledge data only. */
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
async function body(path,want,method='GET',data){
  const response=await fetch(api+path,{method,signal:AbortSignal.timeout(timeout),redirect:'error',
    ...(data===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(data)}),
  });
  const result=await response.json();
  assert.equal(response.status,want,method+' '+path+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
const {domain}=await body('/api/domains',201,'POST',{name:'Notes isolées '+suffix});
const courseRoot='/api/domains/'+domain.id+'/courses';
const {course}=await body(courseRoot,201,'POST',{name:'Biologie descriptive '+suffix,level:'beginner'});
const structure=courseRoot+'/'+course.id+'/structure';
const node=async (kind,parentId,name)=>(await body(structure,201,'POST',{kind,parentId,name})).node;
const module=await node('module',course.id,'Familles');
const chapter=await node('chapter',module.id,'Espèces');
const section=await node('section',chapter.id,'Oiseaux');
const {notion}=await body(courseRoot+'/'+course.id+'/sections/'+section.id+'/notions',201,'POST',{name:'Les plumes'});
const reader=courseRoot.replace(/^\/api/,'')+'/'+course.id+'/read';
const notionSearch=new URLSearchParams({section:section.id,notion:notion.id});
const notionUrl=web+reader+'?'+notionSearch;
const scope=(kind,id,sectionId)=>new URLSearchParams({kind,domainId:domain.id,courseId:course.id,id,...(sectionId?{sectionId}:{})});
const notionScope=scope('notion',notion.id,section.id),courseScope=scope('course',course.id);
const root='/api/study-notes';
const notes=async query=>(await body(root+'?'+query,200)).notes;
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
try{
  await session.route('**/*',route=>{
    try{if([api,web].includes(local(route.request().url())))return route.continue();}catch{/* block */}
    return route.abort();
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  const panel=page.getByRole('region',{name:'Notes personnelles'});
  async function open(){await panel.getByText('Prendre des notes',{exact:true}).click();}
  await page.goto(notionUrl);
  await expect(page.getByRole('heading',{name:notion.name,exact:true})).toBeVisible();
  await open();
  await expect(panel.getByText('Aucune note personnelle pour ce contenu.')).toBeVisible();
  await expect(panel.getByText(/Les notes restent liées à ce contenu/)).toContainText(notion.name);
  await panel.getByRole('button',{name:'Nouvelle note'}).click();
  const form=panel.getByRole('form',{name:'Créer une note personnelle'});
  await expect(form.getByRole('button',{name:'Créer la note'})).toBeDisabled();
  await form.getByLabel('Texte de la nouvelle note').fill('Observation privée synthétique.');
  await form.getByLabel('Mode de prise de note').selectOption('note');
  await form.getByRole('button',{name:'Créer la note'}).click();
  const field=panel.getByLabel('Texte de la note 1');
  await expect(field).toHaveValue('Observation privée synthétique.');
  const first=(await notes(notionScope))[0];
  assert.equal(first.mode,'note');assert.equal(first.target.id,notion.id);
  assert.deepEqual(await notes(courseScope),[]);
  assert.deepEqual(await notes(scope('section',section.id)),[]);

  const changed='  Réflexion conservée : réévaluer les observations.\nNouvelle ligne.  ';
  await field.fill(changed);
  await expect.poll(async()=>(await notes(notionScope))[0]?.text).toBe(changed);
  await expect(panel.getByText('Note enregistrée.',{exact:true})).toBeVisible();
  await page.reload();
  await open();
  await expect(field).toHaveValue(changed);

  const before=(await notes(notionScope))[0];
  await body(root+'/'+before.id+'?'+notionScope,200,'PATCH',{text:'Révision distante contrôlée',expectedRevision:before.revision});
  await field.fill('Réflexion locale après conflit');
  await expect(panel.getByRole('alert')).toContainText('Cette note a été modifiée ailleurs');
  await expect(field).toHaveValue('Réflexion locale après conflit');
  assert.equal((await notes(notionScope))[0].text,'Révision distante contrôlée');
  await panel.getByRole('button',{name:'Voir la version enregistrée'}).click();
  await expect(panel.getByText('Révision distante contrôlée',{exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Réappliquer mon texte'}).click();
  await expect.poll(async()=>(await notes(notionScope))[0]?.text).toBe('Réflexion locale après conflit');

  await page.getByRole('navigation',{name:'Contexte de lecture'}).getByRole('link',{name:course.name,exact:true}).click();
  await expect(page).toHaveURL(web+reader);
  await open();
  await expect(panel.getByText('Aucune note personnelle pour ce contenu.')).toBeVisible();
  assert.deepEqual(await notes(courseScope),[]);
  assert.equal((await notes(notionScope))[0].text,'Réflexion locale après conflit');
  console.log('Chrome study notes: scoped creation, autosave preserves text, reload, stale conflict and deliberate reapply, no write to another context.');
}finally{await session.close();await browser.close();}
