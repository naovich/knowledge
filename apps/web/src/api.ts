export type SourceStatus='ready'|'partial'|'empty'|'error';
type SourceRef={page?:number;startSec?:number;endSec?:number};
export type TextRange={start:number;end:number;unit:string;format?:string};
export type DocumentBlock={blockId:string;text?:string;kind?:string;sourceRef?:SourceRef;fullTextRange?:TextRange};
export type OutlineEntry={title?:string;kind?:string;level?:number;blockId?:string;sourceRef?:SourceRef};
export type ProcessingLimit={code:string;message?:string;sourceRef?:SourceRef};
export type PreparedDocument={
  fullText?:string;
  metadata?:{title?:string;wordCount?:number;durationSec?:number};
  blocks?:DocumentBlock[];
  tableOfContents?:OutlineEntry[];
  processingLimits?:ProcessingLimit[];
};
export type Source={
  id:string;
  filename:string;
  kind?:'pdf'|'text'|'docx'|'image'|'web'|'audio'|'video';
  title?:string;
  context:string|null;
  createdAt:string;
  status:SourceStatus;
  prepared:PreparedDocument|null;
  error?:string|{message:string};
};
export type S2Citation={blockId:string;page?:number};
export type S2ExecutionMode='mock'|'llm'|'off';
export type SummaryLength={unit:'source_percent'|'characters'|'words';value:number;tolerancePercent:number};
type S2State={enabled:boolean;mode:S2ExecutionMode;simulated:boolean;canGenerate:boolean;reason:'disabled'|'not_prepared'|'too_large'|'part_empty'|null};
export type SummaryState=S2State&{summary:null|{
  status:'ready'|'partial'|'empty';text:string;citations:S2Citation[];warnings:string[];generatedAt:string;executionMode:Exclude<S2ExecutionMode,'off'>;
  requestedLength?:SummaryLength;
}};
export type ConceptState=S2State&{analysis:null|{
  status:'ready'|'partial'|'empty';warnings:string[];generatedAt:string;executionMode:Exclude<S2ExecutionMode,'off'>;
  candidates:Array<{title:string;description?:string;citations:S2Citation[]}>;
}};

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
      EMPTY_TEXT:'Saisis ou colle un texte non vide.',
      TEXT_TOO_LARGE:'Ce texte dépasse la taille maximale acceptée.',
      SOURCE_NOT_FOUND:'Cette source n’est plus disponible.',
      PREPARATION_FAILED:'La préparation n’a pas abouti. Tu peux la relancer.',
      S2_ANALYSIS_FAILED:'L’analyse S2 n’a pas abouti. Tu peux réessayer sans perdre le dernier résultat.',
      S2_TIMEOUT:'L’analyse S2 a pris trop de temps. Tu peux réessayer sans perdre le dernier résultat.',
      S2_PROVIDER_NOT_CONFIGURED:'S2 n’a pas de clé API pour son fournisseur actif. Ajoute la clé dans le fichier .env de S2 ou choisis un fournisseur configuré. Le dernier résultat est conservé.',
    };
    super(labels[code]??(status===404?'Cette source n’est plus disponible.':status>=500?'Le service Knowledge est indisponible. Réessaie dans un instant.':serverMessage??'Cette action n’a pas pu aboutir.'));
  }
}

async function request<T>(path:string,init?:RequestInit):Promise<T>{
  let response:Response;
  try{response=await fetch(path,{credentials:'same-origin',...init,headers:{Accept:'application/json',...init?.headers}});}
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
/** With `partId`, the analysis of one part (chapter) of a book only (E11-US04, E11-US06). */
function semanticPath(id:string,capability:'summary'|'concept-candidates',partId?:string){
  return sourcePath(id)+(partId?'/book-parts/'+encodeURIComponent(partId):'')+'/'+capability;
}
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
export async function readSourceForCitation(id:string,signal:AbortSignal){
  const result=await request<{source:Source;preparedVersion:string|null}>(sourcePath(id)+'/citation',{signal});
  if(!result.source||result.source.id!==id||
    !(result.preparedVersion===null||(typeof result.preparedVersion==='string'&&/^[a-f0-9]{64}$/.test(result.preparedVersion))))
    throw new ApiError(502,'INVALID_RESPONSE');
  return result;
}
export function importDocument(file:File,context:string,mode:'pdf'|'docx'|'image'|'media'){
  const data=new FormData();
  data.set('file',file);
  if(context)data.set('context',context);
  return requestSource(mode==='media'?'/api/sources/media':mode==='docx'?'/api/sources/docx':mode==='image'?'/api/sources/image':'/api/sources',{method:'POST',body:data});
}
export const sourceDisplayName=(source:Pick<Source,'kind'|'title'|'filename'>)=>
  source.kind==='text'?source.title||'Texte sans titre':source.kind==='web'?source.title||source.filename:source.filename;
export function importWebPage(url:string,context:string){
  return requestSource('/api/sources/web',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,...(context?{context}:{})})});
}
export function importText(text:string,title:string,context:string){
  return requestSource('/api/sources/text',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,...(title?{title}:{}),...(context?{context}:{})})});
}
export async function readOriginalText(id:string,signal:AbortSignal){
  let response:Response;
  try{response=await fetch(sourceOriginal(id),{credentials:'same-origin',signal,headers:{Accept:'text/plain'}});}
  catch(error){if(signal.aborted)throw error;throw new ApiError(503,'NETWORK_ERROR');}
  if(!response.ok)throw new ApiError(response.status,'ORIGINAL_UNAVAILABLE');
  if(response.headers.get('content-type')?.split(';')[0]!=='text/plain')throw new ApiError(502,'INVALID_RESPONSE');
  return response.text();
}
export function prepareSource(id:string,signal?:AbortSignal){
  return requestSource(sourcePath(id)+'/prepare',{method:'POST',signal});
}
export function readSummary(id:string,signal:AbortSignal,partId?:string){
  return request<SummaryState>(semanticPath(id,'summary',partId),{signal});
}
function s2GenerationBody(authorizePreparedTextTransmission:boolean,summaryLength?:SummaryLength){
  return JSON.stringify({...(authorizePreparedTextTransmission?{authorizePreparedTextTransmission:true}:{}),...(summaryLength?{summaryLength}:{})});
}
export function generateSummary(id:string,authorizePreparedTextTransmission:boolean,summaryLength:SummaryLength|undefined,signal:AbortSignal,partId?:string){
  return request<SummaryState>(semanticPath(id,'summary',partId),{method:'POST',signal,headers:{'Content-Type':'application/json'},body:s2GenerationBody(authorizePreparedTextTransmission,summaryLength)});
}
export function readConceptCandidates(id:string,signal:AbortSignal,partId?:string){
  return request<ConceptState>(semanticPath(id,'concept-candidates',partId),{signal});
}
export function generateConceptCandidates(id:string,authorizePreparedTextTransmission:boolean,signal:AbortSignal,partId?:string){
  return request<ConceptState>(semanticPath(id,'concept-candidates',partId),{method:'POST',signal,headers:{'Content-Type':'application/json'},body:s2GenerationBody(authorizePreparedTextTransmission)});
}
export function errorMessage(error:unknown){
  return error instanceof ApiError?error.message:'Une erreur inattendue s’est produite. Réessaie dans un instant.';
}
