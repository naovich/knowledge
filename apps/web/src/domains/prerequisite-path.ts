import type {MasteryState} from './learning-evidence-model.ts';
import type {NotionIdentity,NotionLink} from './notion-links-model.ts';

type Node=NotionIdentity&{name:string};
type Reason={before:Node;after:Node;link:NotionLink};
export type PathResult={
  order:Node[];reasons:Reason[];cycle:Node[]|null;unreadable:Node[];limited:boolean;
};
export const prerequisitePathLimits={nodes:24,depth:8,edges:64} as const;
export const pathNodeKey=(node:NotionIdentity)=>JSON.stringify([node.domainId,node.courseId,node.sectionId,node.notionId]);
const identity=({domainId,courseId,sectionId,notionId}:NotionIdentity)=>({domainId,courseId,sectionId,notionId});
const byName=new Intl.Collator('fr',{sensitivity:'base',numeric:true});

export async function buildPrerequisitePath(root:Node,load:(node:NotionIdentity,signal:AbortSignal)=>Promise<NotionLink[]>,signal:AbortSignal):Promise<PathResult>{
  const order:Node[]=[],reasons:Reason[]=[],unreadable:Node[]=[],stack:Node[]=[];
  const settled=new Set<string>(),visiting=new Set<string>();
  let discovered=0,limited=false,cycle:Node[]|null=null;

  async function visit(node:Node,depth:number):Promise<void>{
    signal.throwIfAborted();
    const key=pathNodeKey(node);
    if(visiting.has(key)){
      const start=stack.findIndex(item=>pathNodeKey(item)===key);
      cycle??=[...stack.slice(start),node];return;
    }
    if(settled.has(key)||cycle)return;
    if(depth>prerequisitePathLimits.depth||discovered>=prerequisitePathLimits.nodes){limited=true;return;}
    discovered++;visiting.add(key);stack.push(node);
    let links:NotionLink[]=[];
    try{links=await load(identity(node),signal);}
    catch{signal.throwIfAborted();unreadable.push(node);}
    signal.throwIfAborted();
    const deps=links.filter(link=>link.relation==='prerequisite').sort((a,b)=>
      byName.compare(a.target.name,b.target.name)||pathNodeKey(a.target).localeCompare(pathNodeKey(b.target)));
    for(const link of deps){
      if(cycle)break;
      if(reasons.length>=prerequisitePathLimits.edges){limited=true;break;}
      const before={...identity(link.target),name:link.target.name};
      reasons.push({before,after:node,link});
      await visit(before,depth+1);
    }
    stack.pop();visiting.delete(key);settled.add(key);
    order.push(node);
  }
  await visit(root,0);
  return {order:cycle?[]:order,reasons,cycle,unreadable,limited};
}

export type PathStep={node:Node;state:MasteryState|null;score:number|null;acquired:boolean};
export type AdaptedPath={steps:PathStep[];next:Node|null;unknown:Node[]};

/**
 * Adapts a valid reading order to measured mastery (model v1) without reordering it: a prerequisite whose mastery is
 * `mastered` or `advanced` is marked as acquired (optional reading), and the first step that is not acquired is
 * proposed as the place to start. Reading marks and self-assessment alone never reach `mastered` in model v1.
 * A notion whose mastery could not be read is never treated as acquired.
 */
export function adaptPathToMastery(order:readonly Node[],mastery:ReadonlyMap<string,{state:MasteryState;score:number|null}|null>):AdaptedPath{
  const steps=order.map((node,index)=>{
    const known=mastery.get(pathNodeKey(node))??null;
    const acquired=index<order.length-1&&!!known&&(known.state==='mastered'||known.state==='advanced');
    return {node,state:known?.state??null,score:known?.score??null,acquired};
  });
  return {steps,next:steps.find(step=>!step.acquired)?.node??null,unknown:steps.filter(step=>!step.state).map(step=>step.node)};
}
