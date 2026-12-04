import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { isMp4Video, isPcmWave } from '../src/local-media.ts';
import type { Source } from '../src/model.ts';
import { makeApi } from '../src/server.ts';

const sample='Une transcription de test.';
const wave=()=>{
  const data=Buffer.alloc(204);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVE',8);
  data.write('fmt ',12);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);
  data.write('data',36);data.writeUInt32LE(data.length-44,40);
  return data;
};
/** Structural-only MP4 test stub; the separate native proof exercises decoded media. */
const mp4=(kind='vide',external=false)=>{
  const box=(name:string,...parts:Buffer[])=>{
    const hdr=Buffer.alloc(8);hdr.writeUInt32BE(hdr.length+parts.reduce((n,p)=>n+p.length,0));hdr.write(name,4);
    return Buffer.concat([hdr,...parts]);
  };
  const hdlr=Buffer.alloc(24);hdlr.write(kind,8);
  const local=Buffer.alloc(4);local.writeUInt32BE(external?0:1);
  const dref=Buffer.alloc(8);dref.writeUInt32BE(1,4);
  return Buffer.concat([
    box('ftyp',Buffer.from('isom\0\0\0\0isommp42','latin1')),box('mdat',Buffer.from('fixture data')),
    box('moov',box('trak',box('mdia',box('hdlr',hdlr),
      box('minf',box('dinf',box('dref',dref,box('url ',local))))))),
  ]);
};

const listen=async(s:Server)=>{s.listen(0,'127.0.0.1');await once(s,'listening');return (s.address() as AddressInfo).port;};
const close=async(s:Server)=>await new Promise<void>((resolve,reject)=>{
  s.close(error=>error?reject(error):resolve());s.closeAllConnections();
});
const read=async<T>(response:Response,status:number)=>{
  const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value as T;
};

test('accepts only structurally valid PCM WAVE or self-contained MP4 with a video track',()=>{
  const audio=wave(),video=mp4();
  assert(isPcmWave(audio));assert(isMp4Video(video));
  assert(!isPcmWave(audio.subarray(0,audio.length-1)));
  const invalid=Buffer.from(audio);invalid.writeUInt16LE(3,20);assert(!isPcmWave(invalid)); // Float WAV not supported.
  assert(!isMp4Video(video.subarray(0,video.length-1)));
  assert(!isMp4Video(mp4('soun')));
  assert(!isMp4Video(mp4('vide',true)));
  assert(!isMp4Video(Buffer.from('0000ftypisom')));
});

test('imports WAV and MP4 through loopback S1 native, retains timestamps/duration and original after restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-media-'));
  type Uploaded={kind:string;filename:string;mimeType:string};
  const calls:{source:Uploaded; mode:unknown; bytes:Buffer; options?:unknown}[]=[];
  let reply:'normal'|'partial'|'empty'|'error'='normal';
  const s1=createServer(async(req,res)=>{
    assert.equal(req.url,'/v1/document/prepare');
    const parts:Buffer[]=[];
    for await(const part of req)parts.push(part);
    const form=await new Response(Buffer.concat(parts),{headers:{'content-type':req.headers['content-type']!}}).formData();
    const source=JSON.parse(String(form.get('source'))) as Uploaded;
    const file=form.get('file');
    assert(file instanceof File);
    calls.push({source,mode:req.headers['x-execution-mode'],bytes:Buffer.from(await file.arrayBuffer()),options:JSON.parse(String(form.get('options')))});
    if(reply==='error'){res.writeHead(503).end();return;}
    const sourceRef=reply==='partial'?{timestampStartSec:1.75,timestampEndSec:1.25}:{timestampStartSec:0,timestampEndSec:1.25};
    const payload={sourceKind:source.kind,metadata:{durationSec:2.5},fullText:reply==='empty'?'':sample,
      blocks:reply==='empty'?[]:[
        {blockId:'b0001',kind:'transcript',sourceRef,fullTextRange:{start:0,end:sample.length,unit:'character',format:'plain'}},
      ],processingLimits:reply==='empty'?[{code:'TRANSCRIPTION_PARTIAL',message:'Aucune parole détectée.'}]:[]};
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(payload));
  });
  const s1Port=await listen(s1);
  let api=await makeApi({dataDir:dir,s1Port,webPort:5173,maxMediaBytes:4096});
  let apiPort=await listen(api);
  const url=(path:string)=>'http://127.0.0.1:'+apiPort+path;
  const upload=(kind:string,data:Buffer,name:string,type:string)=>{
    const form=new FormData();
    form.set('context','Cours sans envoi externe');
    form.set('file',new Blob([new Uint8Array(data)],{type}),name);
    return fetch(url('/api/sources/'+kind),{method:'POST',body:form});
  };
  try{
    const wav=wave(),movie=mp4();
    const audio=await read<{source:Source}>(await upload('audio',wav,'Cours.wav','audio/x-wav'),201);
    const video=await read<{source:Source}>(await upload('video',movie,'Cours.mp4','video/mp4'),201);
    for(const [kind,mime,entry,bytes] of [
      ['audio','audio/wav',audio.source,wav],['video','video/mp4',video.source,movie],
    ] as const){
      assert.equal(entry.kind,kind);assert.equal(entry.status,'ready');
      assert.equal(entry.prepared?.fullText,sample);assert.equal(entry.prepared?.metadata?.durationSec,2.5);
      assert.deepEqual(entry.prepared?.blocks?.[0]?.sourceRef,{timestampStartSec:0,timestampEndSec:1.25});
      assert.equal(entry.prepared?.blocks?.[0]?.kind,'transcript');
      const sent=calls.find(item=>item.source.kind===kind)!;
      assert.deepEqual(sent.bytes,bytes);assert.equal(sent.source.mimeType,mime);assert.equal(sent.mode,'native');
      assert.deepEqual(sent.options,{outputs:['fullText','blocks','tableOfContents','processingLimits'],
        segmentation:'syntactic',textFormat:'plain',assetDelivery:'metadata_only'});
      const original=await fetch(url('/api/sources/'+entry.id+'/original'));
      assert.equal(original.status,200);assert.equal(original.headers.get('content-type'),mime);
      assert.match(original.headers.get('content-disposition')??'',/^attachment;/);
      assert.deepEqual(Buffer.from(await original.arrayBuffer()),bytes);
      assert.equal((await lstat(join(dir,entry.id,kind==='audio'?'original.wav':'original.mp4'))).mode&0o777,0o600);
    }
    await close(api);
    api=await makeApi({dataDir:dir,s1Port,webPort:5173,maxMediaBytes:4096});apiPort=await listen(api);
    assert.deepEqual((await read<{source:Source}>(await fetch(url('/api/sources/'+video.source.id)),200)).source,video.source);
    assert.deepEqual((await read<{sources:Source[]}>(await fetch(url('/api/sources')),200)).sources.map(s=>s.kind).sort(),['audio','video']);
    assert.equal((await upload('audio',Buffer.alloc(0),'vide.wav','audio/wav')).status,400);
    assert.equal((await upload('audio',wav,'faux.wav','video/mp4')).status,415);
    assert.equal((await upload('video',mp4('soun'),'audio.mp4','video/mp4')).status,415);
    assert.equal((await upload('video',mp4('vide',true),'remote.mp4','video/mp4')).status,415);
    assert.equal((await upload('audio',Buffer.alloc(4097),'gros.wav','audio/wav')).status,413);
    assert.equal(calls.length,2);

    const retry=async(id:string)=>(await read<{source:Source}>(await fetch(url('/api/sources/'+id+'/prepare'),{method:'POST'}),200)).source;
    reply='partial';
    const incomplete=await retry(video.source.id);
    assert.equal(incomplete.status,'partial');assert.equal(incomplete.prepared?.blocks?.[0]?.sourceRef,undefined);
    assert(incomplete.prepared?.processingLimits?.some(limit=>limit.code==='TRANSCRIPT_TIMECODES_PARTIAL'));
    reply='error';
    const failed=await retry(video.source.id);
    assert.equal(failed.status,'error');assert.equal(failed.prepared?.fullText,sample);
    assert.match(failed.error??'',/média original et le dernier résultat sont conservés/);
    reply='empty';
    const empty=await retry(audio.source.id);
    assert.equal(empty.status,'empty');assert.equal(empty.prepared?.processingLimits?.[0]?.code,'TRANSCRIPTION_PARTIAL');
    assert.deepEqual(Buffer.from(await (await fetch(url('/api/sources/'+audio.source.id+'/original'))).arrayBuffer()),wav);
  }finally{await close(api);await close(s1);await rm(dir,{recursive:true,force:true});}
});
