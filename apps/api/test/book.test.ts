import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeBookStore } from '../src/book.ts';
import type { Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';

function pdfFixture(pages:number) {
  const pageRefs=Array.from({length:pages},(_,i)=>(i+3)+' 0 R').join(' ');
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids ['+pageRefs+'] /Count '+pages+' >>',
    ...Array.from({length:pages},()=> '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>')];
  let file='%PDF-1.4\n';
  const offsets=[0];
  for (const [index,value] of objects.entries()) {
    offsets.push(file.length); file+=(index+1)+' 0 obj\n'+value+'\nendobj\n';
  }
  const xref=file.length;
  file+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(file);
}
async function bind(server:Server) {
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  return (server.address() as AddressInfo).port;
}
type BookStore = Awaited<ReturnType<typeof makeBookStore>>;
type HttpFixtureView = Awaited<ReturnType<BookStore['read']>> & Awaited<ReturnType<BookStore['segment']>> &
  {source:Source; error:{code:string}};
const parse=async (response:Response,status=200)=>{
  assert.equal(response.status,status,await response.clone().text());
  return await response.json() as HttpFixtureView;
};

test('book route reads actual prepared anchors, isolates explicit versioned progress, and preserves original',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-book-http-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  let variant:'outline'|'pages'|'empty'='outline';
  const stub=createServer((req,res)=>{
    req.resume(); req.on('end',()=>{
      const rows=variant==='empty'?[]:[
        {text:'Preface',page:1},{text:'Chapter A',page:2},{text:'Evidence A',page:2},
        {text:'Section B',page:3},{text:'Evidence B',page:3},
      ];
      let fullText='';
      const blocks=rows.map(({text,page},i)=>{
        if(fullText)fullText+='\n'; const start=fullText.length; fullText+=text;
        return {blockId:'b000'+(i+1),fullTextRange:{start,end:fullText.length},sourceRef:{page}};
      });
      const tableOfContents=variant==='outline'?[
        {kind:'cover',title:'Book'},
        {kind:'section',title:'Section B',blockId:'b0004',level:2},
        {kind:'chapter',title:'Chapter A',blockId:'b0002',level:1},
        {kind:'chapter',title:'Unreferenced'},
      ]:[];
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({sourceKind:'file',fileFormat:'pdf',fullText,blocks,tableOfContents,processingLimits:[]}));
    });
  });
  const s1Port=await bind(stub);
  t.after(()=>new Promise<void>(resolve=>stub.close(()=>resolve())));
  const api=await makeApi({dataDir,s1Port,webPort:5173});
  const origin='http://127.0.0.1:'+await bind(api);
  t.after(()=>new Promise<void>(resolve=>api.close(()=>resolve())));
  const bytes=pdfFixture(3);
  const form=new FormData();
  form.set('file',new Blob([new Uint8Array(bytes)],{type:'application/pdf'}),'Book.pdf');
  form.set('context','A private course context');
  const {source}=await parse(await fetch(origin+'/api/sources',{method:'POST',body:form}),201);
  const route=origin+'/api/sources/'+source.id+'/book';
  const {book}=await parse(await fetch(route));
  assert.equal(book.context,source.context);
  assert.equal(book.structure,'s1');
  assert.equal(book.status,'partial'); // S1 included an unanchored heading.
  assert.deepEqual(book.segments.map((x)=>[x.kind,x.page,x.title]),[
    ['page',1,undefined],['chapter',2,'Chapter A'],['section',3,'Section B'],
  ]);
  assert.equal(book.warnings[0].code,'BOOK_UNANCHORED_OUTLINE');
  assert.deepEqual(book.progress,{completed:0,total:3});
  assert.deepEqual(await readdir(join(dataDir,'book-reading')),[]);
  const path=route+'/segments/'+book.segments[1].id;
  const {segment,version}=await parse(await fetch(path));
  assert.equal(version,book.version);
  assert.equal(segment.text,'Chapter A\n\nEvidence A');
  assert.equal(segment.page,2);
  assert(!segment.completed);
  assert.deepEqual(await readdir(join(dataDir,'book-reading')),[]);
  const mark=(id:string,completed:boolean,version=book.version)=>fetch(route+'/progress',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({segmentId:id,completed,version}),
  });
  await Promise.all(book.segments.slice(0,2).map((segment:{id:string})=>mark(segment.id,true).then(r=>parse(r))));
  assert.deepEqual((await parse(await fetch(route))).book.progress,{completed:2,total:3});
  assert((await parse(await fetch(path))).segment.completed);
  const reopened=await makeBookStore(dataDir,await makeSourceStore(dataDir));
  assert.deepEqual((await reopened.read(source.id)).book.progress,{completed:2,total:3});
  assert.equal((await stat(join(dataDir,'book-reading',source.id+'.json'))).mode&0o777,0o600);
  assert.equal((await parse(await mark('p999',true),404)).error.code,'BOOK_SEGMENT_NOT_FOUND');
  await parse(await mark(book.segments[1].id,false));
  assert(!(await parse(await fetch(path))).segment.completed);
  const original=await fetch(origin+'/api/sources/'+source.id+'/original');
  assert.equal(original.headers.get('content-type'),'application/pdf');
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),bytes);

  variant='pages';
  await parse(await fetch(origin+'/api/sources/'+source.id+'/prepare',{method:'POST'}));
  const {book:fallback}=await parse(await fetch(route));
  assert.equal(fallback.structure,'pages');
  assert.equal(fallback.status,'partial');
  assert.deepEqual(fallback.segments.map((x)=>x.page),[1,2,3]);
  assert.deepEqual(fallback.progress,{completed:0,total:3});
  assert.notEqual(fallback.version,book.version);
  assert.equal((await parse(await mark('p1',true),409)).error.code,'STALE_BOOK_VERSION');
  variant='empty';
  await parse(await fetch(origin+'/api/sources/'+source.id+'/prepare',{method:'POST'}));
  const {book:empty}=await parse(await fetch(route));
  assert.equal(empty.status,'empty');
  assert.equal(empty.structure,'none');
  assert.deepEqual(empty.segments,[]);
  assert.equal(empty.warnings[0].code,'BOOK_NO_SEGMENTS');
  const pdfFile=join(dataDir,source.id,'original.pdf');
  await rm(pdfFile);
  assert.equal((await parse(await fetch(route),422)).error.code,'SOURCE_UNREADABLE');
});

test('rejects non-PDF, caps page-only fallback and bounds a single reading excerpt',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-book-bounds-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const sources=await makeSourceStore(dataDir);
  const books=await makeBookStore(dataDir,sources);
  const text=await sources.create('source.txt','',Buffer.from('Example'),{kind:'text'});
  await assert.rejects(books.read(text.id),{code:'BOOK_PDF_REQUIRED'});
  const pdf=await sources.create('long.pdf','',pdfFixture(520));
  const huge='a'.repeat(79_999)+'😀'+'end';
  await sources.save({...pdf,status:'ready',prepared:{blocks:[
    {blockId:'b0001',text:huge,sourceRef:{page:1}},
    {blockId:'b0002',text:'final',sourceRef:{page:520}},
  ],tableOfContents:Array.from({length:520},(_,i)=>({kind:'page',sourceRef:{page:i+1}}))}});
  const {book}=await books.read(pdf.id);
  assert.equal(book.segments.length,500);
  assert.deepEqual(book.progress,{completed:0,total:500});
  assert(book.warnings.some(w=>w.code==='BOOK_SEGMENTS_TRUNCATED'));
  assert(book.warnings.some(w=>w.code==='BOOK_UNREADABLE_SEGMENTS'));
  const {segment}=await books.segment(pdf.id,'p1');
  assert(segment.truncated);
  assert(segment.text.isWellFormed());
  assert(segment.text.length<=80_000);
  await assert.rejects(books.mark(pdf.id,{version:book.version,segmentId:'p520',completed:true}),{code:'BOOK_SEGMENT_NOT_FOUND'});
});

const nativeS1=Number(process.env.KNOWLEDGE_TEST_S1_PORT??0);
test('book reader uses actual native S1 PDF pages and passage text',{skip:!nativeS1},async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'knowledge-book-native-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const api=await makeApi({dataDir,s1Port:nativeS1,webPort:5173});
  const origin='http://127.0.0.1:'+await bind(api);
  t.after(()=>new Promise<void>(resolve=>api.close(()=>resolve())));
  const fixture = await import(new URL('../../../tests/fixtures/pdf.mjs',import.meta.url).href) as {makePdf():Buffer};
  const form=new FormData();
  form.set('file',new Blob([new Uint8Array(fixture.makePdf())],{type:'application/pdf'}),'Book test.pdf');
  const {source}=await parse(await fetch(origin+'/api/sources',{method:'POST',body:form}),201);
  const url=origin+'/api/sources/'+source.id+'/book';
  const {book}=await parse(await fetch(url));
  assert.notEqual(book.structure,'none',JSON.stringify(book));
  assert.deepEqual([...new Set(book.segments.map(item=>item.page))],[1,2]);
  const {segment}=await parse(await fetch(url+'/segments/'+book.segments.at(-1)!.id));
  assert.equal(segment.page,2);
  assert.match(segment.text,/Second page reference/);
});
