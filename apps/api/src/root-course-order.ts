import type { IncomingMessage } from 'node:http';
import { ApiError } from './model.ts';

type Scope='DOMAIN'|'COURSE';
type Order={expectedOrder:string[];orderedIds:string[]};
const maxCount=500,maxBytes=48*1024;
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const invalid=(scope:Scope)=>new ApiError(400,'INVALID_'+scope+'_ORDER','L’ordre doit reprendre chaque élément de ce groupe une seule fois.');

export function readLibraryOrder(input:unknown,scope:Scope):Order{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||
    !Object.hasOwn(input,'expectedOrder')||!Object.hasOwn(input,'orderedIds'))throw invalid(scope);
  const fields=input as Record<string,unknown>;
  function ids(items:unknown){
    if(!Array.isArray(items)||items.length>maxCount)throw invalid(scope);
    const seen=new Set<string>();
    for(const id of items){
      if(!uuid(id)||seen.has(id))throw invalid(scope);
      seen.add(id);
    }
    return seen;
  }
  const expected=ids(fields.expectedOrder),proposed=ids(fields.orderedIds);
  if(expected.size!==proposed.size||[...proposed].some(id=>!expected.has(id)))throw invalid(scope);
  return {expectedOrder:[...expected],orderedIds:[...proposed]};
}

/** Compare and permute the live array only inside the caller’s existing write queue. */
export function reorderLibraryRows<T extends {id:string}>(rows:T[],order:Order,scope:Scope){
  if(rows.length>maxCount)throw new ApiError(409,scope+'_ORDER_CAPACITY','Ce groupe dépasse la limite de 500 éléments.');
  if(rows.length!==order.expectedOrder.length||rows.some(({id},index)=>id!==order.expectedOrder[index]))
    throw new ApiError(409,'STALE_'+scope+'_ORDER','L’ordre ou le contenu de ce groupe a changé. Recharge les éléments avant de réessayer.');
  if(order.orderedIds.every((id,index)=>id===order.expectedOrder[index]))return false;
  const byId=new Map(rows.map(row=>[row.id,row]));
  rows.splice(0,rows.length,...order.orderedIds.map(id=>byId.get(id)!));
  return true;
}

export async function readLibraryOrderBody(req:IncomingMessage,scope:Scope):Promise<unknown>{
  const contentType=req.headers['content-type']??'';
  if(!/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?[ \t]*$/i.test(contentType)||
    (req.headers['content-encoding']!==undefined&&req.headers['content-encoding']!=='identity'))
    throw new ApiError(415,'JSON_REQUIRED','Envoie l’ordre au format JSON UTF-8.');
  const oversized=()=>new ApiError(413,scope+'_ORDER_BODY_TOO_LARGE','La demande de réordonnancement dépasse 48 Kio.');
  const length=req.headers['content-length'];
  if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>maxBytes))throw oversized();
  if(req.destroyed||req.aborted)throw invalid(scope);
  const bytes=await new Promise<Buffer>((resolve,reject)=>{
    const chunks:Buffer[]=[];
    let size=0;
    function cleanup(){req.off('data',data);req.off('end',end);req.off('aborted',abort);req.off('error',abort);}
    function data(chunk:Buffer){
      size+=chunk.byteLength;
      if(size>maxBytes){req.pause();cleanup();reject(oversized());}
      else chunks.push(chunk);
    }
    function end(){cleanup();resolve(Buffer.concat(chunks,size));}
    function abort(){cleanup();reject(invalid(scope));}
    req.on('end',end);req.on('aborted',abort);req.on('error',abort);req.on('data',data);
  });
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;}
  catch{throw invalid(scope);}
}
