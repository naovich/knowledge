import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {syncDirectory} from './durable.ts';
import {ApiError} from './model.ts';

export type LearningNoteScope={domainId:string;courseId:string;sectionId?:string;notionId?:string};
export type LearningNote={scope:LearningNoteScope;text:string;revision:number;updatedAt:string|null};
export const maxLearningNoteChars=20_000;
const maxBytes=150*1024;
const controls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const route=/^\/api\/domains\/([a-f0-9-]{36})\/courses\/([a-f0-9-]{36})(?:\/sections\/([a-f0-9-]{36})(?:\/notions\/([a-f0-9-]{36}))?)?\/learning-note$/u;
const key=(scope:LearningNoteScope)=>[scope.domainId,scope.courseId,scope.sectionId??'',scope.notionId??''].join(':');
const isRecord=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const textOkay=(text:unknown):text is string=>typeof text==='string'&&text.isWellFormed()&&text.length<=maxLearningNoteChars&&!controls.test(text);
const revisionOkay=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const readError=()=>new ApiError(422,'LEARNING_NOTE_UNREADABLE','La note personnelle enregistrée est illisible. Elle n’a pas été modifiée.');
const bad=()=>new ApiError(400,'INVALID_LEARNING_NOTE','Envoie le texte et la révision actuelle de cette note.');

export function learningNoteScope(url:string):LearningNoteScope|null{
  const match=route.exec(url);
  if(!match)return null;
  const domainId=match[1]!,courseId=match[2]!,sectionId=match[3],notionId=match[4];
  if([domainId,courseId,sectionId,notionId].some(id=>id!==undefined&&!uuid.test(id)))return null;
  return {domainId,courseId,...(sectionId?{sectionId}:{}),...(notionId?{notionId}:{})};
}

const queues=new Map<string,Promise<void>>();
export async function makeLearningNoteStore(dataDir:string){
  const directory=join(await realpath(dataDir),'learning-notes');
  await mkdir(directory,{recursive:true,mode:0o700});
  const dir=await lstat(directory);
  if(!dir.isDirectory()||(dir.mode&0o077)!==0||(process.getuid&&dir.uid!==process.getuid()))throw readError();
  const filename=(scope:LearningNoteScope)=>join(directory,createHash('sha256').update(key(scope)).digest('hex')+'.json');

  async function read(scope:LearningNoteScope):Promise<LearningNote>{
    try{
      const handle=await open(filename(scope),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await handle.stat();
        if(!stat.isFile()||stat.size>maxBytes||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))throw readError();
        const raw=await handle.readFile();
        if(raw.byteLength>maxBytes)throw readError();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
        if(!isRecord(value)||value.key!==key(scope)||!textOkay(value.text)||!revisionOkay(value.revision)||value.revision<1||
          typeof value.updatedAt!=='string'||!Number.isFinite(Date.parse(value.updatedAt)))throw readError();
        return {scope,text:value.text,revision:value.revision,updatedAt:value.updatedAt};
      }finally{await handle.close();}
    }catch(error){
      if(isRecord(error)&&error.code==='ENOENT')return {scope,text:'',revision:0,updatedAt:null};
      throw readError();
    }
  }

  async function writeFile(path:string,scope:LearningNoteScope,note:{text:string;revision:number;updatedAt:string}){
    const data=Buffer.from(JSON.stringify({key:key(scope),text:note.text,revision:note.revision,updatedAt:note.updatedAt}));
    if(data.length>maxBytes)throw new ApiError(413,'LEARNING_NOTE_TOO_LARGE','La note personnelle dépasse la limite.');
    const temp=join(directory,'.note-'+randomUUID());
    try{
      const handle=await open(temp,'wx',0o600);
      try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
      await rename(temp,path);
    }finally{await rm(temp,{force:true});}
  }

  /** E1-US07: carries a note to another key after a move (new file first, then old removed); idempotent, 0 or 1. */
  async function rebindScope(from:LearningNoteScope,to:LearningNoteScope){
    const ids=(scope:LearningNoteScope)=>[scope.domainId,scope.courseId,scope.sectionId,scope.notionId].filter(id=>id!==undefined);
    if(![...ids(from),...ids(to)].every(id=>uuid.test(id!))||key(from)===key(to))throw bad();
    const oldPath=filename(from),newPath=filename(to);
    const paths=[oldPath,newPath].sort();
    const pending=Promise.all(paths.map(path=>queues.get(path)??Promise.resolve())).then(async()=>{
      const previous=await read(from);
      if(previous.revision===0)return 0;
      const current=await read(to);
      if(current.revision===0)await writeFile(newPath,to,{text:previous.text,revision:previous.revision,updatedAt:previous.updatedAt!});
      else if(current.text!==previous.text||current.revision!==previous.revision)throw readError();
      await syncDirectory(directory);
      await rm(oldPath);
      return 1;
    });
    const tail=pending.then(()=>{},()=>{});
    for(const path of paths)queues.set(path,tail);
    try{return await pending;}finally{for(const path of paths)if(queues.get(path)===tail)queues.delete(path);}
  }

  return {
    read,
    /** E1-US07: carries a notion note to its new place key (new file first, then old removed); idempotent. */
    async rebindNotion(from:LearningNoteScope&{sectionId:string;notionId:string},place:{domainId:string;courseId:string;sectionId:string}){
      return await rebindScope(from,{domainId:place.domainId,courseId:place.courseId,sectionId:place.sectionId,notionId:from.notionId});
    },
    rebindScope,
    async save(scope:LearningNoteScope,input:unknown){
      if(!isRecord(input)||Object.keys(input).length!==2||!textOkay(input.text)||!revisionOkay(input.expectedRevision))throw bad();
      const {text,expectedRevision}=input;
      const path=filename(scope);
      const pending=(queues.get(path)??Promise.resolve()).then(async()=>{
        const current=await read(scope);
        if(current.revision!==expectedRevision)
          throw new ApiError(409,'LEARNING_NOTE_CHANGED','La note a été modifiée ailleurs. Compare les versions avant d’écraser quoi que ce soit.');
        if(current.text===text)return current;
        const saved={scope,text,revision:current.revision+1,updatedAt:new Date().toISOString()};
        if(!revisionOkay(saved.revision))throw readError();
        const data=Buffer.from(JSON.stringify({key:key(scope),text,revision:saved.revision,updatedAt:saved.updatedAt}));
        if(data.length>maxBytes)throw new ApiError(413,'LEARNING_NOTE_TOO_LARGE','La note personnelle dépasse la limite.');
        const temp=join(directory,'.note-'+randomUUID());
        try{
          const handle=await open(temp,'wx',0o600);
          try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
          await rename(temp,path);
        }finally{await rm(temp,{force:true});}
        return saved;
      });
      const tail=pending.then(()=>{},()=>{});queues.set(path,tail);
      try{return await pending;}finally{if(queues.get(path)===tail)queues.delete(path);}
    },
  };
}
