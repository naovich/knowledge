/* E13-US06 baseline: run only against a fresh disposable loopback Knowledge instance. */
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
const initial=await json('/api/dashboard',200);
assert.equal(initial.workspace.revision,0,'The dashboard test requires a fresh disposable workspace.');
assert.equal((await json('/api/domains',200)).domains.length,0,'The dashboard test requires a fresh domain store.');
assert.deepEqual(initial.recentCourses,[]);
assert.equal(initial.suggestion.kind,'create_domain');

const {chromium,expect}=await import('@playwright/test');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const context=await browser.newContext();
try{
  await context.route('**/*',route=>{
    const incoming=new URL(route.request().url()).origin;
    return incoming===web||incoming===api?route.continue():route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/workspace');
  await page.getByRole('link',{name:'Voir le tableau de bord personnel'}).click();
  await expect(page.getByRole('heading',{name:'Tableau de bord personnel'})).toBeFocused();
  await expect(page.getByText('Aucune lecture marquée pour le moment.')).toBeVisible();
  await expect(page.getByRole('link',{name:'Créer un domaine'})).toHaveAttribute('href','/domains');
  await expect(page.getByText('Valeurs par défaut',{exact:false})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Révisions : indisponible'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Fragilités : indisponible'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Progression : indisponible'})).toBeVisible();

  const {domain}=await json('/api/domains',201,'POST',{name:'Science '+suffix});
  const name='Plan d’étude '+suffix;
  await json('/api/workspace',200,'PATCH',{
    name,expectedRevision:0,startingLevel:'intermediate',goals:['exam'],initialDomainIds:[domain.id],formats:['text'],pace:'regular',
  });
  const courses='/api/domains/'+domain.id+'/courses';
  const {course}=await json(courses,201,'POST',{name:'Astronomie '+suffix,level:'beginner'});
  const unread=(await json(courses,201,'POST',{name:'Cours non lu '+suffix,level:'beginner'})).course;
  const structure=courses+'/'+course.id+'/structure';
  const node=async (kind,parentId,name)=>(await json(structure,201,'POST',{kind,parentId,name})).node;
  const module=await node('module',course.id,'Exploration');
  const chapter=await node('chapter',module.id,'Étoiles');
  const section=await node('section',chapter.id,'Soleil');
  const {notion}=await json(courses+'/'+course.id+'/sections/'+section.id+'/notions',201,'POST',{name:'Fusion'});
  await json('/api/learning-activity',201,'POST',{target:{kind:'course',domainId:domain.id,courseId:course.id}});
  await json('/api/learning-activity',201,'POST',{target:{kind:'notion',domainId:domain.id,courseId:course.id,sectionId:section.id,notionId:notion.id}});
  const recorded=await json('/api/dashboard',200);
  assert.equal(recorded.workspace.name,name);
  assert.equal(recorded.recentCourses.length,1);
  assert.equal(recorded.recentCourses[0].lastReadTarget.notionId,notion.id);
  await page.reload();
  const recent=page.getByRole('region',{name:'Cours récents'});
  await expect(recent.getByRole('heading',{name:course.name})).toBeVisible();
  await expect(recent.getByRole('heading',{name:unread.name})).toHaveCount(0);
  await expect(recent.getByText('Notion marquée comme lue',{exact:false})).toBeVisible();
  const resume=recent.getByRole('link',{name:'Reprendre '+course.name});
  const target='/domains/'+domain.id+'/courses/'+course.id+'/read?section='+section.id+'&notion='+notion.id;
  await expect(resume).toHaveAttribute('href',target);
  await expect(page.getByRole('region',{name:'Mes préférences'}).getByText('Préparer un examen',{exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Que faire maintenant ?'}).getByText(recorded.suggestion.message,{exact:true})).toBeVisible();
  await resume.click();
  await expect(page.getByRole('article',{name:notion.name})).toBeVisible();
  await page.goto(web+'/dashboard');
  await page.getByRole('link',{name:'Modifier les préférences dans Mon espace'}).click();
  await page.getByRole('checkbox',{name:'Préparer un examen'}).uncheck();
  await page.getByRole('checkbox',{name:'Réaliser un projet'}).check();
  await expect.poll(async()=>(await json('/api/workspace',200)).workspace.goals).toEqual(['project']);
  await page.getByRole('link',{name:'Voir le tableau de bord personnel'}).click();
  const updated=await json('/api/dashboard',200);
  assert.notEqual(updated.suggestion.message,recorded.suggestion.message);
  await expect(page.getByRole('region',{name:'Que faire maintenant ?'}).getByText(updated.suggestion.message,{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Voir mon historique'})).toHaveAttribute('href','/learning-activity');
  console.log('Tableau de bord Chrome : vraie reprise de lecture, paramètres enregistrés, conseil recalculé et sections non mesurées explicitement indisponibles.');
}finally{await context.close();await browser.close();}
