import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import type {Prepared} from '../src/model.ts';
import type {Notion} from '../src/notions.ts';
import {makeApi} from '../src/server.ts';
import {makeSourceStore} from '../src/storage.ts';

const listen=async(server:Server)=>{
  server.listen(0,'127.0.0.1');await once(server,'listening');
  return (server.address() as AddressInfo).port;
};
const stop=async(server:Server)=>{
  if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
};

test('integrates only the chosen verified PDF segment into the real destination and rejects changed or forged provenance',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-book-origin-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  let seen!:()=>void, release!:()=>void;
  const started=new Promise<void>(done=>{seen=done;});
  const held=new Promise<void>(done=>{release=done;});
  const stub=createServer(async(req,res)=>{
    for await(const _ of req){/* only synthetic PDF input */}
    seen();await held;
    const fullText='New verified chapter text';
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({sourceKind:'file',fileFormat:'pdf',fullText,processingLimits:[],blocks:[
      {blockId:'b0001',kind:'chapter_title',sourceRef:{page:1},fullTextRange:{start:0,end:fullText.length,unit:'character',format:'plain'}},
    ],tableOfContents:[{kind:'chapter',blockId:'b0001',title:'Reprepared chapter',sourceRef:{page:1}}]}));
  });
  const s1Port=await listen(stub);
  t.after(async()=>{release();await stop(stub);});
  let api=await makeApi({dataDir,s1Port,webPort:5173});
  let origin='http://127.0.0.1:'+await listen(api);
  t.after(()=>stop(api));
  const request=(method:string,path:string,body?:unknown)=>fetch(origin+path,{
    method,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  });
  async function result<T>(response:Response,status:number){
    const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value as T;
  }
  async function error(response:Response,status:number,code:string){
    assert.equal((await result<{error:{code:string}}>(response,status)).error.code,code);
  }
  async function create(path:string,input:unknown,key:string){
    return (await result<Record<string,{id:string}>>(await request('POST',path,input),201))[key]!.id;
  }
  const sources=await makeSourceStore(dataDir);
  const fixture=await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
  const source=await sources.create('Livre fictif.pdf','données privées',fixture.makePdf(),{kind:'pdf'});
  const prepared:Prepared={fullText:'Chapter One synthetic content',blocks:[
    {blockId:'b0001',kind:'chapter_title',text:'Chapter One synthetic content',sourceRef:{page:1}},
    {blockId:'b0002',kind:'paragraph',text:'',sourceRef:{page:2}},
  ],tableOfContents:[
    {kind:'chapter',title:'Chapter One',blockId:'b0001',sourceRef:{page:1}},
    {kind:'chapter',title:'No readable text',blockId:'b0002',sourceRef:{page:2}},
  ]};
  await sources.save({...source,prepared,status:'ready'});
  const base='/api/sources/'+source.id,bookRoute=base+'/book';
  const getBook=async()=>await result<{book:{version:string;segments:{id:string;page?:number}[];progress:{completed:number;total:number}}}>(
    await request('GET',bookRoute),200);
  const {book}=await getBook();
  const chapter=book.segments[0]!,emptyChapter=book.segments[1]!;
  const integrate=(id:string)=>bookRoute+'/segments/'+id+'/notions';
  const domainId=await create('/api/domains',{name:'Physique'},'domain');
  const courses='/api/domains/'+domainId+'/courses';
  const courseId=await create(courses,{name:'Mécanique',level:'beginner'},'course');
  const course=courses+'/'+courseId,structure=course+'/structure';
  const moduleId=await create(structure,{kind:'module',parentId:courseId,name:'Forces'},'node');
  const chapterId=await create(structure,{kind:'chapter',parentId:moduleId,name:'Poussée'},'node');
  const sectionId=await create(structure,{kind:'section',parentId:chapterId,name:'Fondements'},'node');
  const notionRoute=course+'/sections/'+sectionId+'/notions';
  const main={version:book.version,domainId,courseId,sectionId,name:'Inertie',definition:'Définition saisie par moi.'};
  const before=await readFile(join(dataDir,source.id,'metadata.json'),'utf8');
  await error(await request('POST',integrate(chapter.id),{...main,page:2}),400,'INVALID_BOOK_NOTION');
  await error(await request('POST',integrate(chapter.id),{...main,version:'a'.repeat(64)}),409,'STALE_BOOK_VERSION');
  await error(await request('POST',integrate(chapter.id),{...main,sectionId:moduleId}),404,'SECTION_NOT_FOUND');
  await error(await request('POST',integrate(emptyChapter.id),main),409,'BOOK_SEGMENT_NOT_READY');
  await error(await request('POST',integrate('s999'),main),404,'BOOK_SEGMENT_NOT_FOUND');
  assert.deepEqual(await result(await request('GET',notionRoute),200),{notions:[]});
  const {notion}=await result<{notion:Notion}>(await request('POST',integrate(chapter.id),main),201);
  assert.deepEqual(notion.bookOrigin,{sourceId:source.id,version:book.version,segmentId:chapter.id,label:'Livre fictif.pdf · Chapter One',page:1});
  assert.equal(notion.definition,main.definition);
  assert.equal(notion.explanation,'');
  assert.deepEqual(notion.blocks,[]);
  assert.deepEqual(notion.sources,[]);
  assert(!JSON.stringify(notion).includes(prepared.fullText!));
  const notionItem=notionRoute+'/'+notion.id;
  await error(await request('POST',notionRoute,{name:'Fraude',bookOrigin:notion.bookOrigin}),400,'INVALID_NOTION_FIELDS');
  await error(await request('PATCH',notionItem,{expectedRevision:1,bookOrigin:{...notion.bookOrigin,page:2}}),400,'INVALID_NOTION_FIELDS');
  const {notion:updated}=await result<{notion:Notion}>(await request('PATCH',notionItem,{expectedRevision:1,definition:'Modifiée.'}),200);
  assert.deepEqual(updated.bookOrigin,notion.bookOrigin);
  await error(await request('POST',integrate(chapter.id),{...main,name:'  INERTIE  '}),409,'DUPLICATE_NOTION');
  assert.equal(await readFile(join(dataDir,source.id,'metadata.json'),'utf8'),before);
  assert.deepEqual(await readdir(join(dataDir,'book-reading')),[]);
  assert.deepEqual(await readdir(join(dataDir,'source-attachments')),[]);
  assert.deepEqual((await getBook()).book.progress,book.progress);

  await stop(api);api=await makeApi({dataDir,s1Port,webPort:5173});origin='http://127.0.0.1:'+await listen(api);
  assert.deepEqual((await result<{notion:Notion}>(await request('GET',notionItem),200)).notion.bookOrigin,notion.bookOrigin);
  const pending=request('POST',base+'/prepare');
  await started;
  try{
    await error(await request('POST',integrate(chapter.id),{...main,name:'Autre notion'}),409,'STALE_BOOK_VERSION');
  }finally{release();}
  assert.equal((await pending).status,200);
  const {book:newBook}=await getBook();
  assert.notEqual(newBook.version,book.version);
  await error(await request('POST',integrate(chapter.id),{...main,name:'Autre notion'}),409,'STALE_BOOK_VERSION');
  assert.deepEqual((await result<{notion:Notion}>(await request('GET',notionItem),200)).notion.bookOrigin,notion.bookOrigin);
  const {notion:second}=await result<{notion:Notion}>(await request('POST',integrate(newBook.segments[0]!.id),
    {version:newBook.version,domainId,courseId,sectionId,name:'Autre notion'}),201);
  assert.equal(second.definition,'');
  assert.equal(second.bookOrigin?.version,newBook.version);
});
