import {createServer} from 'node:http';

/** Synthetic S2 fixture. It never proxies requests or contacts a model provider. */
export function makeS2Stub({executionMode='mock'}={}){
  if(!['mock','llm'].includes(executionMode))throw Error('Invalid synthetic S2 execution mode.');
  let summaryAttempts=0;
  return createServer(async(req,res)=>{
    const send=(status,body)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body));
    if(req.method!=='POST'||req.url!=='/v1/semantic/analyze'||req.headers['x-execution-mode']!==executionMode)
      return send(422,{error:'unexpected S2 fixture contract'});
    try{
      const chunks=[];let size=0;
      for await(const part of req){
        size+=part.length;
        if(size>1024*1024)return send(413,{error:'fixture request too large'});
        chunks.push(part);
      }
      const {document,options}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const blockId=document?.blocks?.[0]?.blockId;
      if(typeof document?.documentId!=='string'||typeof document?.fullText!=='string'||document?.fullTextFormat!=='plain'||!Array.isArray(document?.processingLimits)||!blockId||!document.blocks[0].fullTextRange||options?.outputs?.length!==1)
        return send(422,{error:'expected prepared synthetic blocks'});
      const base={documentId:document.documentId,processingLimits:[]};
      if(options.outputs[0]==='summary'&&Object.keys(options).every(key=>['outputs','summary'].includes(key))){
        summaryAttempts++;
        if(summaryAttempts===2)return send(503,{error:'temporary simulated S2 failure'});
        if(summaryAttempts>=4)await new Promise(resolve=>setTimeout(resolve,350));
        const length=options.summary?.length;
        if(length&&(length.unit!=='words'||length.value!==18||length.tolerancePercent!==15))
          return send(422,{error:'unexpected synthetic summary length'});
        return send(200,{...base,
          ...(length?{processingLimits:[{code:'SUMMARY_LENGTH_MISMATCH',message:'La fixture S2 signale un résumé hors de la tolérance demandée.'}]}:{}),
          summary:{text:'Une étoile produit de la lumière et structure un système planétaire.',sourceBlockIds:[blockId]}});
      }
      if(options.outputs[0]==='conceptCandidates'&&Object.keys(options).length===1)
        return send(200,{...base,conceptCandidates:[
          {label:'Étoile',definition:'Astre qui produit sa propre lumière.',sourceBlockIds:[blockId]},
          {label:'Orbite planétaire',definition:'Trajectoire d’une planète autour d’une étoile.',sourceBlockIds:[blockId]},
        ]});
      return send(422,{error:'unexpected S2 output request'});
    }catch{return send(400,{error:'invalid S2 fixture JSON'});}
  });
}
