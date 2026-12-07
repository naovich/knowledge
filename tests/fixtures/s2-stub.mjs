import {createServer} from 'node:http';

/** Synthetic S2 fixture. It never proxies requests or contacts a model provider. */
export function makeS2Stub(){
  return createServer(async(req,res)=>{
    const send=(status,body)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body));
    if(req.method!=='POST'||req.url!=='/semantic/analyze'||req.headers['x-execution-mode']!=='mock')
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
      if(typeof document?.documentId!=='string'||typeof document?.text!=='string'||!blockId||options?.preserveSourceRefs!==true)
        return send(422,{error:'expected prepared synthetic blocks'});
      const base={documentId:document.documentId};
      if(options.summarize===true&&Object.keys(options).length===2)
        return send(200,{...base,summary:{text:'Une étoile produit de la lumière et structure un système planétaire.',sourceRefs:[{blockId}]}});
      if(options.extractConcepts===true&&Object.keys(options).length===2)
        return send(200,{...base,conceptCandidates:[
          {label:'Étoile',description:'Astre qui produit sa propre lumière.',evidenceRefs:[{blockId}]},
          {label:'Orbite planétaire',description:'Trajectoire d’une planète autour d’une étoile.',evidenceRefs:[{blockId}]},
        ]});
      return send(422,{error:'unexpected S2 output request'});
    }catch{return send(400,{error:'invalid S2 fixture JSON'});}
  });
}
