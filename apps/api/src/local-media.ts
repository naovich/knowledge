export type MediaKind = 'audio' | 'video';
export const isMediaKind=(value:unknown):value is MediaKind=>value==='audio'||value==='video';

export const mediaFormat = {
  audio:{extension:'wav',mime:'audio/wav',declared:['audio/wav','audio/x-wav','audio/wave','audio/vnd.wave']},
  video:{extension:'mp4',mime:'video/mp4',declared:['video/mp4']},
} as const;

/** Validate a bounded, ordinary PCM RIFF/WAVE container, not just its extension or magic. */
export function isPcmWave(file:Buffer):boolean{
  if(file.length<44||file.toString('latin1',0,4)!=='RIFF'||file.readUInt32LE(4)!==file.length-8||
    file.toString('latin1',8,12)!=='WAVE')return false;
  let frameSize=0,dataSize=0,offset=12;
  for(let chunks=0;offset<file.length&&chunks<4096;chunks++){
    if(file.length-offset<8)return false;
    const type=file.toString('latin1',offset,offset+4),size=file.readUInt32LE(offset+4);
    const start=offset+8,end=start+size,next=end+(size&1);
    if(next>file.length)return false;
    if(type==='fmt '){
      if(frameSize||(size!==16&&size!==18)||file.readUInt16LE(start)!==1||
        (size===18&&file.readUInt16LE(start+16)!==0))return false;
      const channels=file.readUInt16LE(start+2),rate=file.readUInt32LE(start+4);
      const byteRate=file.readUInt32LE(start+8),align=file.readUInt16LE(start+12),bits=file.readUInt16LE(start+14);
      if(channels<1||channels>8||rate<8000||rate>192000||![8,16,24,32].includes(bits)||
        align!==channels*(bits/8)||byteRate!==rate*align)return false;
      frameSize=align;
    }else if(type==='data'){
      if(!frameSize||dataSize||!size||size%frameSize!==0)return false;
      dataSize=size;
    }
    offset=next;
  }
  return offset===file.length&&frameSize>0&&dataSize>0;
}

type Box={name:string;start:number;end:number};
const brands=new Set(['isom','iso2','iso3','iso4','iso5','iso6','mp41','mp42','avc1','hvc1','hev1','av01','M4V ','dash']);
/** Reject arbitrary data, audio-only MP4, external metadata references, and invalid box bounds at intake.
 * The native S1 tools are responsible for supported codecs and actual decodability. */
export function isMp4Video(file:Buffer):boolean{
  let budget=12_000;
  function boxes(start:number,end:number):Box[]|null{
    const found:Box[]=[];
    for(let offset=start;offset<end;){
      if(--budget<0||end-offset<8)return null;
      const size32=file.readUInt32BE(offset),name=file.toString('latin1',offset+4,offset+8);
      let header=8,size=size32;
      if(size32===1){
        if(end-offset<16)return null;
        const extended=file.readBigUInt64BE(offset+8);
        if(extended>BigInt(end-offset))return null;
        header=16;size=Number(extended);
      }else if(size32===0)size=end-offset;
      if(size<header||size>end-offset)return null;
      found.push({name,start:offset+header,end:offset+size});
      offset+=size;
    }
    return found;
  }
  const top=boxes(0,file.length);
  if(!top||top[0]?.name!=='ftyp'||top.filter(b=>b.name==='ftyp').length!==1)return false;
  const ftyp=top[0];
  const brandBytes=ftyp.end-ftyp.start;
  if(brandBytes<8||brandBytes>256||brandBytes%4)return false;
  const brandList=[file.toString('latin1',ftyp.start,ftyp.start+4)];
  for(let pos=ftyp.start+8;pos<ftyp.end;pos+=4)brandList.push(file.toString('latin1',pos,pos+4));
  if(!brandList.some(brand=>brands.has(brand))||!top.some(b=>b.name==='mdat'&&b.end>b.start))return false;
  const movies=top.filter(b=>b.name==='moov');
  if(movies.length!==1)return false;
  const movie=boxes(movies[0]!.start,movies[0]!.end);
  if(!movie)return false;
  let video=false;
  for(const track of movie.filter(b=>b.name==='trak')){
    const trackBoxes=boxes(track.start,track.end);
    if(!trackBoxes)return false;
    const media=trackBoxes.filter(b=>b.name==='mdia');
    if(media.length!==1)return false;
    const mediaBoxes=boxes(media[0]!.start,media[0]!.end);
    if(!mediaBoxes)return false;
    const handlers=mediaBoxes.filter(b=>b.name==='hdlr');
    if(handlers.length!==1||handlers[0]!.end-handlers[0]!.start<24)return false;
    const h=handlers[0]!;
    if(file.toString('latin1',h.start+8,h.start+12)==='vide')video=true;
    // dref flags must say the payload is self-contained; never let a file trigger URL or path I/O.
    const infos=mediaBoxes.filter(b=>b.name==='minf');
    if(infos.length!==1)return false;
    const info=boxes(infos[0]!.start,infos[0]!.end);
    if(!info)return false;
    const dataInfo=info.filter(b=>b.name==='dinf');
    if(dataInfo.length!==1)return false;
    const data=boxes(dataInfo[0]!.start,dataInfo[0]!.end);
    if(!data)return false;
    const refs=data.filter(b=>b.name==='dref');
    if(refs.length!==1||refs[0]!.end-refs[0]!.start<8)return false;
    const r=refs[0]!;
    if(file.readUInt32BE(r.start)!==0)return false;
    const entries=boxes(r.start+8,r.end);
    if(!entries?.length||entries.length!==file.readUInt32BE(r.start+4)||entries.some(ref=>
      ref.name!=='url '||ref.end-ref.start!==4||file.readUInt32BE(ref.start)!==1,
    ))return false;
  }
  return video;
}
