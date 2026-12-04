/* S2-only E2-US05 prerequisite UI: browser fixture, no real content or provider calls. */
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

const origin=new URL(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
assert(origin.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(origin.hostname)&&!origin.username&&!origin.password);
const web=origin.origin,timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const source={
  id:'17a257ed-5407-46e6-987e-f88e97921ae5',filename:'concepts.pdf',kind:'pdf',context:'Cours de test',
  createdAt:'2026-01-02T03:04:05.000Z',status:'ready',prepared:{
    fullText:'Un exemple de synthèse.',blocks:[{blockId:'b0001',kind:'paragraph',text:'Un exemple de synthèse.',sourceRef:{page:2}}],
  },
};
const enabled={enabled:true,canAnalyze:true,mode:'llm',reason:null};
const state={...enabled,analysis:null};
const partial={...enabled,analysis:{
  status:'partial',candidates:[{
    label:'Synthèse exprès',definition:'Description exacte : <em>texte littéral</em>.',aliases:['Regroupement'],isInference:true,
    citations:[{blockId:'b0001',page:2},{blockId:'faux',page:1},{blockId:'b0001',page:901}],
  }],
  flags:['Un avertissement de test.'],mode:'llm',createdAt:'2026-01-02T03:04:05.000Z',
}};
const empty={...enabled,analysis:{status:'empty',candidates:[],flags:[],mode:'llm',createdAt:source.createdAt}};
let next='partial',cached=state,posts=0;
try{
  await session.route('**/*',route=>{
    const url=new URL(route.request().url()),path=url.pathname,method=route.request().method();
    if(url.origin!==web)return route.abort();
    if(!path.startsWith('/api/'))return route.continue();
    if(path==='/api/sources')return route.fulfill({json:{sources:[source]}});
    if(path.endsWith('/concept-candidates')){
      if(method==='GET')return route.fulfill({json:cached});
      assert.equal(method,'POST');assert.deepEqual(route.request().postDataJSON(),{});posts++;
      if(next==='error')return route.fulfill({status:503,json:{error:{code:'S2_UNREACHABLE',message:'S2 indisponible pour le test.'}}});
      cached=next==='empty'?empty:partial;
      return route.fulfill({json:cached});
    }
    if(path.endsWith('/summary'))return route.fulfill({json:{enabled:false,canSummarize:false,summary:null,mode:null,reason:'disabled'}});
    if(path.endsWith('/attachments'))return route.fulfill({json:{attachments:[]}});
    if(path.endsWith('/attachment-candidates'))return route.fulfill({json:{targets:[]}});
    assert.equal(method,'GET','This flow must not write a notion or any other resource.');
    return route.fulfill({json:{source}});
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources/'+source.id+'?context='+encodeURIComponent(source.context));
  await expect(page.getByRole('heading',{name:'Résumé de la source'})).toBeVisible();
  const panel=page.getByRole('region',{name:'Notions candidates de la source (S2)'});
  await expect(panel.getByText(/propositions non contextualisées/)).toBeVisible();
  await expect(panel.getByText(/Aucune notion n’est créée/)).toBeVisible();
  const allow=panel.getByRole('checkbox',{name:/J’autorise l’envoi/});
  const detect=panel.getByRole('button',{name:'Détecter des notions candidates'});
  await expect(detect).toBeDisabled();
  assert.equal(posts,0);
  await allow.check();await detect.click();
  const card=panel.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Synthèse exprès'})});
  await expect(card).toBeVisible();
  await expect(card.getByText('Description exacte : <em>texte littéral</em>.',{exact:true})).toBeVisible();
  await expect(card.locator('em')).toHaveCount(0);
  await expect(card.getByText('Inférence signalée par S2.')).toBeVisible();
  await expect(panel.getByText(/Analyse partielle/)).toBeVisible();
  await expect(panel.getByText('Un avertissement de test.')).toBeVisible();
  await expect(card.getByRole('link',{name:'Page 2 du PDF original'})).toHaveAttribute('href','/api/sources/'+source.id+'/original#page=2');
  await expect(card.getByRole('link',{name:/Page 901/})).toHaveCount(0);
  await expect(card.getByRole('button',{name:'Bloc faux'})).toHaveCount(0);
  await card.getByRole('button',{name:'Bloc b0001',exact:true}).first().click();
  await expect(page.locator('#source-block-b0001')).toBeFocused();
  assert.equal(posts,1);

  await page.reload();
  await expect(card).toBeVisible();
  assert.equal(posts,1);
  next='error';await allow.check();
  const retry=panel.getByRole('button',{name:'Relancer la détection des notions candidates'});
  await retry.click();
  await expect(panel.getByRole('alert')).toContainText('S2 indisponible');
  await expect(card).toBeVisible();
  next='empty';await allow.check();await retry.click();
  await expect(panel.getByText(/aucune notion candidate exploitable/)).toBeVisible();
  await expect(card).toHaveCount(0);
  assert.equal(posts,3);

  cached={enabled:false,canAnalyze:false,mode:null,reason:'disabled',analysis:null};
  await page.reload();
  await expect(panel.getByText(/désactivée sur ce pilote/)).toBeVisible();
  await expect(panel.getByRole('button',{name:/détecter des notions/i})).toHaveCount(0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px : opt-in à chaque analyse, cache, résumés inchangés, références vérifiées, inférence S2, résultat partiel/vide/indisponible.');
}finally{await session.close();await browser.close();}
