import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { makeDataExport } from '../src/data-export.ts';
import type { BookCriticalAnnotation } from '../src/book-critical-annotations.ts';
import type { BookOrigin,Notion } from '../src/notions.ts';
import { makeSourceStore } from '../src/storage.ts';
import type { ReviewAdjustment,ReviewSession } from '../src/study-reviews.ts';
import { makeApi } from '../src/server.ts';
import type { Workspace } from '../src/workspace.ts';

test('local export requires an explicit origin and produces only scoped JSON with a revocable opaque download',async t=>{
  const root=await mkdtemp(join(tmpdir(),'knowledge-data-export-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  let origin='';
  async function start(){
    server.listen(0,'127.0.0.1');await once(server,'listening');
    origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  }
  async function stop(){
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
  await start();t.after(stop);
  const local='http://127.0.0.1:5173',route='/api/data-export';
  const request=(method:string,path:string,body?:unknown,requestOrigin?:string)=>fetch(origin+path,{
    method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(requestOrigin?{origin:requestOrigin}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
  const result=async<T>(response:Response,status:number)=>{
    const payload=await response.json();assert.equal(response.status,status,JSON.stringify(payload));return payload as T;
  };
  const create=async(path:string,body:unknown,key:string,status=201)=>(await result<Record<string,{id:string}>>(await request('POST',path,body),status))[key]!.id;
  const manifest=await result<{included:string[];excluded:string[];ttlSeconds:number}>(await request('GET',route),200);
  assert.deepEqual(manifest.included,['workspace','library','study_notes','reading','critical_annotations','revisions','book_study','book_critical_annotations']);
  assert(manifest.excluded.includes('credentials'));
  assert(!manifest.excluded.includes('revisions')&&!manifest.excluded.includes('critical_annotations'));
  assert.equal(manifest.ttlSeconds,600);
  assert.equal((await request('POST',route,{})).status,403);
  assert.equal((await request('POST',route,{},'https://unknown.example')).status,403);
  assert.equal((await request('POST',route,{extra:'raw data'},local)).status,400);
  const prepare=async()=>await result<{status:'ready';downloadPath:string;createdAt:string;expiresAt:string}>(await request('POST',route,{},local),201);
  const empty=await prepare();
  assert.equal(empty.status,'ready');
  assert.match(empty.downloadPath,/^\/api\/data-export\/download\/[A-Za-z0-9_-]{43}$/);
  assert(Date.parse(empty.expiresAt)-Date.parse(empty.createdAt)>=600_000);
  const manifestOnly=await result<{workspace:Workspace;library:unknown[];studyNotes:unknown[];readings:unknown[];criticalAnnotations:unknown[];reviews:unknown[];bookStudy:unknown[];bookCriticalAnnotations:unknown[]}>(await request('GET',empty.downloadPath),200);
  assert.equal(manifestOnly.workspace.revision,0);
  assert.deepEqual([manifestOnly.library,manifestOnly.studyNotes,manifestOnly.readings,manifestOnly.criticalAnnotations,manifestOnly.reviews,manifestOnly.bookStudy,manifestOnly.bookCriticalAnnotations],[[],[],[],[],[],[],[]]);

  await writeFile(join(root,'.env'),'API_TOKEN=PRIVATE_SERVICE_SECRET',{mode:0o600});
  await writeFile(join(root,'auth.json'),'{"token":"PRIVATE_AUTH_PAYLOAD"}',{mode:0o600});
  assert.equal((await request('PATCH','/api/workspace',{expectedRevision:0,name:'Profil fictif',language:'fr'})).status,200);
  const domain=await create('/api/domains',{name:'Physique'},'domain');
  const courses='/api/domains/'+domain+'/courses';
  const course=await create(courses,{name:'Mécanique',level:'beginner'},'course');
  const path=courses+'/'+course;
  const module=await create(path+'/structure',{kind:'module',parentId:course,name:'Forces'},'node');
  const chapter=await create(path+'/structure',{kind:'chapter',parentId:module,name:'Poussée'},'node');
  const section=await create(path+'/structure',{kind:'section',parentId:chapter,name:'Fondements'},'node');
  const notionRoute=path+'/sections/'+section+'/notions';
  const notion=await create(notionRoute,{name:'Inertie'},'notion');
  const patch=await request('PATCH',notionRoute+'/'+notion,{expectedRevision:1,
    blocks:[{kind:'paragraph',text:'Texte de cours exportable'}],
    sources:[{kind:'web',label:'PRIVATE_REFERENCE_LABEL',url:'https://example.invalid/?access_token=PRIVATE_REFERENCE_TOKEN'}]});
  assert.equal(patch.status,200,await patch.clone().text());
  const noteQuery=new URLSearchParams({kind:'notion',domainId:domain,courseId:course,sectionId:section,id:notion});
  const noteId=await create('/api/study-notes?'+noteQuery,{mode:'note',text:'Une note exportable'},'note');
  await create('/api/sources/text',{text:'PRIVATE_SOURCE_TEXT',title:'PRIVATE_SOURCE_TITLE'},'source');
  const mark=await request('POST','/api/learning-activity',{target:{kind:'notion',domainId:domain,courseId:course,sectionId:section,notionId:notion}});
  assert.equal(mark.status,201);
  const sourceStore=await makeSourceStore(root);
  const pdfFixture=await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
  const source=await sourceStore.create('Ouvrage synthétique.pdf','PRIVATE_BOOK_CONTEXT',pdfFixture.makePdf(),{kind:'pdf'});
  await sourceStore.save({...source,status:'ready',prepared:{fullText:'PRIVATE_BOOK_BODY',
    blocks:[{blockId:'b0001',text:'PRIVATE_BOOK_BODY',sourceRef:{page:1}}],
    tableOfContents:[{kind:'chapter',blockId:'b0001',title:'Chapitre de test',sourceRef:{page:1}}]}});
  const bookRoute='/api/sources/'+source.id+'/book';
  const {book}=await result<{book:{version:string;segments:{id:string}[]}}>(await request('GET',bookRoute),200);
  const {notion:fromBook}=await result<{notion:Notion}>(await request('POST',bookRoute+'/segments/'+book.segments[0]!.id+'/notions',{
    version:book.version,domainId:domain,courseId:course,sectionId:section,name:'Issue du chapitre',
  }),201);
  const selection={version:book.version,revision:0,selected:[book.segments[0]!.id],completed:[book.segments[0]!.id]};
  const bookStudy=await result<{version:string;revision:number;selected:string[];completed:string[]}>(
    await request('PUT',bookRoute+'/manual-study',selection),200);
  const oldAnnotationRoute=bookRoute+'/segments/'+book.segments[0]!.id+'/critical-annotations?version='+book.version;
  const {annotation:oldBookNote}=await result<{annotation:BookCriticalAnnotation}>(await request('POST',oldAnnotationRoute,{
    type:'nuance',justification:'Note de passage de la première version.',
  }),201);
  const {annotation:archival}=await result<{annotation:BookCriticalAnnotation}>(await request('PATCH',
    oldAnnotationRoute.replace('?version=','/'+oldBookNote.id+'?version='),{status:'validated',expectedRevision:1}),200);
  assert.equal(archival.status,'validated');
  assert.equal(archival.revision,2);
  await sourceStore.save({...source,status:'ready',prepared:{fullText:'PRIVATE_NEW_BOOK_BODY',
    blocks:[{blockId:'b0001',text:'PRIVATE_NEW_BOOK_BODY',sourceRef:{page:1}}],
    tableOfContents:[{kind:'chapter',blockId:'b0001',title:'Chapitre de test corrigé',sourceRef:{page:1}}]}});
  const {book:prioritized}=await result<{book:{version:string;segments:{id:string}[]}}>(await request('GET',bookRoute),200);
  assert.notEqual(prioritized.version,book.version);
  const {annotation:currentBookNote}=await result<{annotation:BookCriticalAnnotation}>(
    await request('POST',bookRoute+'/segments/'+prioritized.segments[0]!.id+'/critical-annotations?version='+prioritized.version,{
      type:'contradiction',justification:'Note de passage de la seconde version.',
    }),201);
  const revoked=await sourceStore.create('Livre supprimé.pdf','PRIVATE_REVOKED_BOOK',pdfFixture.makePdf(),{kind:'pdf'});
  await sourceStore.save({...revoked,status:'ready',prepared:{fullText:'PRIVATE_REVOKED_BOOK_BODY',
    blocks:[{blockId:'b0001',text:'PRIVATE_REVOKED_BOOK_BODY',sourceRef:{page:1}}]}});
  const revokedBook='/api/sources/'+revoked.id+'/book';
  const {book:revokedScope}=await result<{book:{version:string;segments:{id:string}[]}}>(await request('GET',revokedBook),200);
  await result(await request('PUT',revokedBook+'/manual-study',{version:revokedScope.version,revision:0,selected:['p1'],completed:[]}),200);
  await result(await request('POST',revokedBook+'/segments/p1/critical-annotations?version='+revokedScope.version,
    {type:'nuance',justification:'PRIVATE_REVOKED_NOTE'}),201);
  await rm(join(root,revoked.id,'original.pdf'));
  const publishedIndex=JSON.parse(await readFile(join(root,source.id,'metadata.json'),'utf8')) as {preparedVersion:string};
  // This corrupt preparation is not queried by an export of already-recorded snapshots.
  await writeFile(join(root,source.id,'prepared-'+publishedIndex.preparedVersion+'.json'),'{');
  const inactive=await create(notionRoute,{name:'Notion anciennement active'},'notion');
  const target=(notionId:string)=>({domainId:domain,courseId:course,sectionId:section,notionId});
  const annotationPath='/api/critical-annotations';
  const annotation=await create(annotationPath+'?'+new URLSearchParams(target(fromBook.id)),
    {type:'nuance',justification:'Vérification manuelle.'},'annotation');
  await create(annotationPath+'?'+new URLSearchParams(target(inactive)),
    {type:'nuance',justification:'PRIVATE_STALE_ANNOTATION'},'annotation');
  const agenda='/api/study-reviews';
  const plan=await create(agenda,{target:target(fromBook.id),dueDate:'2027-01-03',reason:'objectif'},'plan');
  const stalePlan=await create(agenda,{target:target(inactive),dueDate:'2027-01-05',reason:'entretien'},'plan');
  const {plan:confirmed}=await result<{plan:{sessions:ReviewSession[]}}>(await request('POST',agenda+'/'+plan+'/session',
    {expectedRevision:1,assessment:'again',nextDueDate:'2027-01-07',responseNote:'  Rappel écrit par moi.  '}),200);
  assert.equal(confirmed.sessions[0]?.responseNote,'Rappel écrit par moi.');
  const {plan:postponed}=await result<{plan:{adjustments:ReviewAdjustment[]}}>(await request('PATCH',agenda+'/'+plan,
    {expectedRevision:2,dueDate:'2027-01-14'}),200);
  const dbPath=join(root,'notions',domain+'-'+course+'-'+section+'.json');
  const db=JSON.parse(await readFile(dbPath,'utf8')) as {schemaVersion:number;notions:Notion[]};
  db.notions=db.notions.filter(row=>row.id!==inactive);
  await writeFile(dbPath,JSON.stringify(db));
  const before=await readdir(root);
  const ready=await prepare();
  assert.notEqual(empty.downloadPath,ready.downloadPath);
  const head=await request('HEAD',ready.downloadPath);
  assert.equal(head.status,200);
  assert.equal(head.headers.get('cache-control'),'no-store');
  assert.equal(head.headers.get('content-disposition'),'attachment; filename="knowledge-export.json"');
  assert.equal(head.headers.get('x-content-type-options'),'nosniff');
  assert.equal(await head.text(),'');
  const download=await request('GET',ready.downloadPath);
  assert.equal(download.status,200);
  assert.match(download.headers.get('content-type')??'',/^application\/json/);
  const raw=await download.text();
  assert.equal(Buffer.byteLength(raw),Number(head.headers.get('content-length')));
  const doc=JSON.parse(raw) as {schemaVersion:number;workspace:Workspace;
    library:{kind:string;id:string;blocks?:unknown[];bookOrigin?:BookOrigin}[];studyNotes:{id:string;text:string}[];readings:{kind:string}[];
    criticalAnnotations:{id:string;target:ReturnType<typeof target>;justification:string}[];
    bookStudy:{sourceId:string;version:string;revision:number;selected:string[];completed:string[]}[];
    bookCriticalAnnotations:(BookCriticalAnnotation&{origin:BookOrigin})[];
    reviews:{id:string;dueDate:string;target:ReturnType<typeof target>;sessions:ReviewSession[];adjustments:ReviewAdjustment[]}[]};
  assert.equal(doc.schemaVersion,1);
  assert.equal(doc.workspace.name,'Profil fictif');
  assert.deepEqual(doc.library.map(row=>row.kind),['domain','course','module','chapter','section','notion','notion']);
  assert.deepEqual(doc.library.find(row=>row.id===notion)?.blocks,[{kind:'paragraph',text:'Texte de cours exportable'}]);
  assert.deepEqual(doc.library.find(row=>row.id===fromBook.id)?.bookOrigin,fromBook.bookOrigin);
  assert.equal(doc.library.find(row=>row.id===notion)?.bookOrigin,undefined);
  assert.deepEqual(doc.criticalAnnotations.map(row=>[row.id,row.target,row.justification]),[[annotation,target(fromBook.id),'Vérification manuelle.']]);
  assert.deepEqual(doc.reviews.map(row=>[row.id,row.target,row.dueDate,row.sessions,row.adjustments]),
    [[plan,target(fromBook.id),'2027-01-14',confirmed.sessions,postponed.adjustments]]);
  assert(!raw.includes(stalePlan));
  assert.deepEqual(doc.bookStudy,[{sourceId:source.id,version:book.version,revision:bookStudy.revision,selected:selection.selected,completed:selection.completed}]);
  assert.deepEqual(doc.bookCriticalAnnotations,[
    {...currentBookNote,origin:{sourceId:source.id,version:prioritized.version,segmentId:prioritized.segments[0]!.id,
      page:1,label:'Ouvrage synthétique.pdf · Chapitre de test corrigé'}},
    {...archival,origin:{sourceId:source.id,version:book.version,segmentId:book.segments[0]!.id,page:1,label:'Ouvrage synthétique.pdf · Chapitre de test'}},
  ]);
  assert.equal(doc.studyNotes[0]?.id,noteId);
  assert.equal(doc.studyNotes[0]?.text,'Une note exportable');
  assert.deepEqual(doc.readings.map(row=>row.kind),['reading']);
  for(const secret of ['PRIVATE_SERVICE_SECRET','PRIVATE_AUTH_PAYLOAD','PRIVATE_REFERENCE_LABEL','PRIVATE_REFERENCE_TOKEN','PRIVATE_SOURCE_TEXT','PRIVATE_SOURCE_TITLE','PRIVATE_STALE_ANNOTATION','PRIVATE_BOOK_CONTEXT','PRIVATE_BOOK_BODY','PRIVATE_REVOKED_BOOK','PRIVATE_REVOKED_BOOK_BODY','PRIVATE_REVOKED_NOTE','PRIVATE_NEW_BOOK_BODY',revoked.id])
    assert(!raw.includes(secret));
  assert.deepEqual(await readdir(root),before); // No prepared archive, token or generated file written.
  assert.equal((await request('GET',ready.downloadPath,undefined,'https://unknown.example')).status,403);

  await stop();
  server=await makeApi({dataDir:root,s1Port:1,webPort:5173});await start();
  assert.equal((await result<{error:{code:string}}>(await request('GET',ready.downloadPath),410)).error.code,'DATA_EXPORT_EXPIRED');
  assert.notEqual((await prepare()).downloadPath,ready.downloadPath);
  const studyDir=join(root,'book-manual-study');
  for(let i=0;i<257;i++)await writeFile(join(studyDir,'.extra-'+i),'', {mode:0o600});
  assert.equal((await result<{error:{code:string}}>(await request('POST',route,{},local),413)).error.code,'DATA_EXPORT_TOO_LARGE');
  for(let i=0;i<257;i++)await rm(join(studyDir,'.extra-'+i));
  const annotationsSnapshot=join(root,'book-critical-annotations',source.id+'.json');
  const preservedAnnotations=await readFile(annotationsSnapshot,'utf8');
  await writeFile(annotationsSnapshot,'{');
  assert.equal((await result<{error:{code:string}}>(await request('POST',route,{},local),422)).error.code,'DATA_EXPORT_FAILED');
  await writeFile(annotationsSnapshot,preservedAnnotations);
  const annotationFiles=await readdir(join(root,'critical-annotations'));
  const activeFile=(await Promise.all(annotationFiles.map(async file=>{
    const location=join(root,'critical-annotations',file);
    return (await readFile(location,'utf8')).includes(annotation)?location:undefined;
  }))).find(Boolean)!;
  await writeFile(activeFile,'{');
  assert.equal((await result<{error:{code:string}}>(await request('POST',route,{},local),422)).error.code,'DATA_EXPORT_FAILED');
  await writeFile(join(root,'learning-activity','reading.json'),'{');
  assert.equal((await result<{error:{code:string}}>(await request('POST',route,{},local),422)).error.code,'DATA_EXPORT_FAILED');
});

test('export expires according to the clock, rejects concurrent or oversized work, and does not issue partial download',async()=>{
  let now=Date.parse('2026-12-04T05:30:00Z');
  const workspace:Workspace={name:'Profil',onboardingCompleted:false,startingLevel:null,goals:[],formats:[],pace:'flexible',
    language:'fr',detail:'balanced',feedback:'summary',initialDomainIds:[],revision:0,createdAt:null,updatedAt:null};
  let onWorkspace=async()=>{};
  const stores:Parameters<typeof makeDataExport>[0]={
    workspace:{read:async()=>{await onWorkspace();return {workspace,suggestion:{kind:'create_domain',message:''}};}},
    domains:{list:async()=>[]},courses:{list:async()=>[]},structure:{list:async()=>[]},notions:{list:async()=>[]},
    notes:{list:async()=>[]},reading:{history:async()=>({events:[],partial:false})},
    annotations:{list:async()=>[]},reviews:{list:async()=>[]},
  };
  const exp=makeDataExport(stores,{now:()=>now,ttlMs:1000});
  let resolve!:()=>void;
  onWorkspace=()=>new Promise<void>(done=>{resolve=done;});
  const pending=exp.prepare({});
  await assert.rejects(exp.prepare({}),{code:'DATA_EXPORT_BUSY'});
  resolve();
  const ready=await pending,token=ready.downloadPath.split('/').at(-1)!;
  assert(exp.download(token).length>0);
  now+=1001;
  assert.throws(()=>exp.download(token),{code:'DATA_EXPORT_EXPIRED'});
  onWorkspace=async()=>{};
  workspace.name='x'.repeat(8*1024*1024);
  await assert.rejects(exp.prepare({}),{code:'DATA_EXPORT_TOO_LARGE'});
});

test('nested review session and postponement rows still count toward the fixed export record cap',async()=>{
  const uid=(value:number)=>'00000000-0000-0000-0000-'+String(value).padStart(12,'0');
  const at='2026-12-04T05:30:00Z', domainId=uid(1),courseId=uid(2),sectionId=uid(3),notionId=uid(4);
  const target={domainId,courseId,sectionId,notionId};
  const description='',goal='',revision=1,createdAt=at,updatedAt=at;
  const stores:Parameters<typeof makeDataExport>[0]={
    workspace:{read:async()=>({workspace:{name:'Profil',onboardingCompleted:false,startingLevel:null,goals:[],formats:[],pace:'flexible',
      language:'fr',detail:'balanced',feedback:'summary',initialDomainIds:[],revision:0,createdAt:null,updatedAt:null},
      suggestion:{kind:'create_domain',message:''}})},
    domains:{list:async()=>[{id:domainId,name:'Domaine',description,goal,revision,createdAt,updatedAt}]},
    courses:{list:async()=>[{id:courseId,domainId,name:'Cours',level:'beginner',description,goal,revision,createdAt,updatedAt}]},
    structure:{list:async()=>[{id:sectionId,parentId:uid(5),name:'Section',kind:'section',description,goal,revision,position:0}]},
    notions:{list:async()=>[{id:notionId,sectionId,name:'Notion',title:'',definition:'',explanation:'',example:'',caution:'',
      blocks:[],sources:[],revision,createdAt,updatedAt}]},
    notes:{list:async()=>[]},annotations:{list:async()=>[]},
    reading:{history:async()=>({partial:false,events:Array.from({length:5990},(_,i)=>({id:'course:'+uid(20+i),kind:'reading',
      target:{kind:'course',domainId,courseId:uid(20+i)},title:'Cours',occurredAt:at}))})},
    reviews:{list:async()=>[{id:uid(9000),available:true,target,dueDate:'2027-01-30',reason:'objectif',revision:13,createdAt,
      notionName:'Notion',domainName:'Domaine',courseName:'Cours',sectionName:'Section',
      sessions:Array.from({length:6},(_,i)=>({id:uid(9100+i),occurredAt:at,assessment:'again',nextDueDate:`2027-01-0${i+1}`})),
      adjustments:Array.from({length:6},(_,i)=>({id:uid(9200+i),occurredAt:at,previousDueDate:`2027-01-0${i+6}`,
        dueDate:`2027-01-${i+15}`,atRevision:8+i}))}]},
  };
  await assert.rejects(makeDataExport(stores).prepare({}),{code:'DATA_EXPORT_TOO_LARGE'});
});
