export const answerPhotoMaxBytes=8*1024*1024;
const headerLimit=256*1024,maxSide=6000,maxPixels=24_000_000;
const png=[137,80,78,71,13,10,26,10];
const jpegFrames=new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);

function dimensions(bytes:Uint8Array,mime:string){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(mime==='image/png'){
    if(bytes.length<24||!png.every((byte,i)=>bytes[i]===byte)||view.getUint32(8)!==13||view.getUint32(12)!==0x49484452)return null;
    return {width:view.getUint32(16),height:view.getUint32(20)};
  }
  if(bytes[0]!==0xff||bytes[1]!==0xd8)return null;
  let index=2;
  while(index+3<bytes.length){
    if(bytes[index++]!==0xff)return null;
    while(index<bytes.length&&bytes[index]===0xff)index++;
    const marker=bytes[index++];
    if(marker===undefined||marker===0xda||marker===0xd9||index+2>bytes.length)return null;
    const length=view.getUint16(index);
    if(length<2||index+length>bytes.length)return null;
    if(jpegFrames.has(marker)){
      if(length<8)return null;
      return {height:view.getUint16(index+3),width:view.getUint16(index+5)};
    }
    index+=length;
  }
  return null;
}

export async function inspectAnswerPhoto(file:Blob):Promise<void>{
  if(file.type!=='image/jpeg'&&file.type!=='image/png')throw Error('Choisis une photo au format JPEG ou PNG.');
  if(file.size===0)throw Error('Le fichier est vide.');
  if(file.size>answerPhotoMaxBytes)throw Error('La photo dépasse 8 Mio. Choisis une image plus légère.');
  const bytes=new Uint8Array(await file.slice(0,headerLimit).arrayBuffer());
  const size=dimensions(bytes,file.type);
  if(!size||!size.width||!size.height)throw Error('Cette photo JPEG ou PNG n’est pas lisible.');
  if(size.width>maxSide||size.height>maxSide||size.width*size.height>maxPixels)
    throw Error('La photo est trop grande en pixels. Réduis ses dimensions avant de la choisir.');
}
