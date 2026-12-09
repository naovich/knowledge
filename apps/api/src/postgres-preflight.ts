import {constants} from 'node:fs';
import {lstat,open,readdir,realpath} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {courseNameKey,readCourseFields} from './courses.ts';
import {readDomainFields} from './domains.ts';

const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const privateMode=(info:{mode:number;uid:number})=>
  (info.mode&0o077)===0&&(!process.getuid||info.uid===process.getuid());
const exists=async(path:string)=>lstat(path).catch((error:NodeJS.ErrnoException)=>{
  if(error.code==='ENOENT')return null;throw error;
});
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const timestamp=(value:unknown)=>{
  if(typeof value!=='string')return false;
  const time=new Date(value);
  return Number.isFinite(time.getTime())&&time.toISOString()===value;
};
const historicalRevision=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=1&&value<=2147483647;
const validText=(value:unknown)=>typeof value==='string'&&value.isWellFormed();
type Blocker='INVALID_DOMAIN_SNAPSHOT'|'INVALID_COURSE_SNAPSHOT'|'ORPHAN_COURSE_SNAPSHOT'|'DUPLICATE_COURSE_ID'|'UNSAFE_FILE_STORE'|'NO_FILE_STORE';
type Preflight={scope:'domains_and_courses';readyForScope:boolean;counts:{domains:number;courses:number;legacyRevisions:number};blockers:Blocker[];otherDataUnchanged:true};

async function safeDirectory(path:string){
  const found=await exists(path);
  if(!found)return null;
  if(!found.isDirectory()||!privateMode(found))throw Error('unsafe');
  return path;
}

/** Bounded read-only inspection; no storage constructors, database or API. */
export async function inspectPostgresFilePreflight(directory:string):Promise<Preflight>{
  if(!isAbsolute(directory))throw new Error('Donne un chemin absolu vers une copie arrêtée du dossier fichier.');
  const source=await safeDirectory(directory);
  if(!source)throw new Error('Dossier fichier introuvable.');
  const root=await realpath(source);
  if(await exists(join(root,'.knowledge-postgres')))throw new Error('Ce dossier appartient déjà au pilote PostgreSQL.');
  const blockers=new Set<Blocker>();
  const counts={domains:0,courses:0,legacyRevisions:0};
  const domainIds=new Set<string>(),courseIds=new Set<string>();
  let total=0;
  async function snapshot(path:string){
    const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const before=await file.stat();
      const capacity=4*1024*1024;
      if(!before.isFile()||!privateMode(before)||before.size>capacity||total+before.size>32*1024*1024)throw Error('unsafe');
      const buf=Buffer.alloc(before.size+1);
      let offset=0;
      while(offset<buf.length){
        const {bytesRead}=await file.read(buf,offset,buf.length-offset,offset);
        if(!bytesRead)break;
        offset+=bytesRead;
      }
      const after=await file.stat();
      if(offset!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)
        throw Error('changed');
      total+=offset;
      return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,offset))) as unknown;
    }finally{await file.close();}
  }
  async function existingStore(name:string){
    try{return await safeDirectory(join(root,name));}
    catch{blockers.add('UNSAFE_FILE_STORE');return null;}
  }
  const domains=await existingStore('domains');
  if(domains){
    try{
      const file=join(domains,'index.json');
      if(await exists(file)){
        const o=await snapshot(file);
        if(!record(o)||o.schemaVersion!==1||!Array.isArray(o.domains))throw Error('shape');
        for(const row of o.domains){
          if(!record(row)||typeof row.id!=='string'||!id.test(row.id)||domainIds.has(row.id)||!historicalRevision(row.revision)
            ||!timestamp(row.createdAt)||!timestamp(row.updatedAt)||
            ![row.name,row.description,row.goal].every(validText))throw Error('domain');
          const fields=readDomainFields({name:row.name,description:row.description,goal:row.goal},false).fields;
          if(fields.name!==row.name||fields.description!==row.description||fields.goal!==row.goal)throw Error('normalization');
          domainIds.add(row.id);
          counts.domains++;
        }
      }
    }catch{blockers.add('INVALID_DOMAIN_SNAPSHOT');}
  }
  const courses=await existingStore('courses');
  if(!domains&&!courses&&!blockers.size)blockers.add('NO_FILE_STORE');
  if(courses){
    const names=(await readdir(courses)).filter(name=>name.endsWith('.json')).sort();
    if(names.length>2048)blockers.add('INVALID_COURSE_SNAPSHOT');
    for(const name of names.slice(0,2048)){
      const parent=name.slice(0,-5);
      if(!id.test(parent)||!domainIds.has(parent)){blockers.add('ORPHAN_COURSE_SNAPSHOT');continue;}
      try{
        const o=await snapshot(join(courses,name)),localNames=new Set<string>();
        if(!record(o)||o.schemaVersion!==1||!Array.isArray(o.courses))throw Error('shape');
        for(const row of o.courses){
          if(!record(row)||typeof row.id!=='string'||!id.test(row.id)||row.domainId!==parent
            ||(row.revision!==undefined&&!historicalRevision(row.revision))||!timestamp(row.createdAt)||!timestamp(row.updatedAt)
            ||![row.name,row.description,row.goal].every(validText))throw Error('course');
          const fields=readCourseFields({name:row.name,level:row.level,description:row.description,goal:row.goal});
          if(fields.name!==row.name||fields.description!==row.description||fields.goal!==row.goal
            ||localNames.has(courseNameKey(fields.name)))throw Error('name');
          if(courseIds.has(row.id)){blockers.add('DUPLICATE_COURSE_ID');continue;}
          localNames.add(courseNameKey(fields.name));
          courseIds.add(row.id);
          counts.courses++;
          if(row.revision===undefined)counts.legacyRevisions++;
        }
      }catch{blockers.add('INVALID_COURSE_SNAPSHOT');}
    }
  }
  return {scope:'domains_and_courses',readyForScope:blockers.size===0,counts,blockers:[...blockers],otherDataUnchanged:true};
}
