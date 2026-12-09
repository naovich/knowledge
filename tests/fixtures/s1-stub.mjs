import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { makePdf, pdfPages } from './pdf.mjs';

// This double is for response edge cases. The native run never uses it.
export function makeS1Stub(){
  const attempts = new Map();
  return createServer(async (req,res)=>{
    const send=(status,datum)=>{
      res.writeHead(status,{'content-type':'application/json'});
      res.end(JSON.stringify(datum));
    };
    if(req.url==='/health')return send(200,{status:'ok'});
    if(req.method!=='POST'||req.url!=='/v1/document/prepare')return send(404,{error:'unknown stub route'});
    if(req.headers['x-execution-mode']!=='native')return send(400,{error:'expected x-execution-mode: native'});
    try {
      const chunks=[];let size=0;
      for await(const part of req){
        size+=part.length;
        if(size>256*1024)return send(413,{error:'fixture exceeds stub size'});
        chunks.push(part);
      }
      const type=req.headers['content-type']||'';
      const response=new Response(Buffer.concat(chunks),{headers:{'content-type':type}});
      let bytes,source,options;
      if(type.startsWith('multipart/form-data')){
        const form=await response.formData();
        source=JSON.parse(String(form.get('source')||'null'));
        options=JSON.parse(String(form.get('options')||'null'));
        bytes=Buffer.from(await form.get('file').arrayBuffer());
      }else if(type.startsWith('application/json')){
        ({source,options}=await response.json());
        if(source?.kind==='text'&&typeof source.text==='string'){
          if(!source.text.trim()||!['fullText','blocks'].every(x=>options?.outputs?.includes(x)))
            return send(422,{error:'unexpected S1 text fixture contract'});
          const key='text:'+String(source.title??'');
          const seen=(attempts.get(key)??0)+1;
          attempts.set(key,seen);
          const fullText=source.text.replace(/\r\n?/g,'\n').trim()+(seen>1?'\n\nNouvelle préparation S1 '+seen+'.':'');
          return send(200,{documentId:'abcdef1234567890',sourceKind:'text',fullText,fullTextFormat:'plain',
            blocks:[{blockId:'b0001',order:1,kind:'paragraph',fullTextRange:{start:0,end:fullText.length,unit:'character',format:'plain'}}],
            tableOfContents:[],processingLimits:[]});
        }
        bytes=Buffer.from(source?.bytes??'','base64');
      }
      if(source?.kind==='image'){
        if(!bytes?.length||!['image/png','image/jpeg'].includes(source.mimeType)||options?.scannedDocumentMode!=='ocr'||
          !['fullText','blocks','processingLimits'].every(x=>options?.outputs?.includes(x)))
          return send(422,{error:'unexpected image OCR contract'});
        const blank=source.filename.startsWith('blank-');
        const text=blank?'':'ORBITAL STUDY DIAGRAM';
        const marker='[asset:image:a001]';
        const fullText=text?text+'\n\n'+marker:marker;
        const range=(start,end)=>({start,end,unit:'character',format:'plain'});
        return send(200,{sourceKind:'image',fullText,blocks:[
          ...(text?[{blockId:'b0001',kind:'paragraph',fullTextRange:range(0,text.length)}]:[]),
          {blockId:'b0002',kind:'image',fullTextRange:range(fullText.length-marker.length,fullText.length)},
        ],tableOfContents:[],processingLimits:[{code:'OCR_PARTIAL',message:'Une partie du schéma n’a pas été reconnue.'}]});
      }
      if(!bytes?.equals(makePdf())||source?.kind!=='file'||source.mimeType!=='application/pdf'||typeof source.filename!=='string'||
         !['fullText','blocks','tableOfContents'].every(x=>options?.outputs?.includes(x)))
        return send(422,{error:'unexpected S1 fixture contract'});
      const seen=(attempts.get(source.filename)??0)+1;
      attempts.set(source.filename,seen);
      if(source.filename.startsWith('erreur-')&&seen===1)
        return send(503,{error:{code:'S1_FIXTURE_OFFLINE',message:'S1 temporairement indisponible (test).'}});
      const metadata={pageCount:2};
      const meta={documentId:'1234567890abcdef',sourceKind:'file',fileFormat:'pdf',metadata};
      if(source.filename.startsWith('vide-'))return send(200,{...meta,fullText:'',blocks:[],tableOfContents:[],processingLimits:[]});
      const partial=source.filename.startsWith('partiel-');
      const list=partial?pdfPages.slice(0,1):pdfPages, blocks=[], tableOfContents=[];
      let fullText='';
      for(const [pageIdx,lines] of list.entries()){
        for(const [lineIdx,line] of lines.entries()){
          if(fullText)fullText+='\n\n';
          const start=fullText.length;fullText+=line;
          const sourceRef={page:pageIdx+1,sourceId:'synthetic-fixture'};
          const blockId='b'+String(blocks.length+1).padStart(4,'0');
          blocks.push({blockId,order:blocks.length+1,kind:lineIdx===0?'chapter_title':'paragraph',fullTextRange:{start,end:fullText.length,unit:'character',format:'plain'},sourceRef});
          if(!lineIdx)tableOfContents.push({title:line,kind:'chapter',level:1,blockId,sourceRef});
        }
      }
      return send(200,{...meta,fullText,fullTextFormat:'plain',blocks,tableOfContents,
        processingLimits:partial?[{code:'OCR_PARTIAL',message:'Seule la première page est disponible (test).',sourceRef:{page:2}}]:[]});
    }catch{ return send(400,{error:'invalid fixture request'}); }
  });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const port=Number(process.env.KNOWLEDGE_S1_STUB_PORT??4334);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid loopback fixture port');
  makeS1Stub().listen(port,'127.0.0.1',()=>console.log('S1 fixture: http://127.0.0.1:'+port));
}
