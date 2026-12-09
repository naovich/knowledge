import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {ApiError} from './model.ts';

export const defaultWorkspaceName='Mon espace';
const maxName=80;
export type Workspace={name:string;revision:number;createdAt:string};
export type WorkspaceStore={get():Promise<Workspace|null>;save(input:unknown):Promise<Workspace>};
const invalid=()=>new ApiError(400,'INVALID_WORKSPACE','Indique un nom de 1 à 80 caractères sur une ligne et la version actuelle.');
export const workspaceCorrupt=()=>new ApiError(422,'WORKSPACE_UNREADABLE','L’espace enregistré est illisible. Rien n’a été modifié.');
export const workspaceStale=()=>new ApiError(409,'WORKSPACE_CHANGED','L’espace a changé dans un autre onglet. Relis le nom enregistré avant de réessayer.');
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const revision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const canonicalName=(value:unknown)=>{
  if(typeof value!=='string'||!value.isWellFormed()||/[\u0000-\u001f\u007f\u2028\u2029]/u.test(value))return null;
  const name=value.trim().normalize('NFC');
  return name&&name.length<=maxName?name:null;
};
export function readWorkspaceSave(input:unknown){
  if(!record(input)||Object.keys(input).length!==2||!revision(input.expectedRevision))throw invalid();
  const name=canonicalName(input.name);
  if(!name)throw invalid();
  return {name,expected:input.expectedRevision};
}
export function readWorkspaceSnapshot(value:unknown):Workspace{
  if(!record(value))throw workspaceCorrupt();
  const name=canonicalName(value.name);
  if(!name||name!==value.name||!revision(value.revision)||value.revision<1||
    typeof value.createdAt!=='string'||!Number.isFinite(Date.parse(value.createdAt)))throw workspaceCorrupt();
  return {name,revision:value.revision,createdAt:value.createdAt};
}
// Single-user local pilot; initialization never moves, copies, clears or claims any content.
const writes=new Map<string,Promise<void>>();
export async function makeLocalWorkspace(dataDir:string):Promise<WorkspaceStore>{
  const dir=join(await realpath(dataDir),'local-workspace');
  await mkdir(dir,{recursive:true,mode:0o700});
  const info=await lstat(dir);
  const own=(owner:number)=>!process.getuid||process.getuid()===owner;
  if(!info.isDirectory()||(info.mode&0o077)!==0||!own(info.uid))throw workspaceCorrupt();
  const path=join(dir,'workspace.json');
  async function get():Promise<Workspace|null>{
    try{
      const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=await file.stat();
        if(!stat.isFile()||stat.size>4096||(stat.mode&0o077)!==0||!own(stat.uid))throw workspaceCorrupt();
        const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.readFile()));
        return readWorkspaceSnapshot(value);
      }finally{await file.close();}
    }catch(error){if(record(error)&&error.code==='ENOENT')return null;throw workspaceCorrupt();}
  }
  return {get,async save(input:unknown){
    const {name,expected}=readWorkspaceSave(input);
    const pending=(writes.get(path)??Promise.resolve()).then(async()=>{
      const current=await get();
      if((current?.revision??0)!==expected)throw workspaceStale();
      if(current?.name===name)return current;
      if(!revision(expected+1))throw workspaceCorrupt();
      const next:Workspace={name,revision:expected+1,createdAt:current?.createdAt??new Date().toISOString()};
      const temp=join(dir,'.workspace-'+randomUUID());
      try{
        const file=await open(temp,'wx',0o600);
        try{await file.writeFile(JSON.stringify(next));await file.sync();}finally{await file.close();}
        await rename(temp,path);
      }finally{await rm(temp,{force:true});}
      return next;
    });
    const tail=pending.then(()=>{},()=>{});writes.set(path,tail);
    try{return await pending;}finally{if(writes.get(path)===tail)writes.delete(path);}
  }};
}
