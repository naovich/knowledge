/* E4-US02: real browser and local API, synthetic curriculum and disposable data. */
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
const {domain}=await body('/api/domains',201,'POST',{name:'Fiches artificielles '+suffix});
const courseRoot='/api/domains/'+domain.id+'/courses';
const {course}=await body(courseRoot,201,'POST',{name:'Anatomie descriptive '+suffix,level:'beginner'});
const structure=courseRoot+'/'+course.id+'/structure';
const node=async (kind,parentId,name)=>(await body(structure,201,'POST',{kind,parentId,name})).node;
const module=await node('module',course.id,'Familles');
const chapter=await node('chapter',module.id,'Espèces');
const section=await node('section',chapter.id,'Oiseaux');
const path=courseRoot+'/'+course.id+'/sections/'+section.id+'/notions';
const {notion}=await body(path,201,'POST',{
  name:'Les plumes',definition:'Description concise existante.',explanation:'Énoncé enregistré à étudier.',
  example:'Un exemple déjà saisi.',caution:'Un piège déjà saisi.',
  blocks:[{kind:'heading',text:'Caractéristiques principales'},{kind:'list',items:['Point A','Point B']},
    {kind:'example',text:'Une illustration conservée'},{kind:'caution',text:'Ordre à ne pas confondre'},
    {kind:'quote',text:'« Une citation stockée »'}],
  sources:[{kind:'document',label:'Source synthétique vérifiable',url:api+'/api/health#page=5',locator:'page 5'}],
});
const {notion:empty}=await body(path,201,'POST',{name:'Une notion encore vide'});
const reader=courseRoot.replace(/^\/api/,'')+'/'+course.id+'/read';
const search=(id,mode)=>new URLSearchParams({section:section.id,notion:id,...(mode?{[mode]:'true'}:{})});
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext();
const writes=[];
try{
  await session.route('**/*',route=>{
    try{
      const request=route.request(),url=new URL(request.url());
      if(![web,api].includes(local(url.href)))return route.abort();
      if(url.pathname.startsWith('/api/')&&!['GET','HEAD'].includes(request.method())){writes.push(request.url());return route.abort();}
      return route.continue();
    }catch{return route.abort();}
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+reader+'?'+search(notion.id));
  await page.getByRole('link',{name:'Consulter en mode fiche'}).click();
  await expect(page).toHaveURL(web+reader+'?'+search(notion.id,'fiche'));
  await expect(page.getByText('Mode fiche',{exact:true})).toBeVisible();
  const context=page.getByRole('navigation',{name:'Contexte de lecture'});
  await expect(context.getByText(domain.name,{exact:true})).toBeVisible();
  await expect(context.getByRole('link',{name:course.name,exact:true})).toBeVisible();
  await expect(context.getByRole('link',{name:section.name,exact:true})).toBeVisible();
  const card=page.getByRole('article',{name:notion.name});
  await expect(card.getByRole('region',{name:'Définition',exact:true})).toContainText('Description concise existante.');
  await expect(card.getByRole('region',{name:'Points clés'})).toContainText('Point B');
  await expect(card.getByRole('region',{name:'Points clés'})).toContainText('« Une citation stockée »');
  await expect(card.getByRole('region',{name:'Exemples'})).toContainText('Une illustration conservée');
  await expect(card.getByRole('region',{name:'Pièges et points d’attention'})).toContainText('Ordre à ne pas confondre');
  const sources=card.getByRole('region',{name:'Sources de la notion'});
  await expect(sources.getByRole('link',{name:'Source synthétique vérifiable'})).toHaveAttribute('href',api+'/api/health#page=5');
  await expect(sources).toContainText('page 5');
  await expect(card.getByRole('region',{name:'Notes personnelles'})).toBeVisible();
  await page.reload();
  await expect(card.getByRole('region',{name:'Points clés'})).toContainText('Énoncé enregistré à étudier.');
  await page.getByRole('link',{name:'Consulter l’arbre de connaissance'}).click();
  await expect(page.getByRole('heading',{name:section.name,level:1})).toBeVisible();
  assert.equal(new URL(page.url()).searchParams.get('nodeId'),section.id);
  await expect(page.getByRole('link',{name:'Revenir au niveau parent'})).toBeVisible();
  await page.getByRole('link',{name:'Reprendre « '+notion.name+' »'}).click();
  await expect(page).toHaveURL(web+reader+'?'+search(notion.id,'fiche'));
  await expect(card.getByRole('region',{name:'Points clés'})).toContainText('Énoncé enregistré à étudier.');

  await card.getByRole('link',{name:'Retour à la lecture de cette notion'}).click();
  await expect(page).toHaveURL(web+reader+'?'+search(notion.id));
  await page.getByRole('link',{name:'Se concentrer sur cette notion'}).click();
  await expect(page.getByText('Mode focus',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:notion.name,level:1})).toBeVisible();
  await expect(page.getByRole('link',{name:'Quitter le mode focus'})).toBeVisible();

  await page.goto(web+reader+'?'+search(empty.id,'fiche'));
  const emptyCard=page.getByRole('article',{name:empty.name});
  await expect(emptyCard.getByRole('status').filter({hasText:'aucun élément pour sa fiche'})).toBeVisible();
  await expect(emptyCard.getByText('Aucune source associée.',{exact:true})).toBeVisible();
  assert.deepEqual(writes,[],'Reading a fiche or focus without explicit actions must not write');
  console.log('Chrome study card: persisted fields, safe source links, exact context/back, refresh, preserved focus, explicit empty and no writes.');
}finally{await session.close();await browser.close();}
