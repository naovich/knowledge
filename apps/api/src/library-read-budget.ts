import type { Stats } from 'node:fs';

type SnapshotStats=Pick<Stats,'isFile'|'size'|'mode'|'uid'|'dev'|'ino'|'mtimeMs'|'ctimeMs'>;
export type LibraryReadHandle={
  stat():Promise<SnapshotStats>;
  read(buffer:Buffer,offset:number,length:number,position:number):Promise<{bytesRead:number}>;
};
type Limits={maxSnapshotBytes:number;maxTotalBytes:number};
type Code='snapshot_byte_limit'|'total_byte_limit'|'snapshot_changed'|'snapshot_unreadable'|'snapshot_invalid_utf8'|'read_in_progress';

export class LibraryReadBudgetError extends Error {
  readonly code:Code;
  constructor(code:Code,cause?:unknown){
    super('Lecture de l’instantané de la bibliothèque impossible : '+code,{cause});
    this.code=code;
  }
}
const chunkBytes=64*1024;
const maxByteLimit=64*1024*1024;
const positive=(value:number)=>Number.isSafeInteger(value)&&value>0&&value<=maxByteLimit;
const fail=(code:Code,cause?:unknown)=>new LibraryReadBudgetError(code,cause);
const privateFile=(stat:SnapshotStats)=>stat.isFile()&&(stat.mode&0o077)===0&&
  (!process.getuid||stat.uid===process.getuid());
const sameVersion=(initial:SnapshotStats,latest:SnapshotStats)=>
  initial.size===latest.size&&initial.dev===latest.dev&&initial.ino===latest.ino&&
  initial.mtimeMs===latest.mtimeMs&&initial.ctimeMs===latest.ctimeMs;

/** One instance per complete server-side read. Caller opens with O_NOFOLLOW and owns closing. */
export function makeLibraryReadBudget({maxSnapshotBytes,maxTotalBytes}:Limits){
  if(!positive(maxSnapshotBytes)||!positive(maxTotalBytes)||maxSnapshotBytes>maxTotalBytes)
    throw new RangeError('Invalid library snapshot byte limits.');
  let consumed=0;
  let reading=false;
  async function readUtf8(file:LibraryReadHandle):Promise<string>{
    if(reading)throw fail('read_in_progress');
    reading=true;
    try{
      const initial=await file.stat();
      const size=initial.size;
      if(!privateFile(initial)||!Number.isSafeInteger(size)||size<0)throw fail('snapshot_unreadable');
      if(size>maxSnapshotBytes)throw fail('snapshot_byte_limit');
      if(size>maxTotalBytes-consumed)throw fail('total_byte_limit');

      const chunks:string[]=[];
      const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
      const buffer=Buffer.allocUnsafe(Math.max(1,Math.min(size,chunkBytes)));
      async function read(length:number,position:number,bufferOffset=0){
        const {bytesRead}=await file.read(buffer,bufferOffset,length,position);
        if(!Number.isInteger(bytesRead)||bytesRead<0||bytesRead>length)throw fail('snapshot_unreadable');
        // Charge even bytes from an eventually rejected snapshot. A single EOF probe
        // can take the observation one byte over the limit; it is never decoded or retained.
        consumed+=bytesRead;
        return bytesRead;
      }
      function decode(bytes?:Buffer){
        try{return bytes===undefined?decoder.decode():decoder.decode(bytes,{stream:true});}
        catch(error){throw fail('snapshot_invalid_utf8',error);}
      }

      let offset=0;
      while(offset<size){
        const wanted=Math.min(buffer.length,size-offset);
        let filled=0;
        while(filled<wanted){
          const bytes=await read(wanted-filled,offset+filled,filled);
          if(!bytes)throw fail('snapshot_changed');
          filled+=bytes;
        }
        chunks.push(decode(buffer.subarray(0,filled)));
        offset+=filled;
      }
      if(await read(1,offset)){
        if(offset===maxSnapshotBytes)throw fail('snapshot_byte_limit');
        if(consumed>maxTotalBytes)throw fail('total_byte_limit');
        throw fail('snapshot_changed');
      }
      const latest=await file.stat();
      if(!privateFile(latest)||!sameVersion(initial,latest))throw fail('snapshot_changed');
      chunks.push(decode());
      return chunks.join('');
    }catch(error){
      if(error instanceof LibraryReadBudgetError)throw error;
      throw fail('snapshot_unreadable',error);
    }finally{reading=false;}
  }
  return {readUtf8};
}
