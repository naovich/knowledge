import { createHash } from 'node:crypto';
import type { ContentIdentity as Identity } from './canonical-identity.ts';
import { planLibraryMove, type MoveNode, type MoveSnapshot } from './library-move-plan.ts';

type SimpleLink = {id:string;from:Identity;to:Identity};
type TagAssignment = {tagId:string;target:Identity};
type SourceAttachment = {id:string;sourceId:string;target:Identity & {kind:Exclude<Identity['kind'],'domain'>}};
type ArchiveReferences = {
  simpleLinks:readonly SimpleLink[];
  tagAssignments:readonly TagAssignment[];
  sourceAttachments:readonly SourceAttachment[];
};
export type ArchiveSnapshot = MoveSnapshot & {
  /** Caller attests that these lists contain all visible, scoped references of each listed kind. */
  referencesComplete:true;
  references:ArchiveReferences;
};
type Item = Identity & {name:string;path:(Identity & {name:string})[]};
type ReferenceImpact = {
  hideSimpleLinks:SimpleLink[];
  hideTagAssignments:TagAssignment[];
  hideSourceAttachments:SourceAttachment[];
  preserveTags:string[];
  preserveSources:string[];
};
type ArchivePreview = {status:'rejected';code:'invalid_snapshot'|'ambiguous_identity'|'invalid_request'|'target_missing'|'invalid_references'} |
  {status:'confirmation_required';target:Item;descendants:Item[];counts:Record<Identity['kind'],number>;
   references:ReferenceImpact;preserveAccount:true;fingerprint:string};

const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid=(value:unknown):value is string=>typeof value==='string'&&idPattern.test(value);
const kinds=['domain','course','module','chapter','section','notion'] as const;
const key=(value:Identity)=>value.kind+':'+value.id;
const project=({kind,id}:Identity)=>({kind,id});
const crumb=({kind,id,name}:MoveNode)=>({kind,id,name});
const reject=(code:Extract<ArchivePreview,{status:'rejected'}>['code']):ArchivePreview=>({status:'rejected',code});
const exact=(value:unknown,fields:string[]):value is Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const proto=Object.getPrototypeOf(value);
  return (proto===null||proto===Object.prototype)&&Reflect.ownKeys(value).length===fields.length&&
    fields.every(field=>Object.hasOwn(value,field));
};
const identity=(value:unknown):value is Identity=>exact(value,['kind','id'])&&uuid(value.id)&&
  typeof value.kind==='string'&&(kinds as readonly string[]).includes(value.kind);
const sameOrder=(a:string,b:string)=>a<b?-1:a>b?1:0;
const cap=(value:unknown):value is unknown[]=>Array.isArray(value)&&value.length<=50000;

/** Build a read-only preview. Fingerprint detects projected snapshot changes; it is not authorization. */
export function previewLibraryArchive(snapshot:ArchiveSnapshot,target:Identity):ArchivePreview{
  if(!identity(target))return reject('invalid_request');
  // The move planner's validation covers every hierarchy node, not only the target branch.
  const structural=planLibraryMove(snapshot,{source:target,destination:null});
  if(structural.status==='rejected'){
    if(structural.code==='source_missing')return reject('target_missing');
    if(structural.code==='invalid_snapshot'||structural.code==='ambiguous_identity')return reject(structural.code);
    if(structural.code!=='incompatible_parent')return reject('invalid_snapshot');
  }
  if(snapshot.referencesComplete!==true||!exact(snapshot.references,['simpleLinks','tagAssignments','sourceAttachments']))
    return reject('invalid_references');

  const nodes=new Map(snapshot.nodes.map(n=>[key(n),n]));
  const children=new Map<string,MoveNode[]>();
  for(const node of snapshot.nodes){
    if(!node.parent)continue;
    const k=key(node.parent),group=children.get(k)??[];
    group.push(node);children.set(k,group);
  }
  for(const group of children.values())group.sort((a,b)=>a.position-b.position);
  const targetNode=nodes.get(key(target))!;
  const ancestors:MoveNode[]=[];
  for(let n=targetNode.parent;n;){
    const node=nodes.get(key(n))!;ancestors.unshift(node);n=node.parent;
  }
  const counts={domain:0,course:0,module:0,chapter:0,section:0,notion:0};
  const items:Item[]=[];
  const affected=new Set<string>();
  function walk(node:MoveNode,breadcrumbs:Item['path']){
    const path=[...breadcrumbs,crumb(node)];
    items.push({...crumb(node),path});affected.add(key(node));counts[node.kind]++;
    for(const child of children.get(key(node))??[])walk(child,path);
  }
  walk(targetNode,ancestors.map(crumb));

  const {simpleLinks,tagAssignments,sourceAttachments}=snapshot.references;
  if(!cap(simpleLinks)||!cap(tagAssignments)||!cap(sourceAttachments))return reject('invalid_references');
  const links:SimpleLink[]=[],assignments:TagAssignment[]=[],attachments:SourceAttachment[]=[];
  const seen=new Set<string>();
  const fresh=(id:string)=>!seen.has(id)&&(seen.add(id),true);
  const known=(value:unknown):value is Identity=>identity(value)&&nodes.has(key(value));
  for(const entry of simpleLinks){
    if(!exact(entry,['id','from','to'])||!uuid(entry.id)||!known(entry.from)||!known(entry.to)||
      entry.from.kind!=='notion'||entry.to.kind!=='notion'||key(entry.from)===key(entry.to))return reject('invalid_references');
    const ends=[key(entry.from),key(entry.to)].sort(sameOrder);
    if(!fresh('link:'+entry.id)||!fresh('pair:'+ends.join('/')))return reject('invalid_references');
    const [from,to]=key(entry.from)===ends[0]?[entry.from,entry.to]:[entry.to,entry.from];
    links.push({id:entry.id,from:project(from),to:project(to)});
  }
  for(const entry of tagAssignments){
    if(!exact(entry,['tagId','target'])||!uuid(entry.tagId)||!known(entry.target)||
       !fresh('tag:'+entry.tagId+'/'+key(entry.target)))return reject('invalid_references');
    assignments.push({tagId:entry.tagId,target:project(entry.target)});
  }
  for(const entry of sourceAttachments as readonly unknown[]){
    if(!exact(entry,['id','sourceId','target'])||!uuid(entry.id)||!uuid(entry.sourceId)||!known(entry.target)||
       entry.target.kind==='domain'||!fresh('attachment:'+entry.id))return reject('invalid_references');
    attachments.push({id:entry.id,sourceId:entry.sourceId,target:{id:entry.target.id,kind:entry.target.kind}});
  }
  links.sort((a,b)=>sameOrder(a.id,b.id));
  assignments.sort((a,b)=>sameOrder(a.tagId+'/'+key(a.target),b.tagId+'/'+key(b.target)));
  attachments.sort((a,b)=>sameOrder(a.id,b.id));
  const hideSimpleLinks=links.filter(entry=>affected.has(key(entry.from))||affected.has(key(entry.to)));
  const hideTagAssignments=assignments.filter(entry=>affected.has(key(entry.target)));
  const hideSourceAttachments=attachments.filter(entry=>affected.has(key(entry.target)));
  const references={hideSimpleLinks,hideTagAssignments,hideSourceAttachments,
    preserveTags:[...new Set(hideTagAssignments.map(entry=>entry.tagId))].sort(sameOrder),
    preserveSources:[...new Set(hideSourceAttachments.map(entry=>entry.sourceId))].sort(sameOrder),
  };
  const fullTree=[...nodes.values()].sort((a,b)=>sameOrder(key(a),key(b))).map(node=>[
    key(node),node.name,node.parent?key(node.parent):null,node.position,
  ]);
  const fingerprint=createHash('sha256').update(JSON.stringify([
    'knowledge-library-archive-preview-v1',key(target),fullTree,links,assignments,attachments,
  ])).digest('hex');
  return {status:'confirmation_required',target:items[0]!,descendants:items.slice(1),counts,references,
    preserveAccount:true,fingerprint};
}
