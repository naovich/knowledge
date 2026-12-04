import { createHash } from 'node:crypto';
import type { ContentIdentity as Identity } from './canonical-identity.ts';
import { planLibraryMove,type MoveChoice,type MoveNode,type MovePlan } from './library-move-plan.ts';
import type { LibraryTree } from './library-tree.ts';

/** Caller supplied idle generations, sampled on both sides of the complete tree read.
 * Null represents a read overlapping an active library writer. */
export type MovePreviewObservation={
  before:number|null;after:number|null;tree:LibraryTree;
};
type Rejected=Extract<MovePlan,{status:'rejected'}>;
type Result=
  | {status:'rejected';code:Rejected['code']|'snapshot_changed'|'snapshot_truncated'|'snapshot_too_large'}
  | {status:'advisory';generation:number;structuralFingerprint:string;plan:Exclude<MovePlan,Rejected>};

const maxNodes=500;
const kinds=['domain','course','module','chapter','section','notion'] as const;
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const gen=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const record=(value:unknown,keys:readonly string[]):value is Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const proto=Object.getPrototypeOf(value);
  return (proto===null||proto===Object.prototype)&&Reflect.ownKeys(value).every(key=>typeof key==='string'&&keys.includes(key));
};
const nodeFields=['id','kind','name','domainId','courseId','sectionId','children'] as const;
const key=(node:Identity)=>node.kind+':'+node.id;
const badSnapshot={status:'rejected',code:'invalid_snapshot'} as const;

type SnapshotFailure={status:'rejected';code:'invalid_snapshot'|'snapshot_changed'|'snapshot_truncated'|'snapshot_too_large'};

/** Prepare the same bounded idle hierarchy for structural previews; the caller
 * must still validate global identity uniqueness and canonical sibling order. */
export function observeMovePreviewNodes(observation:MovePreviewObservation):
  SnapshotFailure|{status:'observed';generation:number;nodes:MoveNode[]} {
  if(!record(observation,['before','after','tree'])||
    (observation.before!==null&&!gen(observation.before))||(observation.after!==null&&!gen(observation.after)))return badSnapshot;
  const {before,after,tree}=observation;
  if(before===null||after===null||before!==after)return {status:'rejected',code:'snapshot_changed'};
  if(!record(tree,['parentScope','roots','truncated'])||tree.parentScope!==null||
    typeof tree.truncated!=='boolean'||!Array.isArray(tree.roots))return badSnapshot;
  if(tree.truncated)return {status:'rejected',code:'snapshot_truncated'};

  const nodes:MoveNode[]=[];
  type Failure='invalid_snapshot'|'snapshot_too_large';
  function flatten(group:unknown[],parent:Identity|null,depth:number,domainId?:string,courseId?:string):Failure|undefined{
    if(group.length>maxNodes-nodes.length)return 'snapshot_too_large';
    for(let position=0;position<group.length;position++){
      if(nodes.length===maxNodes)return 'snapshot_too_large';
      const node=group[position];
      const kind=kinds[depth];
      if(!kind||!record(node,nodeFields)||node.kind!==kind||!uuid(node.id)||typeof node.name!=='string'||
        node.domainId!==(depth===0?node.id:domainId)||
        (depth===0?Object.hasOwn(node,'courseId'):node.courseId!==(depth===1?node.id:courseId))||
        (kind==='notion'?node.sectionId!==parent?.id:Object.hasOwn(node,'sectionId'))||
        !Array.isArray(node.children))return 'invalid_snapshot';
      const id=node.id;
      nodes.push({kind,id,name:node.name,parent,position});
      if(node.children.length){
        if(kind==='notion')return 'invalid_snapshot';
        const error=flatten(node.children,{kind,id},depth+1,depth===0?id:domainId,depth===1?id:courseId);
        if(error)return error;
      }
    }
  }
  const invalid=flatten(tree.roots,null,0);
  if(invalid)return {status:'rejected',code:invalid};
  return {status:'observed',generation:before,nodes};
}

/** Only an advisory plan from the provided tree, not authentication or a confirmation credential. */
export function previewLibraryMove(observation:MovePreviewObservation,choice:MoveChoice):Result{
  const snapshot=observeMovePreviewNodes(observation);
  if(snapshot.status==='rejected')return snapshot;
  const {nodes,generation}=snapshot;
  const plan=planLibraryMove({complete:true,nodes},choice);
  if(plan.status==='rejected')return plan;
  // Stable pre-order already encodes authoritative sibling order; fields are canonical tuples.
  const structuralFingerprint=createHash('sha256').update(JSON.stringify([
    'knowledge-library-move-preview/v1',nodes.map(node=>[
      key(node),node.parent?key(node.parent):null,node.position,node.name,
    ]),
  ])).digest('hex');
  return {status:'advisory',generation,structuralFingerprint,plan};
}
