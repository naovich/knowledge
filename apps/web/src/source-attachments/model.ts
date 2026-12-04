import { domainRequest } from '../domains/domain-model';
import type { Source } from '../api';

export const targetLabels={course:'Cours',module:'Module',chapter:'Chapitre',section:'Section',notion:'Notion'} as const;
export type TargetKind=keyof typeof targetLabels;
export const roleLabels={primary:'Support principal',supplementary:'Source complémentaire',justification:'Justification',example:'Exemple',deeper_dive:'Approfondissement',reference:'Référence'} as const;
export type AttachmentRole=keyof typeof roleLabels;
type TargetBase={domainId:string;courseId:string;id:string};
export type TargetRef=(TargetBase&{kind:Exclude<TargetKind,'notion'>;sectionId?:never})|(TargetBase&{kind:'notion';sectionId:string});
export type AttachmentTarget=TargetRef&{
  name:string;domainName:string;courseName:string;moduleName?:string;chapterName?:string;sectionName?:string;
};
export type AttachmentReference={blockId?:string;page?:number};
export type SourceAttachment={
  id:string;source:{id:string;filename:string;title?:string;kind?:Source['kind']};target:AttachmentTarget;
  role:AttachmentRole;reference?:AttachmentReference;referenceStale?:true;createdAt:string;
};

export function targetKey(t:TargetRef){
  return [t.kind,t.domainId,t.courseId,t.sectionId??'',t.id].map(encodeURIComponent).join('/');
}

export function bareTarget(target:TargetRef):TargetRef{
  const {kind,domainId,courseId,id}=target;
  return target.kind==='notion'?{kind:target.kind,domainId,courseId,id,sectionId:target.sectionId}:{kind:kind as Exclude<TargetKind,'notion'>,domainId,courseId,id};
}

export function targetTrail(t:AttachmentTarget){
  // Prefix the path with explicit kinds so same-name siblings remain distinguishable.
  const trail=[t.domainName,t.courseName];
  if(t.kind==='course')return trail.join(' › ');
  if(t.kind!=='module'&&t.moduleName)trail.push(t.moduleName);
  if(t.kind!=='module'&&t.kind!=='chapter'&&t.chapterName)trail.push(t.chapterName);
  if(t.kind==='notion'&&t.sectionName)trail.push(t.sectionName);
  trail.push(targetLabels[t.kind]+' : '+t.name);
  return trail.join(' › ');
}

export function distinguishTargets(targets:AttachmentTarget[]){
  const labels=targets.map(target=>target.kind==='course'?'Cours : '+target.name:targetTrail(target));
  const totals=new Map<string,number>(),seen=new Map<string,number>();
  for(const name of labels)totals.set(name,(totals.get(name)??0)+1);
  return targets.map((target,index)=>{
    const label=labels[index],count=totals.get(label)??1;
    const rank=(seen.get(label)??0)+1;
    seen.set(label,rank);
    return {target,label:count===1?label:label+' ('+rank+'/'+count+')'};
  });
}

const isPdf=(kind:Source['kind'])=>kind==='pdf'||kind===undefined;
const validPage=(page:unknown):page is number=>typeof page==='number'&&Number.isSafeInteger(page)&&page>0;

export function attachmentReferenceView(item:Pick<SourceAttachment,'source'|'reference'|'referenceStale'>):{label:string;page?:number}{
  if(item.referenceStale===true)return {label:'Repère historique indisponible.'};
  if(!item.reference)return {label:'Source entière'};
  const page=isPdf(item.source.kind)&&validPage(item.reference.page)?item.reference.page:undefined;
  const blockId=typeof item.reference.blockId==='string'&&item.reference.blockId.trim()?item.reference.blockId:undefined;
  const parts=[...(page===undefined?[]:['Page '+page]),...(blockId?['Bloc '+blockId]:[])];
  return {label:parts.length?parts.join(' · '):'Repère indisponible.',...(page===undefined?{}:{page})};
}

export function sourceReferences(source:Pick<Source,'prepared'|'kind'>){
  const pdf=isPdf(source.kind);
  const pages=new Set<number>();
  const prepared=source.prepared?.blocks??[],seen=new Set<string>(),duplicates=new Set<string>();
  for(const {blockId} of prepared){
    if(seen.has(blockId))duplicates.add(blockId);
    else seen.add(blockId);
  }
  const blocks=[];
  for(const block of prepared){
    if(!block.blockId||duplicates.has(block.blockId))continue;
    const page=pdf&&validPage(block.sourceRef?.page)?block.sourceRef!.page:undefined;
    if(page)pages.add(page);
    const excerpt=block.text?.trim().replace(/\s+/gu,' ').slice(0,90);
    blocks.push({key:'block:'+block.blockId,label: (page?'Page '+page+' · ':'')+block.blockId+(excerpt?' · '+excerpt:''),reference:{blockId:block.blockId,...(page?{page}:{})}});
  }
  if(pdf)for(const entry of [...(source.prepared?.tableOfContents??[]),...(source.prepared?.processingLimits??[])])if(validPage(entry.sourceRef?.page))pages.add(entry.sourceRef.page);
  return [
    ...[...pages].sort((a,b)=>a-b).map(page=>({key:'page:'+page,label:'Page '+page,reference:{page}})),
    ...blocks,
  ];
}

const sourcePath=(sourceId:string)=>'/api/sources/'+encodeURIComponent(sourceId);
export async function listAttachmentTargets(sourceId:string,signal:AbortSignal){
  return (await domainRequest<{targets:AttachmentTarget[]}>(sourcePath(sourceId)+'/attachment-candidates',signal)).targets;
}
export async function listSourceAttachments(sourceId:string,signal:AbortSignal){
  return (await domainRequest<{attachments:SourceAttachment[]}>(sourcePath(sourceId)+'/attachments',signal)).attachments;
}
export async function addSourceAttachment(sourceId:string,target:TargetRef,role:AttachmentRole,reference:AttachmentReference|undefined,signal:AbortSignal,expectedPreparationVersion?:string){
  return (await domainRequest<{attachment:SourceAttachment}>(sourcePath(sourceId)+'/attachments',signal,'POST',{
    target:bareTarget(target),role,...(reference?{reference,...(expectedPreparationVersion?{expectedPreparationVersion}:{})}:{}),
  })).attachment;
}
export async function listTargetAttachments(target:TargetRef,signal:AbortSignal){
  const ref=bareTarget(target);
  const query=new URLSearchParams({kind:ref.kind,domainId:ref.domainId,courseId:ref.courseId,id:ref.id,...(ref.sectionId?{sectionId:ref.sectionId}:{})});
  return (await domainRequest<{attachments:SourceAttachment[]}>('/api/source-attachments?'+query.toString(),signal)).attachments;
}
