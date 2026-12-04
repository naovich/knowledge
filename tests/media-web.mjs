/* E2-US11 frontend acceptance: intercepted same-origin API, no media processing or external calls. */
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

const origin=new URL(process.env.KNOWLEDGE_ORIGIN??'http://127.0.0.1:5173');
assert(origin.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(origin.hostname)&&!origin.username&&!origin.password);
const web=origin.origin,timeout=Number(process.env.KNOWLEDGE_TEST_TIMEOUT_MS??20_000);
const browser=await chromium.launch({headless:true,
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const session=await browser.newContext({viewport:{width:390,height:844}});
const context='Cours de test multimédia';
const audio={
  id:'17a257ed-5407-46e6-987e-f88e97921ae5',filename:'voix.wav',kind:'audio',context,
  createdAt:'2026-01-02T03:04:05.000Z',status:'partial',prepared:{
    metadata:{durationSec:7.25},fullText:'Un passage parlé disponible.',
    blocks:[{blockId:'b0001',kind:'transcript',text:'Un passage parlé disponible.',sourceRef:{timestampStartSec:0.25,timestampEndSec:7}}],
    processingLimits:[{code:'TRANSCRIPTION_PARTIAL',message:'Une pause est incomplète.',sourceRef:{timestampStartSec:7}}],
  },
};
const video={
  id:'fe4a9aae-2790-4bfc-a28f-50bb98a37004',filename:'silence.mp4',kind:'video',context,
  createdAt:'2026-01-02T03:04:05.000Z',status:'empty',
  prepared:{processingLimits:[{code:'TRANSCRIPTION_PARTIAL',message:'Aucun passage'}]},
};
const uploaded=[];
let retries=0;
try{
  await session.route('**/*',route=>{
    const url=new URL(route.request().url()),path=url.pathname,method=route.request().method();
    if(url.origin!==web)return route.abort();
    if(!path.startsWith('/api/'))return route.continue();
    if(path==='/api/sources')return route.fulfill({json:{sources:uploaded.map(kind=>kind==='audio'?audio:video)}});
    if(path==='/api/sources/audio'||path==='/api/sources/video'){
      uploaded.push(path.endsWith('/audio')?'audio':'video');
      assert.equal(method,'POST');
      const body=route.request().postDataBuffer()?.toString('utf8')??'';
      assert.match(route.request().headers()['content-type'],/^multipart\/form-data; boundary=/);
      assert(body.includes('name="file"')&&body.includes('name="context"')&&body.includes(context));
      return route.fulfill({status:201,json:{source:path.endsWith('/audio')?audio:video}});
    }
    if(path.endsWith("/summary"))return route.fulfill({json:{enabled:false,mode:null,canSummarize:false,reason:"disabled",summary:null}});
    if(path.endsWith("/attachments"))return route.fulfill({json:{attachments:[]}});
    if(path.endsWith("/attachment-candidates"))return route.fulfill({json:{targets:[]}});

    const source=path.includes(audio.id)?audio:video;
    if(path.endsWith('/prepare')){
      assert.equal(method,'POST');retries++;
      return route.fulfill({json:{source:{...source,status:'error',prepared:null,error:'Le service de transcription est temporairement indisponible.'}}});
    }
    return route.fulfill({json:{source}});
  });
  const page=await session.newPage();page.setDefaultTimeout(timeout);
  await page.goto(web+'/sources?context='+encodeURIComponent(context));
  const media=page.getByRole('button',{name:'Audio ou vidéo',exact:true});
  const file=page.getByLabel('Fichier audio ou vidéo');
  const submit=page.getByRole('button',{name:'Importer une vidéo ou un audio'});
  await media.click();
  await file.setInputFiles({name:'incompatible.m4a',mimeType:'audio/mp4',buffer:Buffer.from('fixture')});
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('audio WAV ou une vidéo MP4');
  assert.equal(uploaded.length,0);

  await file.setInputFiles({name:audio.filename,mimeType:'audio/wav',buffer:Buffer.from('fixture-audio')});
  await submit.click();
  await expect(page.getByRole('heading',{name:audio.filename,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Transcription',exact:true})).toBeVisible();
  await expect(page.getByText('Durée : 0:07,25',{exact:true})).toBeVisible();
  await expect(page.getByText('Repère média : 0:00,25 à 0:07',{exact:true})).toBeVisible();
  await expect(page.getByText('La transcription est partielle. Voici les passages disponibles.')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Limites de la préparation'})).toBeVisible();
  const audioDownload=page.getByRole('link',{name:'Télécharger l’audio original'});
  await expect(audioDownload).toHaveAttribute('href','/api/sources/'+audio.id+'/original');
  assert.equal(await audioDownload.getAttribute('download'),'');
  await expect(page.locator('audio,video')).toHaveCount(0);

  await page.reload();
  await media.click();
  await file.setInputFiles({name:video.filename,mimeType:'video/mp4',buffer:Buffer.from('fixture-video')});
  await submit.click();
  await expect(page.getByRole('heading',{name:video.filename,exact:true})).toBeVisible();
  await expect(page.getByText(/Aucune transcription exploitable n’est disponible/)).toBeVisible();
  const videoDownload=page.getByRole('link',{name:'Télécharger la vidéo originale'});
  await expect(videoDownload).toHaveAttribute('href','/api/sources/'+video.id+'/original');
  await page.getByRole('button',{name:'Relancer la préparation'}).click();
  await expect(page.getByRole('alert')).toContainText('temporairement indisponible');
  await expect(videoDownload).toBeVisible();
  assert.equal(retries,1);
  assert.deepEqual(uploaded,['audio','video']);
  assert.equal(new URL(page.url()).searchParams.get('context'),context);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  console.log('Chrome 390px médias : validation locale, chemins audio et vidéo, téléchargement, repères, limites, état vide et reprise.');
}finally{await session.close();await browser.close();}
