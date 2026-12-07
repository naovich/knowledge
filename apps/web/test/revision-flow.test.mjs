import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { chromium } from '@playwright/test';
import { buildApi } from '../../api/src/server.ts';

const here=dirname(fileURLToPath(import.meta.url));
const dist=join(here,'..','dist');
const localHeaders={host:'127.0.0.1:undefined'};

function mime(path){return ({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}[extname(path)]??'application/octet-stream');}

async function seed(app){
  const call=(method,url,payload)=>app.inject({method,url,headers:{...localHeaders,...(payload===undefined?{}:{'content-type':'application/json'})},
    ...(payload===undefined?{}:{payload:JSON.stringify(payload)})});
  const domain=(await call('POST','/api/domains',{name:'Sciences synthétiques'})).json().domain;
  async function course(name,answers){
    const value=(await call('POST',`/api/domains/${domain.id}/courses`,{name,level:'beginner'})).json().course;
    if(!answers.length)return {course:value,notions:[]};
    const structure=`/api/domains/${domain.id}/courses/${value.id}/structure`;
    const module=(await call('POST',structure,{kind:'module',parentId:value.id,name:'Module'})).json().node;
    const chapter=(await call('POST',structure,{kind:'chapter',parentId:module.id,name:'Chapitre'})).json().node;
    const section=(await call('POST',structure,{kind:'section',parentId:chapter.id,name:'Lois'})).json().node;
    const endpoint=`/api/domains/${domain.id}/courses/${value.id}/sections/${section.id}/notions`;
    const notions=[];
    for(const [name,definition] of answers){
      const bare=(await call('POST',endpoint,{name})).json().notion;
      notions.push((await call('PATCH',`${endpoint}/${bare.id}`,{expectedRevision:bare.revision,title:name,definition})).json().notion);
    }
    return {course:value,notions};
  }
  const optics=await course('Optique locale',[
    ['Loi de la réflexion','L’angle réfléchi est égal à l’angle incident.'],
    ['Réfraction','La lumière change de direction entre deux milieux.'],
  ]);
  const mechanics=await course('Mécanique locale',[['Vitesse','Variation de position par unité de temps.']]);
  const empty=await course('Cours sans carte',[]);
  return {domain,optics,mechanics,empty};
}

async function fixture(t){
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-revision-browser-'));
  const app=await buildApi({dataDir,s1Port:1,webPort:5173,s2Mode:'off'});
  await app.ready();
  const records=await seed(app);
  const macChrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath=process.env.KNOWLEDGE_CHROME_EXECUTABLE_PATH??(existsSync(macChrome)?macChrome:undefined);
  const channel=process.env.KNOWLEDGE_CHROME_CHANNEL;
  let browser;
  try{browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:channel?{channel}:{})});}
  catch(error){
    if(error instanceof Error&&/MachPortRendezvousServer|Permission denied|kill EPERM/u.test(error.message)){
      t.skip('Chrome/Chromium ne peut pas ouvrir son canal local dans ce bac à sable macOS.');
      await app.close();await rm(dataDir,{recursive:true,force:true});return null;
    }
    throw error;
  }
  t.after(async()=>{await browser.close();await app.close();await rm(dataDir,{recursive:true,force:true});});
  const page=await browser.newPage();
  await page.route('http://127.0.0.1:41731/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname.startsWith('/api/')){
      const payload=request.postData();
      const contentType=await request.headerValue('content-type');
      const response=await app.inject({method:request.method(),url:url.pathname+url.search,
        headers:{...localHeaders,...(payload===null?{}:{'content-type':contentType??'application/json'})},
        ...(payload===null?{}:{payload})});
      await route.fulfill({status:response.statusCode,headers:{'content-type':String(response.headers['content-type']??'application/json')},body:response.body});return;
    }
    const relative=url.pathname.startsWith('/assets/')?url.pathname.slice(1):'index.html';
    const asset=normalize(join(dist,relative));
    if(!asset.startsWith(dist))throw new Error('Invalid asset path.');
    await route.fulfill({status:200,contentType:mime(asset),body:await readFile(asset)});
  });
  return {app,page,origin:'http://127.0.0.1:41731',records};
}

test('Chrome runs the real Fastify revision flow with recovery, fresh drafts, route resets and accessible focus',async t=>{
  const setup=await fixture(t);if(!setup)return;
  const {app,page,origin,records}=setup;
  const catalog=await app.inject({method:'GET',url:'/api/revision/materials',headers:localHeaders});
  assert.equal(catalog.statusCode,200);
  const studyCourse=catalog.json().courses.find(course=>course.id===records.optics.course.id);
  const [first,second]=studyCourse.notions.map(notion=>notion.name);
  assert.deepEqual(new Set([first,second]),new Set(['Loi de la réflexion','Réfraction']));
  const answers={'Loi de la réflexion':'L’angle réfléchi est égal à l’angle incident.',
    'Réfraction':'La lumière change de direction entre deux milieux.'};
  const writes=[];
  page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/api/revision/'))writes.push(new URL(request.url()).pathname);});

  await page.goto(origin+'/domains');
  await page.getByRole('button',{name:'Modifier le domaine'}).click();
  await page.locator('a[href="/revision?courseId='+records.optics.course.id+'"]').click();
  await page.getByRole('heading',{name:'Révision',exact:true}).waitFor();
  assert.match(page.url(),new RegExp(`courseId=${records.optics.course.id}`));
  assert.equal(await page.locator('#revision-course').inputValue(),records.optics.course.id);
  assert.equal(writes.length,0,'opening the route must remain passive');

  const available=page.getByRole('group',{name:'Notions disponibles'});
  await available.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await available.getByRole('checkbox',{name:/Réfraction/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif'}).click();
  const start=page.getByRole('button',{name:'Démarrer',exact:true});
  await start.evaluate(button=>{button.click();button.click();});
  const firstPrompt=page.getByRole('heading',{name:first,exact:true});
  await firstPrompt.waitFor({timeout:8000});
  assert.equal(writes.filter(path=>path==='/api/revision/sessions').length,1,'double click must prepare only once');
  assert.equal(await firstPrompt.evaluate(node=>node===document.activeElement),true,'focus moves to the prompt');
  assert.equal(await page.getByText(answers[first],{exact:true}).count(),0);
  await page.getByRole('button',{name:'Afficher la réponse'}).click();
  const answerHeading=page.getByRole('heading',{name:'Réponse enregistrée'});
  assert.equal(await answerHeading.evaluate(node=>node===document.activeElement),true,'focus moves to the revealed answer');

  let loseAttemptResponse=true;
  await page.route('**/api/revision/sessions/*/attempts',async route=>{
    if(!loseAttemptResponse){await route.fallback();return;}
    loseAttemptResponse=false;
    const request=route.request(),url=new URL(request.url()),payload=request.postData();
    await app.inject({method:request.method(),url:url.pathname,headers:{...localHeaders,'content-type':'application/json'},payload:payload??''});
    await route.abort('failed');
  });
  await page.getByRole('button',{name:'Je m’en souvenais'}).click();
  await page.getByText(/L’état le plus récent a été relu/).waitFor();
  assert.equal(await page.getByRole('heading',{name:second,exact:true}).count(),0,'recovery must not reveal or advance to the next card');
  assert.equal(await page.getByRole('heading',{name:'Révision',exact:true}).evaluate(node=>node===document.activeElement),true,'focus returns to the dashboard');
  await page.getByRole('button',{name:/^Reprendre la session « Optique locale », créée/}).click();
  await page.getByRole('heading',{name:second,exact:true}).waitFor();

  await page.getByRole('button',{name:'Mettre en pause'}).click();
  await page.getByText('Session mise en pause. Tu peux la reprendre depuis les sessions ouvertes.').waitFor();
  assert.equal(await page.getByRole('heading',{name:'Récapitulatif'}).count(),0,'pause must close the stale recap');
  assert.equal(await available.getByRole('checkbox',{checked:true}).count(),0,'pause must clear the prior selection');
  await available.getByRole('checkbox',{name:/Loi de la réflexion/}).check();
  await page.getByRole('button',{name:'Voir le récapitulatif'}).click();
  await page.getByRole('button',{name:'Démarrer',exact:true}).click();
  await page.getByRole('heading',{name:'Loi de la réflexion',exact:true}).waitFor();
  const dashboard=await page.evaluate(()=>fetch('/api/revision/dashboard').then(response=>response.json()));
  assert.equal(dashboard.openSessions.length,2,'a fresh post-pause draft must create a distinct session');
  assert.notEqual(dashboard.openSessions[0].id,dashboard.openSessions[1].id);

  await page.getByRole('link',{name:'Révision',exact:true}).click();
  await page.getByRole('heading',{name:'Révision',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Loi de la réflexion'}).count(),0,'top navigation must clear the active turn');
  assert.equal(await page.getByRole('heading',{name:'Récapitulatif'}).count(),0,'top navigation must clear the recap');

  const interrupted=dashboard.openSessions.find(session=>session.status==='paused');
  assert(interrupted,'the original session is still paused');
  await page.getByRole('button',{name:new RegExp('^Reprendre.*'+interrupted.id.slice(0,8))}).click();
  await page.getByRole('heading',{name:second,exact:true}).waitFor();
  await page.getByRole('button',{name:'Afficher la réponse'}).click();
  await page.getByRole('button',{name:'À revoir',exact:true}).click();
  await page.getByText('Session terminée. Elle apparaît maintenant dans l’historique.').waitFor();
  await page.getByText('Voir le bilan',{exact:true}).click();
  await page.getByText('Cartes enregistrées : 2',{exact:true}).waitFor();
  await page.getByText('Retenues : 1',{exact:true}).waitFor();
  await page.getByText('À revoir : 1',{exact:true}).waitFor();

  await page.getByRole('link',{name:'Domaines',exact:true}).click();
  await page.getByRole('button',{name:'Modifier le domaine'}).click();
  await page.locator('a[href="/revision?courseId='+records.empty.course.id+'"]').click();
  await page.getByText(/Le cours demandé n’est pas disponible pour la révision/).waitFor();
  assert.equal(await page.locator('#revision-course').inputValue(),'','an unavailable course must not silently select another course');
});
