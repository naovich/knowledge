import type { IncomingMessage,ServerResponse } from 'node:http';
import type { ContentIdentity } from './canonical-identity.ts';
import { previewLibraryMove } from './library-move-preview.ts';
import type { MoveChoice } from './library-move-plan.ts';
import { LibraryReadBudgetError,makeLibraryReadBudget } from './library-read-budget.ts';
import type { LibraryTree } from './library-tree.ts';
import { ApiError } from './model.ts';
import { archivePreviewPath,archivePreviewTarget,busyArchivePreview,changedArchivePreview,invalidArchiveQuery,
  limitedArchivePreview,previewArchiveStructure,unavailableArchivePreview } from './library-archive-structural-preview.ts';

type Dependencies={
  clock:{observeIdle():number|null};
  buildTree(budget:ReturnType<typeof makeLibraryReadBudget>):Promise<LibraryTree>;
};
const path='/api/library-move-preview';
const maxBodyBytes=4096;
const maxSnapshotBytes=4*1024*1024;
const maxTotalBytes=32*1024*1024;
// Read-only validation probe: the planner validates the entire snapshot before
// resolving a source. This root lookup can only be absent or a no-op.
const choicesProbe:MoveChoice={source:{kind:'domain',id:'00000000-0000-0000-0000-000000000000'},destination:null};
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const kinds=['domain','course','module','chapter','section','notion'] as const;
const record=(value:unknown):value is Record<string,unknown>=>Boolean(value&&typeof value==='object'&&!Array.isArray(value));
const identity=(value:unknown):value is ContentIdentity=>record(value)&&Object.keys(value).length===2&&
  Object.hasOwn(value,'id')&&Object.hasOwn(value,'kind')&&uuid(value.id)&&kinds.some(kind=>kind===value.kind);
const invalid=()=>new ApiError(400,'MOVE_PREVIEW_INVALID_REQUEST','Choisis un élément, une destination et, si nécessaire, sa position ou son nouveau nom.');
const tooLarge=()=>new ApiError(413,'MOVE_PREVIEW_REQUEST_TOO_LARGE','La demande de prévisualisation dépasse 4 Kio.');
const busy=()=>new ApiError(503,'MOVE_PREVIEW_BUSY','Une prévisualisation est déjà en cours. Réessaie dans un instant.');
const changed=()=>new ApiError(409,'MOVE_PREVIEW_CHANGED','La bibliothèque a changé ou est en cours de modification. Recharge-la puis réessaie.');
const unavailable=()=>new ApiError(503,'MOVE_PREVIEW_UNAVAILABLE','Impossible de vérifier une vue complète de la bibliothèque. Aucun déplacement n’a été effectué.');
const tooMany=()=>new ApiError(413,'MOVE_PREVIEW_TREE_LIMIT','La bibliothèque dépasse la taille maximale de prévisualisation locale.');
const jsonRequired=()=>new ApiError(415,'MOVE_PREVIEW_JSON_REQUIRED','Envoie les choix de déplacement au format JSON UTF-8.');

function choice(value:unknown):MoveChoice{
  if(!record(value)||Object.keys(value).some(key=>!['source','destination','index','rename'].includes(key))||
    !identity(value.source)||(value.destination!==null&&!identity(value.destination)))throw invalid();
  const {source,destination,index,rename}=value;
  if(Object.hasOwn(value,'index')&&(typeof index!=='number'||!Number.isSafeInteger(index)||index<0))throw invalid();
  if(Object.hasOwn(value,'rename')&&(typeof rename!=='string'||rename.length>160||!rename.isWellFormed()||
    !rename.trim()||/[\u0000-\u001f\u007f]/u.test(rename)))throw invalid();
  return {source,destination,...(typeof index==='number'?{index}:{}),...(typeof rename==='string'?{rename}:{})};
}

async function readChoice(req:IncomingMessage){
  if(!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(req.headers['content-type']?.trim()??'')||
    (req.headers['content-encoding']!==undefined&&req.headers['content-encoding']!=='identity'))throw jsonRequired();
  const length=req.headers['content-length'];
  if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>maxBodyBytes))throw tooLarge();
  if(req.destroyed||req.aborted)throw invalid();
  const bytes=await new Promise<Buffer>((resolve,reject)=>{
    const chunks:Buffer[]=[];
    let size=0;
    function cleanup(){req.off('data',data);req.off('end',end);req.off('aborted',abort);req.off('error',abort);}
    function data(chunk:Buffer){
      size+=chunk.byteLength;
      if(size>maxBodyBytes){req.pause();cleanup();reject(tooLarge());}
      else chunks.push(chunk);
    }
    function end(){cleanup();resolve(Buffer.concat(chunks,size));}
    function abort(){cleanup();reject(invalid());}
    req.on('end',end);req.on('aborted',abort);req.on('error',abort);req.on('data',data);
  });
  let value:unknown;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)) as unknown;}
  catch{throw invalid();}
  return choice(value);
}

function reply(res:ServerResponse,status:number,body:unknown){
  if(res.destroyed||res.headersSent)return;
  const data=Buffer.from(JSON.stringify(body));
  if(status!==200)res.setHeader('connection','close');
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','content-length':data.byteLength});
  res.end(data);
}

function mapFailure(code:Extract<ReturnType<typeof previewLibraryMove>,{status:'rejected'}>['code']){
  switch(code){
    case 'snapshot_changed':return changed();
    case 'snapshot_truncated':
    case 'snapshot_too_large':return tooMany();
    case 'invalid_snapshot':
    case 'ambiguous_identity':return unavailable();
    case 'invalid_request':
    case 'invalid_position':
    case 'unexpected_rename':return invalid();
    case 'source_missing':
    case 'destination_missing':return new ApiError(404,'MOVE_PREVIEW_TARGET_NOT_FOUND','Un élément choisi n’existe plus dans l’arbre actif.');
    case 'incompatible_parent':
    case 'cycle':return new ApiError(409,'MOVE_PREVIEW_CONFLICT','Ce déplacement ne respecte pas la hiérarchie active.');
  }
}

/** Mount after loopback/Host/Origin checks. One shared handler per local API instance. */
export function makeLibraryMovePreviewHandler({clock,buildTree}:Dependencies){
  let active=false;
  return async function handleLibraryMovePreview(req:IncomingMessage,res:ServerResponse):Promise<boolean>{
    const url=req.url??'';
    const archive=req.method==='GET'&&(url===archivePreviewPath||url.startsWith(archivePreviewPath+'?'));
    if(!archive&&(url!==path||(req.method!=='POST'&&req.method!=='GET')))return false;
    const choicesOnly=req.method==='GET';
    const previewChanged=archive?changedArchivePreview:changed;
    const previewUnavailable=archive?unavailableArchivePreview:unavailable;
    const previewLimited=archive?limitedArchivePreview:tooMany;
    if(active){
      const error=archive?busyArchivePreview():busy();
      reply(res,error.status,{error:{code:error.code,message:error.message}});
      return true;
    }
    active=true;
    try{
      if(choicesOnly&&(req.headers['transfer-encoding']||
        Number(req.headers['content-length']??0)!==0))throw (archive?invalidArchiveQuery():invalid());
      const target=archive?archivePreviewTarget(url):null;
      const request=choicesOnly?choicesProbe:await readChoice(req);
      const before=clock.observeIdle();
      if(before===null)throw previewChanged();
      const budget=makeLibraryReadBudget({maxSnapshotBytes,maxTotalBytes});
      let tree:LibraryTree;
      try{tree=await buildTree(budget);}
      catch(error){
        if(clock.observeIdle()!==before)throw previewChanged();
        if(error instanceof LibraryReadBudgetError){
          if(error.code==='snapshot_changed')throw previewChanged();
          if(error.code==='snapshot_byte_limit'||error.code==='total_byte_limit')throw previewLimited();
        }
        throw previewUnavailable();
      }
      const observation={before,after:clock.observeIdle(),tree};
      if(target){
        reply(res,200,previewArchiveStructure(observation,target));
        return true;
      }
      const result=previewLibraryMove(observation,request);
      if(choicesOnly){
        if(result.status==='rejected'&&result.code!=='source_missing')throw mapFailure(result.code);
        reply(res,200,tree);
      }else{
        if(result.status==='rejected')throw mapFailure(result.code);
        reply(res,200,result);
      }
    }catch(error){
      const detail=error instanceof ApiError?error:previewUnavailable();
      reply(res,detail.status,{error:{code:detail.code,message:detail.message}});
    }finally{active=false;}
    return true;
  };
}
