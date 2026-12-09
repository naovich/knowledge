import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {makeModelPreviewReports} from '../src/model-preview-reports.ts';

test('model preview reports explicitly preserve one generated outline, not source data',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-preview-reports-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const reports=await makeModelPreviewReports(dir);
  const scope={domainId:randomUUID(),courseId:randomUUID()};
  const outline={title:'Plan de physique fictif',targetLevel:'beginner',sourceText:'Texte brut à ne pas conserver',
    modules:[{title:'Optique',items:[{title:'Réfraction',description:'Objectif généré.',provenance:'source',refs:['Valeur non nécessaire']}]}]};
  const receipt=reports.register(scope,outline);
  assert(receipt);
  const storage=join(dir,'model-preview-reports');
  assert.deepEqual(await readdir(storage),[],'preview itself writes no report');
  await assert.rejects(()=>reports.save(scope,{receipt,reason:''}),{code:'INVALID_MODEL_REPORT'});
  await assert.rejects(()=>reports.save(scope,{receipt,reason:'other'}),{code:'INVALID_MODEL_REPORT'});
  await assert.rejects(()=>reports.save({...scope,courseId:randomUUID()},{receipt,reason:'inaccurate'}),{code:'MODEL_REPORT_PREVIEW_UNAVAILABLE'});
  const request={receipt,reason:'inaccurate',comment:'L’objectif est incomplet.'};
  const confirmations=await Promise.all([reports.save(scope,request),reports.save(scope,request)]);
  assert.deepEqual(confirmations.map(r=>r.replayed),[false,true]);
  assert.deepEqual(await readdir(storage),[receipt+'.json']);
  const saved=await readFile(join(storage,receipt+'.json'),'utf8');
  assert(!saved.includes('Texte brut')&&!saved.includes('Valeur non nécessaire'));
  const parsed=JSON.parse(saved);
  assert.equal(parsed.content.title,outline.title);
  assert.equal(parsed.content.modules[0].items[0].description,'Objectif généré.');
  assert.match(parsed.contentDigest,/^[a-f0-9]{64}$/u);
  const restarted=await makeModelPreviewReports(dir);
  assert.equal((await restarted.save(scope,request)).reportId,receipt,'same report is safe to retry after restart');
  await assert.rejects(()=>restarted.save(scope,{...request,reason:'biased'}),{code:'MODEL_REPORT_ALREADY_SAVED'});
  await assert.rejects(()=>reports.save(scope,{...request,receipt:randomUUID()}),{code:'MODEL_REPORT_PREVIEW_UNAVAILABLE'});
});

test('reports keep displayed suggested notions as model output, never their passages or references',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-preview-reports-notions-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const reports=await makeModelPreviewReports(dir);
  const scope={domainId:randomUUID(),courseId:randomUUID()};
  const item={title:'Réfraction',description:'Objectif généré.',provenance:'source',refs:[{sourceId:'ref-secret-source',blockId:'ref-secret-block'}]};
  const plain={title:'Plan fictif',targetLevel:'beginner',modules:[{title:'Optique',items:[item]}]};
  const withNotions={...plain,modules:[{title:'Optique',items:[{...item,suggestedNotions:[
    {id:'notion-1',label:'Indice fictif',definition:'Définition synthétique.',refs:[{sourceId:'ref-secret-source',blockId:'ref-secret-block',sourceName:'Nom secret'}]},
    {id:'notion-2',label:'Angle fictif',refs:[{sourceId:'ref-secret-source',blockId:'ref-secret-block'}]},
  ]}]}]};
  const save=async(outline:typeof plain)=>{
    const receipt=reports.register(scope,outline)!;
    await reports.save(scope,{receipt,reason:'inaccurate'});
    return JSON.parse(await readFile(join(dir,'model-preview-reports',receipt+'.json'),'utf8'));
  };
  const plainSaved=await save(plain);
  assert.equal(Object.hasOwn(plainSaved.content.modules[0].items[0],'suggestedNotions'),false,'format unchanged without notions');
  const notionSaved=await save(withNotions);
  assert.deepEqual(notionSaved.content.modules[0].items[0].suggestedNotions,[
    {label:'Indice fictif',definition:'Définition synthétique.'},{label:'Angle fictif'},
  ]);
  assert.notEqual(notionSaved.contentDigest,plainSaved.contentDigest,'the fingerprint covers displayed notions');
  const text=JSON.stringify(notionSaved);
  assert(!text.includes('ref-secret')&&!text.includes('Nom secret')&&!text.includes('notion-1'));
});
