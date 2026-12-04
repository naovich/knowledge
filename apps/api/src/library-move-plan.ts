import type { ContentIdentity } from './canonical-identity.ts';

/** Read-only structural plan against a complete, stable snapshot prepared by the caller. */
type Identity=ContentIdentity;
type Kind=Identity['kind'];
export type MoveNode=Identity&{name:string;parent:Identity|null;position:number};
export type MoveSnapshot={complete:true;nodes:readonly MoveNode[]};
export type MoveChoice={source:Identity;destination:Identity|null;index?:number;rename?:string};
type Crumb=Identity&{name:string};
type View={parent:Identity|null;position:number;path:Crumb[]};
type Movement={identity:Identity;before:View;after:View};
type OrderChange={parent:Identity|null;before:Identity[];after:Identity[]};
type Code='invalid_snapshot'|'ambiguous_identity'|'invalid_request'|'source_missing'|'destination_missing'|
  'incompatible_parent'|'cycle'|'invalid_position'|'unexpected_rename';
export type MovePlan=
  | {status:'rejected';code:Code}
  | {status:'no_op';identity:Identity;location:View}
  | {status:'rename_required';identity:Identity;requestedName:string;destinationPath:Crumb[];conflicts:Crumb[]}
  | {status:'planned';moved:Movement[];orders:OrderChange[]};
const reject=(code:Code):Extract<MovePlan,{status:'rejected'}>=>({status:'rejected',code});

const requiredParent:Record<Kind,Kind|null>={
  domain:null,course:'domain',module:'course',chapter:'module',section:'chapter',notion:'section',
};
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const root='ROOT';
const record=(v:unknown):v is Record<string,unknown>=>{
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const proto=Object.getPrototypeOf(v);
  return proto===null||proto===Object.prototype;
};
const has=(v:Record<string,unknown>,key:string)=>Object.hasOwn(v,key);
const shape=(v:Record<string,unknown>,fields:readonly string[])=>Reflect.ownKeys(v).every(key=>typeof key==='string'&&fields.includes(key));
const kind=(v:unknown):v is Kind=>typeof v==='string'&&Object.hasOwn(requiredParent,v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&idPattern.test(v);
const identityLike=(v:unknown):v is Identity=>record(v)&&kind(v.kind)&&uuid(v.id);
const exactIdentity=(v:unknown):v is Identity=>identityLike(v)&&shape(v as Record<string,unknown>,['kind','id']);
const position=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const identity=({kind,id}:Identity):Identity=>({kind,id});
const crumb=({kind,id,name}:MoveNode):Crumb=>({kind,id,name});
const parentCopy=(parent:Identity|null)=>parent?identity(parent):null;
const key=(node:Identity|null)=>node?node.kind+':'+node.id:root;

function readableName(name:unknown,max:number):name is string{
  return typeof name==='string'&&name.length<=max&&name.isWellFormed()&&Boolean(name.trim())&&
    !/[\u0000-\u001f\u007f]/u.test(name);
}
function nameKey(name:string){return name.normalize('NFC').trim().toLocaleLowerCase('fr').replace(/\s+/gu,' ');}

export function indexLibraryMoveSnapshot(snapshot:unknown){
  if(!record(snapshot)||snapshot.complete!==true||!Array.isArray(snapshot.nodes)||snapshot.nodes.length>10000)
    return reject('invalid_snapshot');
  const nodes=new Map<string,MoveNode>(),children=new Map<string,MoveNode[]>();
  for(const raw of snapshot.nodes){
    if(!record(raw)||!kind(raw.kind)||!uuid(raw.id)||!readableName(raw.name,240)||!position(raw.position)||
      (raw.parent!==null&&!exactIdentity(raw.parent)))return reject('invalid_snapshot');
    const node:MoveNode={kind:raw.kind,id:raw.id,name:raw.name,parent:raw.parent,position:raw.position};
    const identityKey=key(node);
    if(nodes.has(identityKey))return reject('ambiguous_identity');
    nodes.set(identityKey,node);
    const parentKey=key(node.parent),group=children.get(parentKey)??[];
    group.push(node);children.set(parentKey,group);
  }
  for(const node of nodes.values()){
    const expected=requiredParent[node.kind];
    if((node.parent?.kind??null)!==expected||(node.parent&&!nodes.has(key(node.parent))))
      return reject('invalid_snapshot'); // Adjacent kinds also strictly bound ancestry and exclude cycles.
  }
  for(const group of children.values()){
    group.sort((a,b)=>a.position-b.position);
    if(group.some((n,i)=>n.position!==i))return reject('invalid_snapshot');
  }
  return {status:'indexed' as const,nodes,children};
}

/**
 * Plan a transfer or a sibling reorder in memory. Destination denotes the new parent.
 * Index is its final zero-based sibling position *after* removing the source if applicable.
 * Omitted index appends to a new parent and keeps position in the same parent.
 */
export function planLibraryMove(snapshot:MoveSnapshot,request:MoveChoice):MovePlan{
  const catalog=indexLibraryMoveSnapshot(snapshot);
  if(catalog.status!=='indexed')return catalog;
  if(!record(request)||!shape(request,['source','destination','index','rename'])||!exactIdentity(request.source)||
    (request.destination!==null&&!exactIdentity(request.destination))||(has(request,'index')&&!position(request.index))||
    (has(request,'rename')&&!readableName(request.rename,160)))return reject('invalid_request');

  const {nodes,children}=catalog;
  const source=nodes.get(key(request.source));
  if(!source)return reject('source_missing');
  const destination=request.destination===null?null:nodes.get(key(request.destination));
  if(destination===undefined)return reject('destination_missing');

  function ancestry(node:MoveNode|null){
    const chain:MoveNode[]=[];
    for(let n=node;n;n=n.parent?nodes.get(key(n.parent))!:null)chain.push(n);
    return chain.reverse();
  }
  const destinationChain=ancestry(destination);
  if(destinationChain.some(n=>key(n)===key(source)))return reject('cycle');
  if((destination?.kind??null)!==requiredParent[source.kind])return reject('incompatible_parent');

  const oldParent=source.parent,newParent=destination?identity(destination):null;
  const sameParent=key(newParent)===key(oldParent);
  const oldSiblings=children.get(key(oldParent))??[];
  const newSiblings=sameParent?oldSiblings:children.get(key(newParent))??[];
  const newOthers=newSiblings.filter(node=>key(node)!==key(source));
  const index=request.index??(sameParent?source.position:newOthers.length);
  if(index>newOthers.length)return reject('invalid_position');

  const originalConflicts=sameParent?[]:newOthers.filter(n=>nameKey(n.name)===nameKey(source.name));
  const requestedName=request.rename?.normalize('NFC').trim();
  if(requestedName!==undefined&&!originalConflicts.length)return reject('unexpected_rename');
  const newName=requestedName??source.name;
  if(originalConflicts.length){
    const activeConflicts=newOthers.filter(n=>nameKey(n.name)===nameKey(newName));
    if(activeConflicts.length)return {status:'rename_required',identity:identity(source),requestedName:newName,
      destinationPath:destinationChain.map(crumb),conflicts:activeConflicts.map(crumb)};
  }
  const oldChain=ancestry(source);
  if(sameParent&&index===source.position)return {status:'no_op',identity:identity(source),
    location:{parent:parentCopy(oldParent),position:source.position,path:oldChain.map(crumb)}};

  const movedRoot={...source,parent:newParent,position:index,name:newName};
  const moved:Movement[]=[{
    identity:identity(source),
    before:{parent:parentCopy(oldParent),position:source.position,path:oldChain.map(crumb)},
    after:{parent:parentCopy(newParent),position:index,path:[...destinationChain.map(crumb),crumb(movedRoot)]},
  }];
  if(!sameParent){
    // Within a reorder, descendant paths do not change; a transfer always previews the complete subtree.
    const visit=(node:MoveNode,subpath:MoveNode[])=>{
      for(const child of children.get(key(node))??[]){
        const rest=[...subpath,child];
        moved.push({
          identity:identity(child),
          before:{parent:parentCopy(child.parent),position:child.position,path:[...oldChain,...rest].map(crumb)},
          after:{parent:parentCopy(child.parent),position:child.position,path:[...destinationChain,movedRoot,...rest].map(crumb)},
        });
        visit(child,rest);
      }
    };
    visit(source,[]);
  }
  const inserted=[...newOthers.slice(0,index),source,...newOthers.slice(index)];
  const orders:OrderChange[]=sameParent
    ?[{parent:parentCopy(oldParent),before:oldSiblings.map(identity),after:inserted.map(identity)}]
    :[
      {parent:parentCopy(oldParent),before:oldSiblings.map(identity),after:oldSiblings.filter(node=>key(node)!==key(source)).map(identity)},
      {parent:parentCopy(newParent),before:newSiblings.map(identity),after:inserted.map(identity)},
    ];
  return {status:'planned',moved,orders};
}
