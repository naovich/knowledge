import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import {makeCourseStructureStore} from '../src/course-structure.ts';
import {createLibraryStructuralClock} from '../src/library-structural-clock.ts';
import {makeNotionStore,type BookOrigin} from '../src/notions.ts';

const id=(n:number)=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');

test('course-structure tracks create, update and reorder without tracking passive reads',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-clock-structure-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const clock=createLibraryStructuralClock();
  const scopeEntered=Promise.withResolvers<void>(),scopeExit=Promise.withResolvers<void>();
  let block=true;
  const store=await makeCourseStructureStore(dir,async()=>{
    if(block){scopeEntered.resolve();await scopeExit.promise;}
  },clock);
  const domain=id(1),course=id(2);
  assert.equal(clock.observeIdle(),0);
  const pending=store.create(domain,course,{kind:'module',parentId:course,name:'Premier module'});
  await scopeEntered.promise;
  assert.equal(clock.observeIdle(),null,'a preview cannot validate while a write is entering its scope');
  scopeExit.resolve();block=false;
  const first=await pending;
  assert.equal(clock.observeIdle(),1);
  assert.equal((await store.get(domain,course,first.id)).name,'Premier module');
  assert.equal(clock.observeIdle(),1);
  const second=await store.create(domain,course,{kind:'module',parentId:course,name:'Second module'});
  const renamed=await store.update(domain,course,first.id,{name:'Module renommé',expectedRevision:1});
  assert.equal(renamed.revision,2);
  const order=[second.id,first.id];
  assert.deepEqual((await store.reorder(domain,course,{parentId:course,order,expectedOrder:[first.id,second.id]})).map(node=>node.id),order);
  assert.deepEqual((await store.list(domain,course)).map(node=>node.id),order);
  assert.equal(clock.observeIdle(),4);
  await assert.rejects(store.update(domain,course,first.id,{name:'Ancienne révision',expectedRevision:1}));
  assert.equal(clock.observeIdle(),5,'a rejected guarded operation releases and conservatively invalidates');
});

test('shared scope clock covers async book origin verification, queued notion writes and their atomic commits',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-clock-notion-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const clock=createLibraryStructuralClock();
  const structure=await makeCourseStructureStore(dir,async()=>{},clock);
  const domain=id(1),course=id(2);
  const module=await structure.create(domain,course,{kind:'module',parentId:course,name:'Module'});
  const chapter=await structure.create(domain,course,{kind:'chapter',parentId:module.id,name:'Chapitre'});
  const section=await structure.create(domain,course,{kind:'section',parentId:chapter.id,name:'Section'});
  const resolveSection=async(d:string,c:string,s:string)=>await structure.get(d,c,s);
  const notions=await makeNotionStore(dir,resolveSection,clock);
  const untrackedReader=await makeNotionStore(dir,resolveSection);
  const checkpoint=clock.observeIdle()!;
  const entered=Promise.withResolvers<void>(),exit=Promise.withResolvers<BookOrigin>();
  const book=notions.createFromBook(domain,course,section.id,{name:'Du livre'},async()=>{
    entered.resolve();return await exit.promise;
  });
  await entered.promise;
  assert.equal(clock.observeIdle(),null);
  assert.equal(clock.isUnchanged(checkpoint),false);
  assert.deepEqual(await untrackedReader.list(domain,course,section.id),[]);
  const additional=notions.create(domain,course,section.id,{name:'Notion ordinaire'});
  const renamed=await structure.update(domain,course,chapter.id,{name:'Chapitre renommé',expectedRevision:1});
  assert.equal(renamed.name,'Chapitre renommé');
  assert.equal(clock.observeIdle(),null,'the book reservation holds even after another store commits');
  const origin={sourceId:id(15),version:'c'.repeat(64),segmentId:'p1',label:'Livre · Page 1',page:1};
  exit.resolve(origin);
  const [bookish,ordinary]=await Promise.all([book,additional]);
  assert.equal(clock.observeIdle(),checkpoint+3);
  assert.deepEqual((await untrackedReader.get(domain,course,section.id,bookish.id)).bookOrigin,origin);
  await notions.update(domain,course,section.id,ordinary.id,{expectedRevision:1,name:'Notion révisée'});
  assert.equal(clock.observeIdle(),checkpoint+4);
  assert.equal((await notions.get(domain,course,section.id,ordinary.id)).name,'Notion révisée');
  assert.equal(clock.observeIdle(),checkpoint+4);
  await assert.rejects(notions.createFromBook(domain,course,section.id,{name:'Échec réservé'},async()=>{throw new Error('proof failed');}));
  assert.equal(clock.observeIdle(),checkpoint+5);
  assert.deepEqual(new Set((await notions.list(domain,course,section.id)).map(value=>value.name)),new Set(['Notion révisée','Du livre']));
});
