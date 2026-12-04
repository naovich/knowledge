import type {IncomingMessage,ServerResponse} from 'node:http';

import {ApiError} from './model.ts';
import type {NotionLinkStore,NotionRef} from './notion-links.ts';
import {mapNotionKey} from './notion-map.ts';
import type {TypedRelationStore} from './typed-relations.ts';

type Step=NotionRef&{name:string;domainName:string;courseName:string;sectionName:string};
type Path={state:'ready'|'empty'|'cycle'|'limited';steps:Step[];mastery:'unknown'};
type Stores={relations:Pick<TypedRelationStore,'graphRecords'>;notions:Pick<NotionLinkStore,'resolve'>};
const MAX_STEPS=64,MAX_DEPTH=32,MAX_REACHABLE_EDGES=256,MAX_SNAPSHOT_ROWS=5000;
const route='/api/prerequisite-path';
const fields=['domainId','courseId','sectionId','notionId'] as const;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const invalid=()=>new ApiError(400,'INVALID_PREREQUISITE_PATH_SCOPE','Choisis une notion avec son domaine, son cours et sa section.');
const result=(state:Path['state'],steps:Step[]=[]):Path=>({state,steps,mastery:'unknown'});

function target(query:string){
  if(query.length>512)throw invalid();
  const values=new URLSearchParams(query), seen=new Set<string>();
  for(const [field,value] of values){
    if(!(fields as readonly string[]).includes(field)||seen.has(field)||!uuid.test(value))throw invalid();
    seen.add(field);
  }
  if(seen.size!==fields.length)throw invalid();
  return Object.fromEntries(values) as NotionRef;
}
function step(node:Awaited<ReturnType<Stores['notions']['resolve']>>):Step{
  const {domainId,courseId,sectionId,notionId,name,domainName,courseName,sectionName}=node;
  return {domainId,courseId,sectionId,notionId,name,domainName,courseName,sectionName};
}

export async function buildPrerequisitePath(current:NotionRef,{relations,notions}:Stores):Promise<Path>{
  const center=await notions.resolve(current);
  const centerKey=mapNotionKey(current);
  if(mapNotionKey(center)!==centerKey)return result('limited');
  let records:Awaited<ReturnType<Stores['relations']['graphRecords']>>;
  try{records=await relations.graphRecords('prerequisite');}
  catch(error){
    if(error instanceof ApiError&&error.code==='TYPED_RELATIONS_UNREADABLE')return result('limited');
    throw error;
  }
  if(records.length>MAX_SNAPSHOT_ROWS)return result('limited');

  // The typed relation store persists prerequisite edges from the required notion
  // to the dependent one. Read incoming prerequisite edges, not outgoing ones or
  // any other relation categories (including generic dependency).
  const incoming=new Map<string,Map<string,NotionRef>>();
  for(const edge of records){
    if(edge.type!=='prerequisite')continue;
    const dest=mapNotionKey(edge.to),src=mapNotionKey(edge.from);
    const parents=incoming.get(dest)??new Map<string,NotionRef>();
    parents.set(src,edge.from);incoming.set(dest,parents);
  }
  if(!incoming.has(centerKey))return result('empty');

  type Frame={key:string;node:Step;parents:[string,NotionRef][];next:number};
  const frame=(key:string,node:Step):Frame=>({key,node,parents:[...(incoming.get(key)??[])].sort(([a],[b])=>a<b?-1:a>b?1:0),next:0});
  const stack=[frame(centerKey,step(center))];
  const visited=new Set<string>(), active=new Set([centerKey]);
  const ids=new Map([[center.notionId,centerKey]]);
  const ordered:Step[]=[];
  let edges=0;
  while(stack.length){
    const row=stack.at(-1)!;
    const next=row.parents[row.next++];
    if(!next){
      active.delete(row.key);visited.add(row.key);
      ordered.push(row.node);stack.pop();continue;
    }
    const [key,ref]=next;
    if(++edges>MAX_REACHABLE_EDGES)return result('limited');
    if(active.has(key))return result('cycle');
    if(visited.has(key))continue;
    if(stack.length>=MAX_DEPTH||active.size+visited.size>=MAX_STEPS)return result('limited');
    const previous=ids.get(ref.notionId);
    if(previous&&previous!==key)return result('limited');
    try{
      const resolved=await notions.resolve(ref);
      if(mapNotionKey(resolved)!==key)return result('limited');
      active.add(key);ids.set(ref.notionId,key);stack.push(frame(key,step(resolved)));
    }catch(error){
      if(error instanceof ApiError&&error.status===404)return result('limited');
      throw error;
    }
  }
  return result('ready',ordered);
}

export async function handlePrerequisitePath(req:IncomingMessage,res:ServerResponse,stores:Stores){
  const url=req.url??'';
  if(req.method!=='GET'||(url!==route&&!url.startsWith(route+'?')))return false;
  const bytes=Buffer.from(JSON.stringify(await buildPrerequisitePath(target(url.slice(route.length)),stores)));
  res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':bytes.length,'cache-control':'no-store'});
  res.end(bytes);return true;
}
