export type SourceStatus='ready'|'partial'|'empty'|'error';
type SourceRef={page?:number};
export type DocumentBlock={blockId:string;text?:string;kind?:string;sourceRef?:SourceRef};
export type OutlineEntry={title?:string;kind?:string;level?:number;blockId?:string;sourceRef?:SourceRef};
export type ProcessingLimit={code:string;message?:string;sourceRef?:SourceRef};
export type PreparedDocument={
  fullText?:string;
  blocks?:DocumentBlock[];
  tableOfContents?:OutlineEntry[];
  processingLimits?:ProcessingLimit[];
};
export type Source={
  id:string;
  filename:string;
  context:string|null;
  createdAt:string;
  status:SourceStatus;
  prepared:PreparedDocument|null;
  error?:string|{message:string};
};

export class ApiError extends Error {
  constructor(public readonly status:number,public readonly code:string,serverMessage?:string){
    const labels:Record<string,string>={
      INVALID_PDF:'Ce fichier ne semble pas être un PDF valide. Choisis un autre PDF.',
      PDF_REQUIRED:'Choisis un fichier PDF à importer.',
      UPLOAD_BUSY:'Deux imports sont déjà en cours. Tu peux réessayer.',
      PREPARATION_BUSY:'Deux préparations sont déjà en cours. Tu peux réessayer.',
      PDF_TOO_LARGE:'Ce PDF dépasse la taille maximale acceptée.',
      FILE_TOO_LARGE:'Ce PDF dépasse la taille maximale acceptée.',
      PAYLOAD_TOO_LARGE:'Ce PDF dépasse la taille maximale acceptée.',
      SOURCE_NOT_FOUND:'Cette source n’est plus disponible.',
      PREPARATION_FAILED:'La préparation n’a pas abouti. Tu peux la relancer.',
    };
    super(labels[code]??(status===404?'Cette source n’est plus disponible.':status>=500?'Le service Knowledge est indisponible. Réessaie dans un instant.':serverMessage??'Cette action n’a pas pu aboutir.'));
  }
}

async function request<T>(path:string,init?:RequestInit):Promise<T>{
  let response:Response;
  try{response=await fetch(path,{credentials:'same-origin',...init,headers:{Accept:'application/json'}});}
  catch(error){
    if(init?.signal?.aborted)throw error;
    throw new ApiError(503,'NETWORK_ERROR');
  }
  const body:unknown=await response.json().catch(()=>null);
  if(!response.ok){
    const raw=body as {error?:{code?:unknown;message?:unknown}}|null;
    const code=typeof raw?.error?.code==='string'?raw.error.code:'REQUEST_FAILED';
    const message=typeof raw?.error?.message==='string'?raw.error.message:undefined;
    throw new ApiError(response.status,code,message);
  }
  if(!body||typeof body!=='object')throw new ApiError(502,'INVALID_RESPONSE');
  return body as T;
}

function sourcePath(id:string){return '/api/sources/'+encodeURIComponent(id);}
export function sourceOriginal(id:string,page?:number){
  return sourcePath(id)+'/original'+(typeof page==='number'&&Number.isSafeInteger(page)&&page>0?'#page='+page:'');
}
export async function listSources(context:string, signal:AbortSignal){
  const result=await request<{sources:Source[];unavailableCount?:number}>('/api/sources',{signal});
  if(!Array.isArray(result.sources))throw new ApiError(502,'INVALID_RESPONSE');
  return {sources:context?result.sources.filter(row=>row.context===context):result.sources,unavailableCount:result.unavailableCount??0};
}
async function requestSource(path:string,init?:RequestInit){
  const result=await request<{source:Source}>(path,init);
  if(!result.source||typeof result.source.id!=='string')throw new ApiError(502,'INVALID_RESPONSE');
  return result.source;
}
export function readSource(id:string,signal:AbortSignal){
  return requestSource(sourcePath(id),{signal});
}
export function importPdf(pdf:File,context:string){
  const data=new FormData();
  data.set('file',pdf);
  if(context)data.set('context',context);
  return requestSource('/api/sources',{method:'POST',body:data});
}
export function prepareSource(id:string){
  return requestSource(sourcePath(id)+'/prepare',{method:'POST'});
}
export function errorMessage(error:unknown){
  return error instanceof ApiError?error.message:'Une erreur inattendue s’est produite. Réessaie dans un instant.';
}
