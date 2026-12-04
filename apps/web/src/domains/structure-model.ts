import { domainRequest,maxDomainName } from './domain-model';

export const structureLabels={module:'Module',chapter:'Chapitre',section:'Section'} as const;
export type StructureKind=keyof typeof structureLabels;
export type StructureFields={name:string;description:string;goal:string};
export type StructureNode=StructureFields&{id:string;parentId:string;kind:StructureKind;position:number;revision:number};
export const nextStructureKind:Record<StructureKind,StructureKind|null>={module:'chapter',chapter:'section',section:null};

export function orderedChildren(nodes:StructureNode[],parentId:string){
  return nodes.filter(node=>node.parentId===parentId)
    .sort((a,b)=>a.position-b.position||(a.id<b.id?-1:a.id>b.id?1:0));
}

export function neighboringOrder(nodes:StructureNode[],parentId:string,id:string,direction:-1|1){
  const before=orderedChildren(nodes,parentId).map(node=>node.id);
  const from=before.indexOf(id),to=from+direction;
  if(from<0||to<0||to>=before.length)return null;
  const order=[...before];
  [order[from],order[to]]=[order[to],order[from]];
  return {order,expectedOrder:before};
}

export function structureNameError(value:string){
  const name=value.trim().normalize('NFC');
  if(!name)return 'Renseigne un nom pour cet élément.';
  return name.length>maxDomainName?'Le nom ne doit pas dépasser '+maxDomainName+' caractères.':'';
}

const path=(domainId:string,courseId:string)=>'/api/domains/'+encodeURIComponent(domainId)+'/courses/'+encodeURIComponent(courseId)+'/structure';
export async function listStructure(domainId:string,courseId:string,signal:AbortSignal){
  return (await domainRequest<{nodes:StructureNode[]}>(path(domainId,courseId),signal)).nodes;
}
export async function addStructureNode(domainId:string,courseId:string,kind:StructureKind,parentId:string,fields:StructureFields,signal:AbortSignal){
  const name=fields.name.trim().normalize('NFC'),description=fields.description.trim().normalize('NFC'),goal=fields.goal.trim().normalize('NFC');
  return (await domainRequest<{node:StructureNode}>(path(domainId,courseId),signal,'POST',{
    kind,parentId,name,...(description?{description}:{}),...(kind!=='section'&&goal?{goal}:{}),
  })).node;
}
export async function saveStructureOrder(domainId:string,courseId:string,parentId:string,change:{order:string[];expectedOrder:string[]},signal:AbortSignal){
  return (await domainRequest<{nodes:StructureNode[]}>(path(domainId,courseId)+'/order',signal,'PATCH',{parentId,...change})).nodes;
}

export type StructureTransferInput={nodeId:string;destinationParentId:string;rename?:string};
export type StructureTransferPreview={status:'ready'|'rename_required'|'no_op';fingerprint:string;beforePath:string[];afterPath:string[]};
export async function previewStructureTransfer(domainId:string,courseId:string,input:StructureTransferInput,signal:AbortSignal){
  return await domainRequest<StructureTransferPreview>(path(domainId,courseId)+'/move-preview',signal,'POST',input);
}
export async function confirmStructureTransfer(domainId:string,courseId:string,input:StructureTransferInput,expectedFingerprint:string,signal:AbortSignal){
  return (await domainRequest<{nodes:StructureNode[]}>(path(domainId,courseId)+'/move',signal,'POST',{...input,expectedFingerprint})).nodes;
}
