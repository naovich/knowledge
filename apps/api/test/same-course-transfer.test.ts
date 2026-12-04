import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,readFile,rm,stat,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { makeApi } from '../src/server.ts';
import { makeSourceStore } from '../src/storage.ts';
import type { StructureNode } from '../src/course-structure.ts';
import type { Notion } from '../src/notions.ts';

const id=(n:number)=>String(n).padStart(8,'0')+'-1234-4234-8234-123456789012';
type Preview={status:'ready'|'rename_required'|'no_op';fingerprint:string;beforePath:string[];afterPath:string[];conflicts?:string[]};
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'knowledge-course-transfer-'));
  const server=await makeApi({dataDir:root,s1Port:1,webPort:5173});
  const cleanup=async()=>{
    if(server.listening)await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
    await rm(root,{force:true,recursive:true});
  };
  try{
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const call=(method:string,path:string,body?:unknown)=>fetch(base+path,{
      method,...(body===undefined?{}:{headers:{'content-type':'application/json; charset=utf-8'},body:JSON.stringify(body)}),
    });
    async function add<T={id:string}>(path:string,body:unknown,field:string){
      const response=await call('POST',path,body);
      assert.equal(response.status,201);
      return (await response.json() as Record<string,T>)[field]!;
    }
    const {id:domainId}=await add('/api/domains',{name:'Physique'},'domain');
    const parent='/api/domains/'+domainId+'/courses';
    const {id:courseId}=await add(parent,{name:'Mécanique',level:'beginner'},'course');
    const {id:foreignCourse}=await add(parent,{name:'Optique',level:'beginner'},'course');
    const course=parent+'/'+courseId,path=course+'/structure',foreignPath=parent+'/'+foreignCourse+'/structure';
    const make=(kind:string,parentId:string,name:string)=>add<StructureNode>(path,{kind,parentId,name},'node');
    const a=await make('module',courseId,'Module A'),b=await make('module',courseId,'Module B'),
      c=await make('module',courseId,'Module C');
    const chapter=await make('chapter',a.id,'Lois de Newton'),keep=await make('chapter',a.id,'Expériences'),
      dest=await make('chapter',b.id,'Révision');
    const section=await make('section',chapter.id,'Forces'),otherSection=await make('section',dest.id,'Énergie');
    const foreign=await add<StructureNode>(foreignPath,{kind:'module',parentId:foreignCourse,name:'Ailleurs'},'node');
    const snapshot=join(root,'course-structure',domainId+'-'+courseId+'.json');
    async function preview(body:unknown){
      const r=await call('POST',path+'/move-preview',body);
      assert.equal(r.status,200,await r.clone().text());
      return await r.json() as Preview;
    }
    async function nodes(response:Response){
      assert.equal(response.status,200,await response.clone().text());
      return (await response.json() as {nodes:StructureNode[]}).nodes;
    }
    return {root,cleanup,call,add,preview,nodes,a,b,c,chapter,keep,dest,section,otherSection,foreign,domainId,courseId,course,path,snapshot,make};
  }catch(error){await cleanup();throw error;}
}
async function error(response:Response,status:number,code:string){
  assert.equal(response.status,status,await response.clone().text());
  assert.equal((await response.json() as {error:{code:string}}).error.code,code);
}

test('moves a chapter then a section within a course, preserves local notion links, tags, attachments and review history',async()=>{
  const f=await fixture();
  try{
    const collection=(sectionId:string)=>f.course+'/sections/'+sectionId+'/notions';
    const central=await f.add<Notion>(collection(f.section.id),{name:'Notion de Force',definition:'Description'},'notion');
    const peer=await f.add<Notion>(collection(f.otherSection.id),{name:'Autre notion'},'notion');
    const scope={domainId:f.domainId,courseId:f.courseId},notionPath=collection(f.section.id)+'/'+central.id;
    const linksPath=notionPath+'/links';
    const link=await f.add<{id:string}>(linksPath,{target:{...scope,sectionId:f.otherSection.id,notionId:peer.id},note:'Lien de test'},'link');
    const tag=await f.add('/api/tags',{label:'À relire',scope:{kind:'global'}},'tag');
    const query=new URLSearchParams({...scope,sectionId:f.section.id});
    const tags='/api/tag-associations/notion/'+central.id;
    assert.equal((await f.call('PUT',tags+'/'+tag.id+'?'+query)).status,200);

    const data=await makeSourceStore(f.root);
    const original=await data.create('source.txt','',Buffer.from('Texte fictif'),{kind:'text'});
    const sourcePath='/api/sources/'+original.id+'/attachments';
    const attachment=await f.add<{id:string}>(sourcePath,{target:{...scope,kind:'notion',sectionId:f.section.id,id:central.id},role:'reference'},'attachment');
    const target={...scope,sectionId:f.section.id,notionId:central.id};
    const review=await f.add<{id:string;revision:number}>('/api/study-reviews',{target,dueDate:'2026-12-01',reason:'entretien'},'plan');
    const completed=await f.call('POST','/api/study-reviews/'+review.id+'/session',
      {expectedRevision:review.revision,assessment:'recalled',nextDueDate:'2026-12-06',responseNote:'Historique fictif'});
    assert.equal(completed.status,200);

    const before=(await f.nodes(await f.call('GET',f.path)));
    const snapshot=await readFile(f.snapshot),ino=(await stat(f.snapshot)).ino;
    const move={nodeId:f.chapter.id,destinationParentId:f.b.id};
    const chapterPreview=await f.preview(move);
    assert.deepEqual(chapterPreview.beforePath,['Module A','Lois de Newton']);
    assert.deepEqual(chapterPreview.afterPath,['Module B','Lois de Newton']);
    assert.equal(chapterPreview.status,'ready');
    assert.match(chapterPreview.fingerprint,/^[a-f0-9]{64}$/);
    assert.deepEqual(await readFile(f.snapshot),snapshot);
    assert.equal((await stat(f.snapshot)).ino,ino);

    const result=await f.nodes(await f.call('POST',f.path+'/move',{...move,expectedFingerprint:chapterPreview.fingerprint}));
    assert.deepEqual(result.find(node=>node.id===f.chapter.id),{...f.chapter,parentId:f.b.id,position:1,revision:f.chapter.revision+1});
    assert.deepEqual(result.find(node=>node.id===f.keep.id),{...f.keep,position:0});
    assert.deepEqual(result.find(node=>node.id===f.section.id),before.find(node=>node.id===f.section.id));

    const sectionMove={nodeId:f.section.id,destinationParentId:f.dest.id};
    const sectionPreview=await f.preview(sectionMove);
    assert.deepEqual(sectionPreview.afterPath,['Module B','Révision','Forces']);
    const after=await f.nodes(await f.call('POST',f.path+'/move',{...sectionMove,expectedFingerprint:sectionPreview.fingerprint}));
    assert.deepEqual(after.find(node=>node.id===f.section.id),{...f.section,parentId:f.dest.id,position:1,revision:f.section.revision+1});
    assert.deepEqual((await (await f.call('GET',notionPath)).json() as {notion:Notion}).notion,central);
    assert.equal((await (await f.call('GET',linksPath)).json() as {links:{id:string}[]}).links[0]?.id,link.id);
    assert.equal((await (await f.call('GET',tags+'?'+query)).json() as {tags:{id:string}[]}).tags[0]?.id,tag.id);
    const attached=(await (await f.call('GET',sourcePath)).json() as {attachments:{id:string;target:{chapterName:string;moduleName:string}}[]}).attachments[0];
    assert.equal(attached?.id,attachment.id);
    assert.equal(attached?.target.chapterName,'Révision');
    assert.equal(attached?.target.moduleName,'Module B');
    const current=(await (await f.call('GET','/api/study-reviews')).json() as {plans:{id:string;sessions:{responseNote:string}[]}[]}).plans[0];
    assert.equal(current?.id,review.id);
    assert.equal(current?.sessions[0]?.responseNote,'Historique fictif');
  }finally{await f.cleanup();}
});

test('rejects stale/replayed or foreign intent, prompts for homonyms, preserves bytes on no-op, and serializes competing moves',async()=>{
  const f=await fixture();
  try{
    await f.make('chapter',f.b.id,' LOIS   DE NEWTON ');
    const a={nodeId:f.chapter.id,destinationParentId:f.b.id};
    const needsRename=await f.preview(a);
    assert.equal(needsRename.status,'rename_required');
    assert.deepEqual(needsRename.conflicts,['LOIS   DE NEWTON']);
    const before=await readFile(f.snapshot),beforeInode=(await stat(f.snapshot)).ino;
    await error(await f.call('POST',f.path+'/move',{...a,expectedFingerprint:needsRename.fingerprint}),409,'STRUCTURE_MOVE_RENAME_REQUIRED');
    await error(await f.call('POST',f.path+'/move',{...a,rename:'Dynamique',expectedFingerprint:needsRename.fingerprint}),409,'STALE_STRUCTURE_MOVE');
    await error(await f.call('POST',f.path+'/move-preview',{...a,destinationParentId:f.foreign.id}),404,'STRUCTURE_NODE_NOT_FOUND');
    await error(await f.call('POST',f.path+'/move-preview',{nodeId:f.a.id,destinationParentId:f.b.id}),400,'INVALID_STRUCTURE_MOVE');
    await error(await f.call('POST',f.path+'/move-preview',{...a,rename:'x'.repeat(5000)}),413,'STRUCTURE_BODY_TOO_LARGE');
    const originalParent={nodeId:f.chapter.id,destinationParentId:f.a.id},noOp=await f.preview(originalParent);
    assert.equal(noOp.status,'no_op');
    assert.equal((await f.call('POST',f.path+'/move',{...originalParent,expectedFingerprint:noOp.fingerprint})).status,200);
    assert.deepEqual(await readFile(f.snapshot),before);
    assert.equal((await stat(f.snapshot)).ino,beforeInode);

    const aReady={...a,rename:'Dynamique'},bReady={...a,destinationParentId:f.c.id};
    const options:(typeof a&{rename?:string;expectedFingerprint:string})[]=await Promise.all([aReady,bReady].map(async choice=>({...choice,expectedFingerprint:(await f.preview(choice)).fingerprint})));
    const replies=await Promise.all(options.map(body=>f.call('POST',f.path+'/move',body)));
    assert.deepEqual(replies.map(response=>response.status).sort(),[200,409]);
    await error(replies.find(response=>response.status===409)!,409,'STALE_STRUCTURE_MOVE');
    const selected=options[replies.findIndex(response=>response.status===200)]!;
    const after=await f.nodes(await f.call('GET',f.path));
    assert.equal(after.find(node=>node.id===f.chapter.id)?.parentId,selected.destinationParentId);
    assert.equal(after.find(node=>node.id===f.chapter.id)?.name,selected.rename??f.chapter.name);
    await error(await f.call('POST',f.path+'/move',selected),409,'STALE_STRUCTURE_MOVE');
  }finally{await f.cleanup();}
});

test('bounded preview and commit fail closed on oversized, malformed and stale snapshots',async()=>{
  const f=await fixture();
  try{
    const choice={nodeId:f.chapter.id,destinationParentId:f.b.id};
    const preview=await f.preview(choice);
    const commit={...choice,expectedFingerprint:preview.fingerprint};
    let bytes=Buffer.alloc(4*1024*1024+1,0x20);
    await writeFile(f.snapshot,bytes);
    await error(await f.call('POST',f.path+'/move-preview',choice),413,'STRUCTURE_MOVE_CAPACITY');
    await error(await f.call('POST',f.path+'/move',commit),413,'STRUCTURE_MOVE_CAPACITY');
    assert.deepEqual(await readFile(f.snapshot),bytes);
    const fake={...f.section,parentId:id(404),position:0};
    bytes=Buffer.from(JSON.stringify({schemaVersion:1,nodes:[fake]}));
    await writeFile(f.snapshot,bytes);
    await error(await f.call('POST',f.path+'/move-preview',choice),422,'STRUCTURE_MOVE_UNAVAILABLE');
    await error(await f.call('POST',f.path+'/move',commit),422,'STRUCTURE_MOVE_UNAVAILABLE');
    assert.deepEqual(await readFile(f.snapshot),bytes);
  }finally{await f.cleanup();}
});
