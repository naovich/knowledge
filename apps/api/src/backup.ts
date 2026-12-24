import {spawn} from 'node:child_process';
import {chmod,lstat,mkdtemp,open,readdir,rename,rm} from 'node:fs/promises';
import {connect} from 'node:net';
import {setTimeout} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';

// E15-US5: a backup is the whole data folder in one .tar.gz file: courses, notes, documents, revisions, settings.
// The files inside are the JSON and original documents Knowledge itself reads, so it is also a machine-readable export.
export class BackupError extends Error {}

type Run={code:number|null;stdout:string;stderr:string};
function tar(args:string[],signal?:AbortSignal):Promise<Run>{
  return new Promise((done,fail)=>{
    const child=spawn('tar',args,{stdio:['ignore','pipe','pipe'],signal,env:{...process.env,LC_ALL:'C',COPYFILE_DISABLE:'1'}});
    let stdout='',stderr='';
    child.stdout.setEncoding('utf8').on('data',(chunk:string)=>{stdout+=chunk;});
    child.stderr.setEncoding('utf8').on('data',(chunk:string)=>{if(stderr.length<16_384)stderr+=chunk;});
    child.once('error',fail).once('close',code=>done({code,stdout,stderr}));
  });
}
/** What tells whether anything was written meanwhile: a document half recorded would be unreadable once restored. */
async function fingerprint(dir:string){
  const entries=await readdir(dir,{recursive:true,withFileTypes:true});
  const states=await Promise.all(entries.map(async entry=>{
    const path=join(entry.parentPath,entry.name),state=await lstat(path,{bigint:true}).catch(()=>undefined);
    return path+' '+(state?state.ino+' '+state.size+' '+state.mtimeNs:'moved');
  }));
  return states.sort().join('\n');
}

export const backupName=(date=new Date())=>'knowledge-sauvegarde-'+date.toISOString().slice(0,16).replace('T','-').replace(':','h')+'.tar.gz';

const isDirectory=async(path:string)=>(await lstat(path).catch(()=>undefined))?.isDirectory()??false;
async function assertFileData(dataDir:string){
  if(!await isDirectory(dataDir))throw new BackupError('Le dossier de données n’existe pas encore : '+dataDir);
  if(await isDirectory(join(dataDir,'.knowledge-postgres')))
    throw new BackupError('Ces données sont dans PostgreSQL. Sauvegarde-les avec pg_dump, en plus du dossier de données.');
}

/** Writes the archive to `target`, which must not exist yet. Nothing is left behind if it fails. */
export async function writeBackup(dataDir:string,target:string,signal?:AbortSignal){
  await assertFileData(dataDir);
  // Owner only from the start: the archive holds everything the person wrote.
  const file=await open(target,'wx',0o600).catch((error:NodeJS.ErrnoException)=>{
    throw error.code==='EEXIST'?new BackupError('Ce fichier existe déjà : '+target):error;
  });
  await file.close();
  try{
    for(let attempt=1;;attempt++){
      const before=await fingerprint(dataDir),run=await tar(['-czf',target,'-C',dataDir,'.'],signal);
      const settled=before===await fingerprint(dataDir);
      if(settled&&run.code===0)return;
      if(settled)throw new BackupError('La sauvegarde n’a pas pu être écrite.');
      if(attempt===5)throw new BackupError('Tes données changent en ce moment. Attends la fin de la préparation en cours, puis réessaie.');
      await setTimeout(300*attempt,undefined,{signal});
    }
  }catch(error){await rm(target,{force:true});throw error;}
}

const temporaryPrefix='knowledge-sauvegarde-';
/** The archive, already removed from the disk: it disappears with the handle, even if the program is stopped. */
export async function openTemporaryBackup(dataDir:string,signal?:AbortSignal){
  const dir=await mkdtemp(join(tmpdir(),temporaryPrefix));
  try{
    const path=join(dir,'backup.tar.gz');
    await writeBackup(dataDir,path,signal);
    return await open(path,'r');
  }finally{await rm(dir,{recursive:true,force:true});}
}
/** A program stopped while it was writing an archive leaves it behind: the next start removes it. */
export async function removeAbandonedBackups(now=Date.now()){
  for(const name of await readdir(tmpdir()).catch(()=>[])){
    if(!name.startsWith(temporaryPrefix))continue;
    const dir=join(tmpdir(),name),state=await lstat(dir).catch(()=>undefined);
    // An hour leaves alone the backup another copy of Knowledge may be writing.
    if(state?.isDirectory()&&now-state.mtimeMs>3_600_000&&(!process.getuid||state.uid===process.getuid()))
      await rm(dir,{recursive:true,force:true}).catch(()=>{});
  }
}

/** Only plain files and folders that stay inside the archive: no link, no device, no way out of the folder. */
async function assertSafeArchive(archive:string){
  const unreadable=()=>new BackupError('Ce fichier n’est pas une sauvegarde lisible.');
  const names=await tar(['-tzf',archive]),details=await tar(['-tvzf',archive]);
  if(names.code!==0||details.code!==0)throw unreadable();
  const list=names.stdout.split('\n').filter(Boolean),lines=details.stdout.split('\n').filter(Boolean);
  if(!list.length||list.length!==lines.length||lines.some(line=>line[0]!=='-'&&line[0]!=='d')||
    list.some(name=>name.startsWith('/')||name.split('/').includes('..')))throw unreadable();
}

/** Replaces the data folder by the backup. The former folder is kept beside it, under the name returned. */
export async function restoreBackup(archive:string,dataDir:string,now=new Date()){
  const target=resolve(dataDir);
  if(!(await lstat(archive).catch(()=>undefined))?.isFile())throw new BackupError('Sauvegarde introuvable : '+archive);
  const current=await isDirectory(target);
  if(current)await assertFileData(target);
  await assertSafeArchive(archive);
  const fresh=await mkdtemp(join(dirname(target),basename(target)+'.restauration-'));
  try{
    const run=await tar(['-xzf',archive,'-C',fresh,'--no-same-owner']);
    if(run.code!==0)throw new BackupError('La sauvegarde n’a pas pu être relue en entier. Tes données actuelles n’ont pas changé.');
    await chmod(fresh,0o700);
    if(!(await readdir(fresh)).includes('domains'))
      throw new BackupError('Ce fichier n’est pas une sauvegarde de Knowledge. Tes données actuelles n’ont pas changé.');
    const kept=current?target+'.avant-'+now.toISOString().replace(/[:.]/gu,'-'):null;
    if(kept)await rename(target,kept);
    try{await rename(fresh,target);}
    catch(error){if(kept)await rename(kept,target);throw error;}
    return kept;
  }finally{await rm(fresh,{recursive:true,force:true});}
}

export const portAnswers=(port:number)=>new Promise<boolean>(done=>{
  const socket=connect({port,host:'127.0.0.1'});
  const end=(answer:boolean)=>{socket.destroy();done(answer);};
  socket.setTimeout(1000,()=>end(false)).once('connect',()=>end(true)).once('error',()=>end(false));
});
