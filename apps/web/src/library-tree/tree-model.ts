import {domainRequest} from '../domains/domain-model';

export type Scope={domainId?:string;courseId?:string;nodeId?:string;readNotion?:string;readMode?:'focus'|'fiche'};
export const nodeLabels={domain:'Domaine',course:'Cours',module:'Module',chapter:'Chapitre',section:'Section',notion:'Notion'} as const;
type Kind=keyof typeof nodeLabels;
export type TreeNode={id:string;kind:Kind;name:string;domainId:string;courseId?:string;sectionId?:string;children:TreeNode[]};
export type TreeResponse={parentScope:Scope|null;roots:TreeNode[];truncated:boolean};
const keys=['domainId','courseId','nodeId'] as const;

export function readScope(input:Record<string,unknown>):Scope{
  const scope:Scope={};
  for(const key of keys){
    const value=input[key];
    // Preserve malformed incoming scopes for validation, rather than silently showing another context.
    if(value!==undefined)scope[key]=typeof value==='string'?value:'invalide';
  }
  if(typeof input.readNotion==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.readNotion))scope.readNotion=input.readNotion;
  if(input.readMode==='focus'||input.readMode==='fiche')scope.readMode=input.readMode;
  return scope;
}
export function scopeQuery(scope:Scope):string{
  const query=new URLSearchParams();
  for(const key of keys)if(scope[key]!==undefined)query.set(key,scope[key]);
  return query.toString();
}
export async function getTree(scope:Scope,signal:AbortSignal){
  const search=scopeQuery(scope);
  const result=await domainRequest<TreeResponse>('/api/library-tree'+(search?'?'+search:''),signal);
  if(!Array.isArray(result.roots))throw new Error('La structure retournée par la bibliothèque n’est pas lisible.');
  return result;
}
export function nodeScope(node:TreeNode):Scope{
  const {domainId,courseId,id,kind}=node;
  if(kind==='domain')return {domainId};
  if(kind==='course')return {domainId,courseId};
  return {domainId,courseId,nodeId:id};
}

export const emptyNode:Record<Exclude<Kind,'notion'>,string>={
  domain:'Aucun cours dans ce domaine.',
  course:'Aucun module dans ce cours.',
  module:'Aucun chapitre dans ce module.',
  chapter:'Aucune section dans ce chapitre.',
  section:'Aucune notion dans cette section.',
};
