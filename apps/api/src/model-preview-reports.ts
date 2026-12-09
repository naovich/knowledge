import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,readdir,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {syncDirectory} from './durable.ts';
import {ApiError} from './model.ts';

const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const reasons=new Set(['inaccurate','unsafe','inappropriate','off-topic','biased','other']);
const invalid=()=>new ApiError(400,'INVALID_MODEL_REPORT','Choisis un motif et limite le commentaire à 1 000 caractères.');
const unavailable=()=>new ApiError(410,'MODEL_REPORT_PREVIEW_UNAVAILABLE','Cet aperçu n’est plus disponible pour un signalement.');
const conflict=()=>new ApiError(409,'MODEL_REPORT_ALREADY_SAVED','Cet aperçu a déjà été signalé avec un autre motif ou commentaire.');
const full=()=>new ApiError(503,'MODEL_REPORT_STORE_FULL','Le stockage local des signalements est plein. Aucun signalement précédent n’a été effacé.');
const maxBytes=256*1024;
type Scope={domainId:string;courseId:string};
type ReportedNotion={label:string;definition?:string};
type Preview={title:string;targetLevel:string;modules:Array<{title:string;items:Array<{title:string;description:string;provenance:string;
  suggestedNotions?:ReadonlyArray<ReportedNotion&{id?:string;refs?:unknown}>}>}>;
  suggestedLinks?:ReadonlyArray<{fromNotionId:string;toNotionId:string}>;
  linkLabels?:Array<{from:string;to:string}>;
  suggestedTags?:ReadonlyArray<{notionId:string;label:string;context:string}>;
  tagLabels?:Array<{notion:string;label:string;context:string}>};
type Receipt=Scope&{content:Preview;digest:string;expires:number};

export async function makeModelPreviewReports(dataDir:string){
  const dir=join(await realpath(dataDir),'model-preview-reports');
  await mkdir(dir,{recursive:true,mode:0o700});
  const dirInfo=await lstat(dir);
  if(!dirInfo.isDirectory()||(dirInfo.mode&0o077)!==0||(process.getuid&&dirInfo.uid!==process.getuid()))
    throw new Error('Choisis un dossier réservé aux signalements Knowledge.');
  const receipts=new Map<string,Receipt>();
  let queue=Promise.resolve();
  const belongs=(a:Scope,b:Scope)=>a.domainId===b.domainId&&a.courseId===b.courseId;

  return {
    register(scope:Scope,rendered:Preview){
      // Record only the model-produced outline, not the uploaded source texts, prompts or original bytes.
      // Suggested notions shown in the preview are model output too: keep their label and definition so the
      // report does not omit displayed content, but never their source references or passages.
      // Without notions the recorded content (and digest) is byte-identical to the earlier format.
      // Keep exactly what is visible: labels, never temporary suggestion IDs or citations.
      const labels=new Map(rendered.modules.flatMap(module=>module.items.flatMap(item=>(item.suggestedNotions??[])
        .flatMap(notion=>notion.id?[[notion.id,notion.label] as const]:[]))));
      const linkLabels=rendered.suggestedLinks?.flatMap(link=>{
        const from=labels.get(link.fromNotionId),to=labels.get(link.toNotionId);
        return from&&to?[{from,to}]:[];
      })??[];
      // Existing tag comparisons come from the user's library, not the model: never retain them in a report.
      const tagLabels=rendered.suggestedTags?.flatMap(tag=>{
        const notion=labels.get(tag.notionId);
        return notion?[{notion,label:tag.label,context:tag.context}]:[];
      })??[];
      const content:Preview={title:rendered.title,targetLevel:rendered.targetLevel,modules:rendered.modules.map(module=>({
        title:module.title,items:module.items.map(item=>({title:item.title,description:item.description,provenance:item.provenance,
          ...(item.suggestedNotions?.length?{suggestedNotions:item.suggestedNotions.map(notion=>({label:notion.label,
            ...(notion.definition===undefined?{}:{definition:notion.definition})}))}:{}),
        })),
      })),...(linkLabels.length?{linkLabels}:{}),...(tagLabels.length?{tagLabels}:{})};
      const serialized=JSON.stringify(content);
      if(Buffer.byteLength(serialized)>maxBytes-8192)return undefined;
      const now=Date.now();
      for(const [key,value] of receipts)if(value.expires<=now)receipts.delete(key);
      while(receipts.size>=32)receipts.delete(receipts.keys().next().value!);
      const key=randomUUID();
      receipts.set(key,{...scope,content,digest:createHash('sha256').update(serialized).digest('hex'),expires:now+30*60_000});
      return key;
    },
    async save(scope:Scope,body:unknown){
      if(!record(body)||Object.keys(body).some(k=>!['receipt','reason','comment'].includes(k))||
        typeof body.receipt!=='string'||!id.test(body.receipt)||typeof body.reason!=='string'||!reasons.has(body.reason)||
        (body.comment!==undefined&&typeof body.comment!=='string'))throw invalid();
      const {receipt,reason}=body;
      const comment=(typeof body.comment==='string'?body.comment:'').normalize('NFC').trim();
      if(comment.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(comment)||(reason==='other'&&!comment))
        throw invalid();
      const filename=join(dir,receipt+'.json');
      const pending=queue.then(async()=>{
        const feedback={reportId:receipt,status:'recorded' as const};
        try{
          const handle=await open(filename,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
          try{
            const info=await handle.stat();
            if(!info.isFile()||info.size>maxBytes||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))
              throw unavailable();
            const saved=JSON.parse(await handle.readFile('utf8')) as Record<string,unknown>;
            if(saved.domainId!==scope.domainId||saved.courseId!==scope.courseId||saved.reportId!==receipt)throw unavailable();
            if(saved.reason!==reason||saved.comment!==comment)throw conflict();
            return {...feedback,replayed:true};
          }finally{await handle.close();}
        }catch(error){if(!record(error)||error.code!=='ENOENT')throw error;}
        const preview=receipts.get(receipt);
        if(!preview||preview.expires<=Date.now()||!belongs(preview,scope))throw unavailable();
        if((await readdir(dir)).filter(name=>name.endsWith('.json')).length>=500)throw full();
        const data=Buffer.from(JSON.stringify({schemaVersion:1,...scope,...feedback,reason,comment,
          at:new Date().toISOString(),kind:'s3-model-plan',contentDigest:preview.digest,content:preview.content}));
        if(data.length>maxBytes)throw full();
        const temp=join(dir,'.report-'+randomUUID());
        try{
          const handle=await open(temp,'wx',0o600);
          try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
          await rename(temp,filename);
          await syncDirectory(dir);
          receipts.delete(receipt);
        }finally{await rm(temp,{force:true});}
        return {...feedback,replayed:false};
      });
      queue=pending.then(()=>{},()=>{});
      return pending;
    },
  };
}
