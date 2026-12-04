import {createContext,useContext,useLayoutEffect,useMemo,type ReactNode} from 'react';
import type {StructureNode} from './structure-model';

type Report=(key:symbol,nodeId:string,blocked:boolean)=>void;
const Context=createContext<{nodeId:string;report:Report}|null>(null);
export function StructureDraftScope({nodeId,report,children}:{nodeId:string;report:Report;children:ReactNode}){
  const value=useMemo(()=>({nodeId,report}),[nodeId,report]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Register a draft with its exact owning structural node, even while hidden. */
export function useReportStructureDraft(blocked:boolean){
  const scope=useContext(Context);
  useLayoutEffect(()=>{
    if(!scope||!blocked)return;
    const token=Symbol();
    scope.report(token,scope.nodeId,true);
    return ()=>scope.report(token,scope.nodeId,false);
  },[scope,blocked]);
}

export function structuralPath(nodes:Map<string,StructureNode>,nodeId:string):string[]{
  const path:string[]=[];
  let node=nodes.get(nodeId);
  while(node){
    path.push(node.id);
    node=nodes.get(node.parentId);
  }
  return path;
}
