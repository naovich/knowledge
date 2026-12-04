import {createServer} from 'node:http';
import {bookFixtureReply} from './s2-book-stub.mjs';

/** Synthetic response for browser acceptance only. Never proxies to a provider. */
export function makeS2Stub(){
  return createServer(async(req,res)=>{
    const send=(status,body)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body));
    if(req.url!=='/v1/semantic/analyze'||req.method!=='POST'||req.headers['x-execution-mode']!=='mock')
      return send(422,{error:'Unexpected fixture route or execution mode'});
    try{
      const data=[];
      let count=0;
      for await(const part of req){
        count+=part.length;
        if(count>1024*1024)return send(413,{error:'Fixture body too large'});
        data.push(part);
      }
      const {document,options}=JSON.parse(Buffer.concat(data).toString('utf8'));
      if(typeof document?.fullText==='string' && /(?:First|Second) page reference/.test(document.fullText)){
        const result=bookFixtureReply(document,options);
        return send(result.status,result.body);
      }
      if(typeof document?.documentId!=='string'||!document?.fullText?.includes('Synthetic Test Summary')||
        !document.blocks?.[0]?.blockId||JSON.stringify(options?.outputs)!=='["summary"]')
        return send(422,{error:'Expected the synthetic study source'});
      const {unit,value,tolerancePercent}=options.summary.length;
      const base={documentId:document.documentId,processingLimits:[]};
      switch(unit){
        case 'words':
          if(value!==5||tolerancePercent!==0)return send(422,{error:'Expected the chosen five word target'});
          return send(200,{...base,summary:{text:'Le Soleil est une étoile.',sourceBlockIds:[document.blocks[0].blockId]}});
        case 'characters': return send(200,base);
        case 'source_percent': return send(200,{...base,summary:{text:'Fragment.',sourceBlockIds:[document.blocks[0].blockId,'b9999']},
          processingLimits:[{code:'FIXTURE_PARTIAL',message:'Do not expose provider details.'}]});
        default: return send(422,{error:'Unexpected length unit'});
      }
    }catch{ return send(400,{error:'Invalid fixture JSON'}); }
  });
}
