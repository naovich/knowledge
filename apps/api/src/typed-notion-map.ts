import type { IncomingMessage, ServerResponse } from 'node:http';

import { ApiError } from './model.ts';
import { mapNotionKey, type NotionMapNode, type NotionMapScope } from './notion-map.ts';
import type { NotionLinkStore, NotionRef } from './notion-links.ts';
import { isRelationType, type RelationType, type TypedRelationStore } from './typed-relations.ts';

export type TypedMapEdge = {id:string; from:string; to:string; type:RelationType; directed:boolean; rationale:string};
export type TypedMap = {nodes:NotionMapNode[]; edges:TypedMapEdge[]; truncated:boolean};
type GraphScope = {scope:NotionMapScope; type?:RelationType};
type GraphStore = Pick<TypedRelationStore,'graphRecords'>;
type ReadLibrary = Pick<NotionLinkStore,'resolve'|'mapLibrary'> & { validateScope(scope:NotionMapScope):Promise<void> };

const maxNodes=100, maxEdges=250;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fields=['domainId','courseId','sectionId','notionId'];
const invalid=()=>new ApiError(400,'INVALID_TYPED_MAP_SCOPE','Choisis un domaine, un cours ou une notion dans son contexte, et un type de relation valide.');

function readScope(query:string):GraphScope {
  if(query.length>1024)throw invalid();
  const values=new URLSearchParams(query), seen=new Set<string>();
  for(const [field,value] of values){
    if(seen.has(field) || (field==='type' ? !isRelationType(value) : !fields.includes(field)||!uuid.test(value)))throw invalid();
    seen.add(field);
  }
  const domainId=values.get('domainId'),courseId=values.get('courseId');
  const sectionId=values.get('sectionId'),notionId=values.get('notionId'), filter=values.get('type');
  const type=isRelationType(filter)?filter:undefined;
  if(sectionId!==null||notionId!==null){
    if(!domainId||!courseId||!sectionId||!notionId)throw invalid();
    return {scope:{domainId,courseId,sectionId,notionId},type};
  }
  if(courseId!==null){
    if(!domainId)throw invalid();
    return {scope:{domainId,courseId},type};
  }
  return {scope:domainId===null?{}:{domainId},type};
}

export async function buildTypedNotionMap({scope,type}:GraphScope, store:GraphStore, library:ReadLibrary):Promise<TypedMap> {
  const edges:TypedMapEdge[]=[], nodes=new Map<string,NotionMapNode>();
  const cache=new Map<string,NotionMapNode|null>();
  const exact=(node:NotionMapNode, ref:NotionRef)=>mapNotionKey(node)===mapNotionKey(ref);
  function put(node:NotionMapNode) {
    nodes.set(node.notionId,node);
    cache.set(mapNotionKey(node),node);
  }
  const clean=({sources:_sources,...node}:Awaited<ReturnType<NotionLinkStore['resolve']>>)=>node;

  const center=scope.notionId?mapNotionKey(scope):undefined;
  if(scope.notionId) {
    const current=clean(await library.resolve(scope));
    put(current);
  } else await library.validateScope(scope);
  async function active(ref:NotionRef):Promise<NotionMapNode|null> {
    const key=mapNotionKey(ref);
    if(cache.has(key))return cache.get(key)!;
    let node:NotionMapNode|null;
    try{
      const resolved=clean(await library.resolve(ref));
      node=exact(resolved,ref)?resolved:null;
    } catch(error) {
      if(!(error instanceof ApiError)||error.status!==404)throw error;
      node=null;
    }
    cache.set(key,node);return node;
  }
  const belongs=(ref:NotionRef)=>(!scope.domainId||scope.domainId===ref.domainId)&&
    (!scope.courseId||scope.courseId===ref.courseId);
  let truncated=false;
  for(const entry of await store.graphRecords(type)){
    if(center ? mapNotionKey(entry.from)!==center && mapNotionKey(entry.to)!==center :
      !belongs(entry.from)||!belongs(entry.to))continue;
    const existingFrom=nodes.get(entry.from.notionId),existingTo=nodes.get(entry.to.notionId);
    if((existingFrom&&!exact(existingFrom,entry.from))||(existingTo&&!exact(existingTo,entry.to)))continue;
    const extra=Number(!existingFrom)+Number(!existingTo);
    const over=edges.length>=maxEdges || nodes.size+extra>maxNodes;
    // Once a limit was confirmed against live nodes, never look up additional off-budget edges.
    if(over&&truncated)continue;
    const from=existingFrom??await active(entry.from);
    if(!from)continue;
    const to=existingTo??await active(entry.to);
    if(!to)continue;
    if(over){truncated=true;continue;}
    put(from);put(to);
    edges.push({id:entry.id,from:from.notionId,to:to.notionId,type:entry.type,
      directed:entry.type!=='contradiction',rationale:entry.rationale});
  }
  if(!center&&!type)for await(const node of library.mapLibrary(scope)){
    if(nodes.has(node.notionId))continue;
    if(nodes.size>=maxNodes){truncated=true;break;}
    put(node);
  }
  return {nodes:[...nodes.values()],edges,truncated};
}

export async function handleTypedNotionMapRequest(req:IncomingMessage,res:ServerResponse, store:GraphStore,library:ReadLibrary) {
  const route='/api/typed-notion-map',url=req.url??'';
  if(req.method!=='GET'||(url!==route&&!url.startsWith(route+'?')))return false;
  const graph=await buildTypedNotionMap(readScope(url.slice(route.length)),store,library);
  const bytes=Buffer.from(JSON.stringify(graph));
  res.writeHead(200,{'content-type':'application/json; charset=utf-8','content-length':bytes.length,'cache-control':'no-store'});
  res.end(bytes);return true;
}
