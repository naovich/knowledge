import type {AttachmentRole} from './SourceAttachmentForm';

export type AttachmentTargetRef =
  | {kind:'course';id:string;domainId:string}
  | {kind:'module'|'chapter'|'section';id:string;domainId:string;courseId:string}
  | {kind:'notion';id:string;domainId:string;courseId:string;sectionId:string};
export type AttachmentReference={blockId:string;preparedVersion:string;page?:number};
export type SourceAttachment={
  id:string;sourceId:string;target:AttachmentTargetRef;role:AttachmentRole;references:AttachmentReference[];createdAt:string;
};
export type AttachmentList={items:SourceAttachment[];total:number;revision:number};

export const attachmentRoleLabels:Record<AttachmentRole,string>={support:'Support principal',complement:'Source complémentaire',justification:'Justification',example:'Exemple',deepening:'Approfondissement',reference:'Référence'};
export const attachmentKindLabels:Record<AttachmentTargetRef['kind'],string>={
  course:'Cours',module:'Module',chapter:'Chapitre',section:'Section',notion:'Notion',
};
/** Window event published after a successful attachment so open target panels can refresh. */
export const attachmentsChangedEvent='knowledge:source-attachments-changed';

const messages:Record<string,string>={
  DUPLICATE_ATTACHMENT:'Cette source est déjà rattachée à cette cible avec ce rôle. Le rattachement existant est conservé.',
  ATTACHMENT_TARGET_NOT_FOUND:'La cible choisie n’existe plus. Choisis une autre cible.',
  STRUCTURE_NODE_NOT_FOUND:'La cible choisie n’existe plus. Choisis une autre cible.',
  COURSE_NOT_FOUND:'La cible choisie n’existe plus. Choisis une autre cible.',
  NOTION_NOT_FOUND:'La cible choisie n’existe plus. Choisis une autre cible.',
  SECTION_NOT_FOUND:'La cible choisie n’existe plus. Choisis une autre cible.',
  DOMAIN_NOT_FOUND:'La cible choisie n’existe plus. Choisis une autre cible.',
  SOURCE_NOT_FOUND:'Cette source n’est plus disponible.',
  INVALID_SOURCE_REFERENCE:'Un passage choisi n’existe plus dans la version préparée de la source. Choisis d’autres passages.',
  INVALID_ATTACHMENT_TARGET:'La cible choisie est invalide. Choisis une autre cible.',
  ATTACHMENTS_UNREADABLE:'Les rattachements enregistrés sont illisibles pour le moment.',
  ATTACHMENT_STORAGE_LIMIT:'Le stockage des rattachements est plein. Aucun rattachement n’a été ajouté.',
};
const targetMissingCodes=new Set(['ATTACHMENT_TARGET_NOT_FOUND','STRUCTURE_NODE_NOT_FOUND','COURSE_NOT_FOUND','NOTION_NOT_FOUND','SECTION_NOT_FOUND','DOMAIN_NOT_FOUND','INVALID_ATTACHMENT_TARGET']);

export class AttachmentApiError extends Error {
  constructor(readonly status:number,readonly code:string,serverMessage?:string){
    super(messages[code]??(status>=500?'Le service Knowledge est indisponible. Réessaie dans un instant.':serverMessage??'Cette action n’a pas pu aboutir.'));
    this.name='AttachmentApiError';
  }
  get targetMissing(){return targetMissingCodes.has(this.code);}
}
export function attachmentError(error:unknown){
  return error instanceof Error&&error.message?error.message:'Une erreur inattendue s’est produite. Réessaie dans un instant.';
}

const endpoint='/api/source-attachments';
async function request<T>(path:string,signal:AbortSignal,init?:RequestInit):Promise<T>{
  let response:Response;
  try{response=await fetch(path,{credentials:'same-origin',...init,signal,headers:{Accept:'application/json',...init?.headers}});}
  catch(error){if(signal.aborted)throw error;throw new AttachmentApiError(503,'NETWORK_ERROR','Impossible de joindre Knowledge. Réessaie.');}
  const body:unknown=await response.json().catch(()=>null);
  if(!response.ok){
    const raw=(body as {error?:{code?:unknown;message?:unknown}}|null)?.error;
    throw new AttachmentApiError(response.status,typeof raw?.code==='string'?raw.code:'REQUEST_FAILED',typeof raw?.message==='string'?raw.message:undefined);
  }
  if(!body||typeof body!=='object')throw new AttachmentApiError(502,'INVALID_RESPONSE');
  return body as T;
}
function isAttachment(value:unknown):value is SourceAttachment{
  const row=value as Partial<SourceAttachment>|null;
  return !!row&&typeof row.id==='string'&&typeof row.sourceId==='string'&&!!row.target&&typeof row.target.id==='string'
    &&typeof row.role==='string'&&Array.isArray(row.references);
}
function readList(body:Partial<AttachmentList>):AttachmentList{
  if(!Array.isArray(body.items))throw new AttachmentApiError(502,'INVALID_RESPONSE');
  const items=body.items.filter(isAttachment);
  return {items,total:typeof body.total==='number'?body.total:items.length,revision:typeof body.revision==='number'?body.revision:0};
}
/** Only the identity fields accepted by the API; UI labels are never sent. */
export function targetRef(target:AttachmentTargetRef):AttachmentTargetRef{
  switch(target.kind){
    case 'course':return {kind:'course',id:target.id,domainId:target.domainId};
    case 'notion':return {kind:'notion',id:target.id,domainId:target.domainId,courseId:target.courseId,sectionId:target.sectionId};
    default:return {kind:target.kind,id:target.id,domainId:target.domainId,courseId:target.courseId};
  }
}
export function targetQuery(target:AttachmentTargetRef){
  return new URLSearchParams(Object.entries(targetRef(target))).toString();
}
export async function listSourceAttachments(sourceId:string,signal:AbortSignal){
  return readList(await request<Partial<AttachmentList>>(endpoint+'?'+new URLSearchParams({sourceId}).toString(),signal));
}
export async function listTargetAttachments(target:AttachmentTargetRef,signal:AbortSignal){
  return readList(await request<Partial<AttachmentList>>(endpoint+'?'+targetQuery(target),signal));
}
export async function createSourceAttachment(command:{sourceId:string;target:AttachmentTargetRef;role:AttachmentRole;blockIds:string[]},signal:AbortSignal){
  const body=await request<{attachment?:unknown;revision?:number}>(endpoint,signal,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({sourceId:command.sourceId,target:targetRef(command.target),role:command.role,...(command.blockIds.length?{blockIds:command.blockIds}:{})}),
  });
  if(!isAttachment(body.attachment))throw new AttachmentApiError(502,'INVALID_RESPONSE');
  return body.attachment;
}
export function validReferencePage(page:unknown):page is number{
  return typeof page==='number'&&Number.isSafeInteger(page)&&page>0;
}
